"use server";

import { requireAdminAction } from "@/app/admin/guard";
import { requireCollabFinanceHighRisk } from "@/lib/admin-auth";
import { getCollabControlPlane, saveCollabControlPlane } from "@/lib/collab-control-plane";
import { enqueueMarketplaceApplicationExpireSweep } from "@/lib/jobs";
import { setProductSwitch } from "@/lib/product-switches";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

function num(formData: FormData, key: string, fallback: number) {
  const value = Number(formData.get(key));
  return Number.isFinite(value) ? Math.floor(value) : fallback;
}

function bool(formData: FormData, key: string) {
  return String(formData.get(key) ?? "") === "1" || String(formData.get(key) ?? "") === "on";
}

/** Each part of the collaboration rules now sits on the page it governs (Collaboration ops was removed). */
const PART_PAGES = {
  dual: "/admin/trust",
  mentorship: "/admin/plans",
  guest: "/admin/guests",
  expire: "/admin/marketplace-listings",
} as const;
type Part = keyof typeof PART_PAGES;

export async function actionSaveCollabRules(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const part = String(formData.get("part") ?? "") as Part;
  const back = PART_PAGES[part];
  if (!back) redirect("/admin?error=forbidden");
  const anchor = "#collab-rules";
  const current = await getCollabControlPlane();
  if (part === "dual") {
    const dualUsd = Number(formData.get("dualApprovalUsd"));
    const dualApprovalThresholdCents = Number.isFinite(dualUsd) && dualUsd >= 0 ? Math.round(dualUsd * 100) : current.dualApprovalThresholdCents;
    // A change to the dual-approval money threshold is high-risk and needs the password.
    if (dualApprovalThresholdCents !== current.dualApprovalThresholdCents) {
      const stepUp = await requireCollabFinanceHighRisk(session, String(formData.get("stepUpPassword") ?? ""));
      if (!stepUp.ok) redirect(`${back}?${part === "dual" ? "tab=settings&" : ""}error=${encodeURIComponent(stepUp.error)}${anchor}`);
    }
    await saveCollabControlPlane({ actor: session.email, dualApprovalThresholdCents });
  } else if (part === "mentorship") {
    await saveCollabControlPlane({
      actor: session.email,
      mentorship: {
        enabled: bool(formData, "mentorshipEnabled"),
        minFollowers: num(formData, "minFollowers", current.mentorship.minFollowers),
        requireIdentityVerified: bool(formData, "requireIdentityVerified"),
        requireGlobalPayoutReady: bool(formData, "requireGlobalPayoutReady"),
        notes: String(formData.get("mentorshipNotes") ?? ""),
      },
    });
    await setProductSwitch("paid_mentoring", bool(formData, "paidMentoring"));
  } else if (part === "guest") {
    await saveCollabControlPlane({
      actor: session.email,
      guestCollab: {
        proposeSoft: num(formData, "proposeSoft", current.guestCollab.proposeSoft),
        proposeHard: num(formData, "proposeHard", current.guestCollab.proposeHard),
        applySoft: num(formData, "applySoft", current.guestCollab.applySoft),
        applyHard: num(formData, "applyHard", current.guestCollab.applyHard),
      },
    });
  } else {
    await saveCollabControlPlane({
      actor: session.email,
      applicationExpire: {
        mode: String(formData.get("applicationExpireMode") ?? "manual") === "auto" ? "auto" : "manual",
        afterDays: num(formData, "applicationExpireAfterDays", current.applicationExpire.afterDays),
      },
    });
  }
  revalidatePath(back);
  redirect(`${back}?saved=collab_rules${anchor}`);
}

export async function actionQueueApplicationExpireSweep() {
  await requireAdminAction("collab_finance.manage");
  await enqueueMarketplaceApplicationExpireSweep();
  revalidatePath("/admin/jobs");
  redirect("/admin/jobs?ran=application_expire");
}
