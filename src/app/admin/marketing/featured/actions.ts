"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { adminAddFeatured, endFeatured, saveFeaturedSettings } from "@/lib/featured-placement";
import { FEATURED_MAX_SLOTS, checkPackageRows, type PackageRowInput } from "@/lib/featured-placement/rules";
import { addSponsoredPlacement, removeSponsoredPlacement } from "@/lib/sponsored-placement";

const PATH = "/admin/marketing/featured";

function back(query: string): never {
  revalidatePath("/discover");
  revalidatePath("/");
  revalidatePath(PATH);
  redirect(`${PATH}?${query}`);
}

function fail(error: string): never {
  redirect(`${PATH}?error=${encodeURIComponent(error)}`);
}

export async function actionSaveFeaturedSettings(formData: FormData) {
  const session = await requireAdminAction("cards.edit");
  const maxSlots = Number(formData.get("maxSlots"));
  if (!Number.isInteger(maxSlots) || maxSlots < 1 || maxSlots > FEATURED_MAX_SLOTS) fail(`Featured at once must be a whole number from 1 to ${FEATURED_MAX_SLOTS}. Nothing changed.`);
  const label = String(formData.get("label") ?? "").replace(/\s+/g, " ").trim();
  if (!label || label.length > 30) fail("The label must be 1 to 30 characters. Nothing changed.");
  const count = Math.min(40, Math.max(0, Number(formData.get("packageCount")) || 0));
  const rows: PackageRowInput[] = [];
  for (let i = 0; i < count; i++) {
    rows.push({
      id: String(formData.get(`pkg_${i}_id`) ?? ""),
      name: String(formData.get(`pkg_${i}_name`) ?? ""),
      days: String(formData.get(`pkg_${i}_days`) ?? ""),
      price: String(formData.get(`pkg_${i}_price`) ?? ""),
      active: formData.get(`pkg_${i}_active`) === "on",
      remove: formData.get(`pkg_${i}_remove`) === "on",
    });
  }
  const checked = checkPackageRows(rows);
  if (!checked.ok) fail(`${checked.error} Nothing changed.`);
  const buyerPlans = formData.getAll("buyerPlans").map((value) => String(value).trim()).filter(Boolean);
  const allPlans = formData.get("allPlans") === "on";
  await saveFeaturedSettings(
    {
      enabled: formData.get("enabled") === "on",
      maxSlots,
      showOnDiscover: formData.get("showOnDiscover") === "on",
      showOnHome: formData.get("showOnHome") === "on",
      label,
      buyerPlans: allPlans ? [] : buyerPlans,
      packages: checked.packages,
    },
    session.email,
  );
  back("saved=settings");
}

export async function actionAdminAddFeatured(formData: FormData) {
  const session = await requireAdminAction("cards.edit");
  const slug = String(formData.get("creatorSlug") ?? "");
  const daysText = String(formData.get("days") ?? "").trim();
  if (!daysText) {
    // No end date: a hand-picked placement, shown after the paid ones.
    const result = await addSponsoredPlacement(slug);
    if (!result.ok) fail(result.error);
    back("saved=placement");
  }
  const result = await adminAddFeatured({ creatorSlug: slug, days: Number(daysText), actor: session.email });
  if (!result.ok) fail(result.error);
  back("saved=placement");
}

export async function actionEndFeatured(formData: FormData) {
  const session = await requireAdminAction("cards.edit");
  const result = await endFeatured({ id: String(formData.get("id") ?? ""), actor: session.email, refunded: formData.get("refunded") === "1" });
  if (!result.ok) fail(result.error);
  back("saved=placement");
}

export async function actionRemoveHandPicked(formData: FormData) {
  await requireAdminAction("cards.edit");
  await removeSponsoredPlacement(String(formData.get("id") ?? ""));
  back("saved=placement");
}
