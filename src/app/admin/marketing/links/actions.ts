"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { prisma } from "@/lib/db";
import { createTrackedLink, deleteChannel, deleteTrackedLink, saveChannel, setTrackedLinkArchived } from "@/lib/marketing/traffic-store";

const PATH = "/admin/marketing/links";

function back(params: Record<string, string>): never {
  redirect(`${PATH}?${new URLSearchParams(params).toString()}`);
}

async function audit(actor: string, action: string, objectType: string, objectId: string) {
  await prisma.auditLog.create({ data: { actor, action, objectType, objectId } }).catch(() => undefined);
}

export async function actionCreateTrackedLink(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  // "lp:{id}" is an admin-made landing page; the link counts for that page within its funnel.
  let page = String(formData.get("page") ?? "");
  let landingPageId = "";
  if (page.startsWith("lp:")) {
    const { landingPageById } = await import("@/lib/marketing/landing-pages");
    const { landingType } = await import("@/lib/marketing/landing-types");
    const landing = await landingPageById(page.slice(3));
    if (!landing) back({ error: "That landing page no longer exists." });
    page = landingType(landing.type)!.funnel;
    landingPageId = landing.id;
  }
  const result = await createTrackedLink(
    {
      page,
      landingPageId,
      channelKey: formData.get("channel"),
      campaign: formData.get("campaign"),
      code: formData.get("code"),
      label: formData.get("label"),
    },
    session.email,
  );
  if (!result.ok) back({ error: result.problem });
  await audit(session.email, "marketing_link_created", "MarketingTrackedLink", result.id);
  revalidatePath(PATH);
  back({ created: result.code });
}

export async function actionArchiveTrackedLink(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = String(formData.get("id") ?? "");
  const archived = formData.get("archived") === "1";
  await setTrackedLinkArchived(id, archived).catch(() => undefined);
  await audit(session.email, archived ? "marketing_link_archived" : "marketing_link_restored", "MarketingTrackedLink", id);
  revalidatePath(PATH);
  back({ done: archived ? "archived" : "restored" });
}

export async function actionSaveChannel(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const mode = formData.get("mode") === "create" ? "create" : "update";
  const result = await saveChannel(
    {
      key: formData.get("key"),
      label: formData.get("label"),
      medium: formData.get("medium"),
      domains: formData.get("domains"),
      sortOrder: formData.get("sortOrder"),
      active: formData.get("active") === "on",
    },
    session.email,
    mode,
  ).catch(() => ({ ok: false as const, problem: "Could not save the channel." }));
  if (!result.ok) back({ error: result.problem, tab: "channels" });
  await audit(session.email, mode === "create" ? "marketing_channel_created" : "marketing_channel_updated", "MarketingChannel", result.key);
  revalidatePath(PATH);
  back({ saved: result.key, tab: "channels" });
}

function confirmed(formData: FormData) {
  return String(formData.get("confirm") ?? "").trim().toLowerCase() === "delete";
}

export async function actionDeleteTrackedLink(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = String(formData.get("id") ?? "");
  const view: Record<string, string> = formData.get("archived") === "1" ? { show: "archived" } : {};
  if (!confirmed(formData)) back({ error: "Type delete in the box to delete the link.", ...view });
  if (!(await deleteTrackedLink(id).catch(() => false))) back({ error: "That link no longer exists.", ...view });
  await audit(session.email, "marketing_link_deleted", "MarketingTrackedLink", id);
  revalidatePath(PATH);
  back({ done: "deleted", ...view });
}

export async function actionDeleteChannel(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const key = String(formData.get("key") ?? "");
  if (!confirmed(formData)) back({ error: "Type delete in the box to delete the channel.", tab: "channels" });
  const result = await deleteChannel(key).catch(() => ({ ok: false as const, problem: "Could not delete the channel." }));
  if (!result.ok) back({ error: `${key}: ${result.problem}`, tab: "channels" });
  await audit(session.email, "marketing_channel_deleted", "MarketingChannel", key);
  revalidatePath(PATH);
  back({ deleted: key, tab: "channels" });
}
