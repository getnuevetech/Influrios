"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { prisma } from "@/lib/db";
import { renderMarketingEmail } from "@/lib/marketing/emails";
import { INTAKE_SETTING_KEYS, parseIntakeSettings, parseOfferCode, saveIntakeSettings } from "@/lib/marketing/settings";
import { deleteMarketingAccount, disableMarketingAccount, runMarketingSweep } from "@/lib/marketing/store";

function back(path: string, params: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams(params).toString()}`);
}

export async function actionSaveMarketingSettings(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const parsed = parseIntakeSettings(Object.fromEntries(INTAKE_SETTING_KEYS.map((key) => [key, formData.get(key)])));
  if (!parsed.ok) back("/admin/marketing/settings", { error: parsed.problems.join(" ") });
  const offer = parseOfferCode(formData.get("reminderOfferCode"));
  if (!offer.ok) back("/admin/marketing/settings", { error: offer.problem });
  if (offer.code) {
    // Codes are stored upper case (normalizeDiscountCode). The offer is only shown in emails, never applied here.
    const exists = await prisma.discountOffer.findFirst({ where: { normalizedCode: offer.code }, select: { id: true } }).catch(() => null);
    if (!exists) back("/admin/marketing/settings", { error: `No discount code ${offer.code} exists. Create it under Discount codes first.` });
  }
  await saveIntakeSettings(
    {
      ...parsed.values,
      cardIntakeEnabled: formData.get("cardIntakeEnabled") === "on",
      demoAccountsEnabled: formData.get("demoAccountsEnabled") === "on",
      influencerIntakeEnabled: formData.get("influencerIntakeEnabled") === "on",
      businessIntakeEnabled: formData.get("businessIntakeEnabled") === "on",
      globalIntakeEnabled: formData.get("globalIntakeEnabled") === "on",
      socialConnectEnabled: formData.get("socialConnectEnabled") === "on",
      cardAiIdeasEnabled: formData.get("cardAiIdeasEnabled") === "on",
      businessReviewEnabled: formData.get("businessReviewEnabled") === "on",
      remindersPaused: formData.get("remindersPaused") === "on",
      reminderOfferCode: offer.code,
    },
    session.email,
  );
  revalidatePath("/admin/marketing/settings");
  back("/admin/marketing/settings", { saved: "1" });
}

async function audit(actor: string, action: string, objectId: string) {
  await prisma.auditLog
    .create({ data: { actor, action, objectType: "MarketingAccount", objectId } })
    .catch(() => undefined);
}

export async function actionDisableMarketingAccount(formData: FormData) {
  const session = await requireAdminAction("marketing.accounts");
  const id = String(formData.get("id") ?? "");
  await disableMarketingAccount(id).catch(() => undefined);
  await audit(session.email, "marketing_account_disabled", id);
  back("/admin/marketing/accounts", { done: "disabled" });
}

export async function actionDeleteMarketingAccount(formData: FormData) {
  const session = await requireAdminAction("marketing.accounts");
  const id = String(formData.get("id") ?? "");
  if (String(formData.get("confirm") ?? "") !== "delete") back("/admin/marketing/accounts", { error: "Type delete to confirm." });
  await deleteMarketingAccount(id).catch(() => undefined);
  await audit(session.email, "marketing_account_deleted", id);
  back("/admin/marketing/accounts", { done: "deleted" });
}

export async function actionRunMarketingSweep() {
  await requireAdminAction("marketing.accounts");
  const report = await runMarketingSweep();
  back("/admin/marketing", { swept: JSON.stringify(report) });
}

export async function actionTestMarketingEmail(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const key = String(formData.get("key") ?? "");
  const origin = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  let host = "localhost";
  try {
    host = new URL(origin).hostname;
  } catch {
    /* default */
  }
  const rendered = renderMarketingEmail(
    key,
    {
      first_name: "Amara",
      card_url: `${origin}/card-preview?name=example`,
      card_link: "https://inflr.me/example",
      finish_url: `${origin}/get-your-card?step=return`,
      end_date: "2027-03-11",
      delete_date: "2027-04-10",
      offer_code: "WELCOME10",
      unsubscribe_url: `${origin}/get-your-card?step=unsubscribe`,
      support_url: `${origin}/support`,
      verification_code: "123456",
    },
    [host],
  );
  const { sendMail } = await import("@/lib/mail");
  const sent = await sendMail({ to: session.email, subject: `[Test] ${rendered.subject}`, text: rendered.text, html: rendered.html });
  back("/admin/marketing/emails", sent.ok ? { sent: key } : { error: sent.error });
}

/** Saves one landing page's copy, slides and examples (Marketing › Landing pages). */
export async function actionSaveLandingContent(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const { introFromForm, isLandingPageKey, normalizeContent, parseExampleLines, saveLandingContent, slidesFromRows, MAX_SLIDES } = await import("@/lib/marketing/content");
  const { saveUploadedImage } = await import("@/lib/cms");
  const page = String(formData.get("page") ?? "");
  if (!isLandingPageKey(page)) back("/admin/marketing/pages", { error: "Unknown page." });
  const rows = [];
  try {
    for (let index = 0; index <= MAX_SLIDES; index += 1) {
      if (!formData.has(`slide${index}_image`) && !formData.has(`slide${index}_file`)) continue;
      const uploaded = await saveUploadedImage(formData.get(`slide${index}_file`));
      rows.push({
        image: uploaded ?? String(formData.get(`slide${index}_image`) ?? ""),
        alt: String(formData.get(`slide${index}_alt`) ?? ""),
        tags: String(formData.get(`slide${index}_tags`) ?? ""),
        order: Number(formData.get(`slide${index}_order`) ?? index + 1) || index + 1,
        remove: formData.get(`slide${index}_remove`) === "on",
      });
    }
  } catch (error) {
    back("/admin/marketing/pages", { error: error instanceof Error ? error.message : "Could not save the image.", page });
  }
  // Intro example photos: an upload wins over the typed path.
  const introImages: string[] = [];
  try {
    for (let index = 0; index < MAX_SLIDES; index += 1) {
      const uploaded = await saveUploadedImage(formData.get(`intro_ex${index}_file`));
      introImages.push(uploaded ?? String(formData.get(`intro_ex${index}_image`) ?? ""));
    }
  } catch (error) {
    back("/admin/marketing/pages", { error: error instanceof Error ? error.message : "Could not save the image.", page });
  }
  const slides = slidesFromRows(rows);
  if (!slides.length) back("/admin/marketing/pages", { error: "Keep at least one slide with an image.", page });
  const content = normalizeContent(page, {
    slides,
    intervalSeconds: Number(formData.get("intervalSeconds")),
    headline: formData.get("headline"),
    headlineAccent: String(formData.get("headlineAccent") ?? ""),
    subheading: formData.get("subheading"),
    ctaLabel: formData.get("ctaLabel"),
    examplesTitle: formData.get("examplesTitle"),
    examples: parseExampleLines(String(formData.get("examples") ?? "")),
    intro: introFromForm(page, (key) => String(formData.get(key) ?? ""), introImages),
  });
  await saveLandingContent(page, content, session.email);
  revalidatePath("/admin/marketing/pages");
  back("/admin/marketing/pages", { saved: page, page });
}

export async function actionResetLandingContent(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const { isLandingPageKey, resetLandingContent } = await import("@/lib/marketing/content");
  const page = String(formData.get("page") ?? "");
  if (!isLandingPageKey(page)) back("/admin/marketing/pages", { error: "Unknown page." });
  await resetLandingContent(page, session.email);
  revalidatePath("/admin/marketing/pages");
  back("/admin/marketing/pages", { reset: page, page });
}
