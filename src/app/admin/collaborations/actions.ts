"use server";

import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import {
  advanceCollaboration,
  clampWindowDays,
  getCollaborationSettings,
  isCollaborationStatus,
  normalizeCommercialOptions,
} from "@/lib/collaborations";
import { prisma } from "@/lib/db";

export async function actionSaveCollaborationSettings(formData: FormData) {
  await requireAdminAction("collaborations.edit");
  const windowDays = clampWindowDays(Number(formData.get("windowDays")));
  const commercialOptions = normalizeCommercialOptions(String(formData.get("commercialOptions") ?? ""));
  if (!commercialOptions) {
    redirect("/admin/plans?error=Add at least one commercial option, each under 80 characters.#proposal-rules");
  }
  const existing = await getCollaborationSettings().catch(() => null);
  if (!existing) redirect("/admin/plans?error=The database is unavailable.#proposal-rules");
  await prisma.collaborationSettings.update({
    where: { id: "default" },
    data: { windowDays, commercialOptions },
  });
  redirect("/admin/plans?saved=proposal_rules#proposal-rules");
}

export async function actionSetCollaborationStatus(formData: FormData) {
  const session = await requireAdminAction("collaborations.edit");
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!isCollaborationStatus(status)) {
    redirect("/admin/deals?view=proposals&error=Unknown status.");
  }
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 8) {
    redirect("/admin/deals?view=proposals&error=Add a reason of at least 8 characters for this status change.");
  }
  const current = await prisma.collaboration.findUnique({ where: { id }, select: { status: true } });
  if (!current) redirect("/admin/deals?view=proposals&error=That proposal was not found.");
  if (current.status === status) redirect("/admin/deals?view=proposals&saved=status");
  const result = await advanceCollaboration({
    id,
    to: status,
    actorUserId: null,
    adminOverride: { email: session.email, reason },
    enforceLimit: false,
  });
  if (!result.ok) redirect(`/admin/deals?view=proposals&error=${encodeURIComponent(result.error)}`);
  await prisma.auditLog
    .create({
      data: {
        actor: session.email,
        action: "collaboration.status",
        objectType: "Collaboration",
        objectId: id,
        after: { from: current.status, to: status, reason },
      },
    })
    .catch(() => undefined);
  redirect("/admin/deals?view=proposals&saved=status");
}
