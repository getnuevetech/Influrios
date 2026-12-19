"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { prisma } from "@/lib/db";
import { moderateListing, upsertBusinessRequest, type ListingModeration } from "@/lib/marketplace-listings";

function statusFromForm(value: FormDataEntryValue | null): "draft" | "published" | "closed" {
  const raw = String(value ?? "published");
  if (raw === "draft" || raw === "closed") return raw;
  return "published";
}

/**
 * Add or edit a listing Influrios itself owns (no business workspace). A listing a business or influencer wrote
 * is never edited here: it can only be published, hidden or closed (actionModerateListing).
 */
export async function actionSaveBusinessRequest(formData: FormData) {
  await requireAdminAction("listings.edit");
  const id = String(formData.get("id") ?? "").trim() || undefined;
  try {
    if (id) {
      const row = await prisma.marketplaceBusinessRequest.findUnique({ where: { id }, select: { workspaceId: true } });
      if (!row) throw new Error("That listing no longer exists.");
      if (row.workspaceId) throw new Error("A business wrote this listing. You can publish, hide or close it, not edit it.");
    }
    await upsertBusinessRequest({
      id,
      brand: String(formData.get("brand") ?? ""),
      category: String(formData.get("category") ?? ""),
      budget: String(formData.get("budget") ?? ""),
      location: String(formData.get("location") ?? ""),
      tags: String(formData.get("tags") ?? "")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
      summary: String(formData.get("summary") ?? ""),
      lookingFor: String(formData.get("lookingFor") ?? ""),
      logoUrl: String(formData.get("logoUrl") ?? ""),
      imageUrl: String(formData.get("imageUrl") ?? ""),
      status: statusFromForm(formData.get("status")),
      sortOrder: Number(formData.get("sortOrder") ?? 0),
      // Influrios-owned only: ownership is never set or moved from admin.
      workspaceId: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save request";
    redirect(`/admin/marketplace-listings?error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace-listings");
  redirect("/admin/marketplace-listings?saved=request");
}

/** Publish, hide or close a listing someone else wrote. Hide and close email the reason to the owner. */
export async function actionModerateListing(formData: FormData) {
  const session = await requireAdminAction("listings.edit");
  const kind = String(formData.get("kind") ?? "") === "opportunity" ? "opportunity" : "request";
  const result = await moderateListing({
    kind,
    id: String(formData.get("id") ?? ""),
    action: String(formData.get("moderation") ?? "") as ListingModeration,
    reason: String(formData.get("reason") ?? ""),
    actor: session.email,
  });
  if (!result.ok) redirect(`/admin/marketplace-listings?error=${encodeURIComponent(result.error)}`);
  revalidatePath("/admin/marketplace-listings");
  revalidatePath("/opportunities");
  redirect(`/admin/marketplace-listings?saved=${result.emailed ? "moderated-emailed" : "moderated"}`);
}
