"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cardChrome } from "@/lib/entitlements";
import { creatorEntitlementsForSlug } from "@/lib/entitlements-db";
import { recordCreatorCtaClick } from "@/lib/short-link";

export async function actionRecordCardCta(formData: FormData) {
  const slug = String(formData.get("slug") ?? "").trim().slice(0, 80);
  if (!slug) redirect("/");
  const h = await headers();
  await recordCreatorCtaClick(slug, {
    userAgent: h.get("user-agent"),
    referrer: h.get("referer"),
  });
  // Collaboration CTA on the plan opens the invitation on the profile; otherwise the button opens the profile.
  const limits = await creatorEntitlementsForSlug(slug).catch(() => null);
  const invite = limits ? cardChrome(limits).ctaInvite : false;
  redirect(`/creators/${slug}${invite ? "?invite=1" : ""}`);
}
