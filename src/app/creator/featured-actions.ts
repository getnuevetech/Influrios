"use server";

import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";
import { startFeaturedPurchase, startFreePlanDays } from "@/lib/featured-placement";
import { getAppOrigin } from "@/lib/billing";
import { requireSensitiveStepUp } from "@/lib/member-2fa";

function fail(error: string): never {
  redirect(`/creator?featuredError=${encodeURIComponent(error)}#featured`);
}

export async function actionBuyFeatured(formData: FormData) {
  await requireSensitiveStepUp({ returnTo: "/creator#featured" }); // Two-step verification (security review M8).
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/creator");
  const started = await startFeaturedPurchase({
    userId: account.id,
    email: account.email ?? "",
    packageId: String(formData.get("packageId") ?? ""),
    returnUrl: `${getAppOrigin()}/creator`,
  });
  if (!started.ok) fail(started.error);
  redirect(started.url);
}

export async function actionUseFreeFeaturedDays() {
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/creator");
  const used = await startFreePlanDays({ userId: account.id });
  if (!used.ok) fail(used.error);
  redirect("/creator?featured=started#featured");
}
