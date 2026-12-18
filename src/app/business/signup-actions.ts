"use server";

import { resolveCountry } from "@/lib/countries";
import { clientIpFrom } from "@/lib/client-ip";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ACCOUNT_EXISTS_NOTIFIED, registerAccount } from "@/lib/accounts";
import { AUTH_LOCKOUT_GENERIC_MESSAGE, lockoutMessage, recordAuthFailure, recordAuthSuccess } from "@/lib/auth-lockout";
import { ensureOwnedBusinessWorkspace } from "@/lib/business";
import { prisma } from "@/lib/db";

function clientIp(headerStore: Headers) {
  return clientIpFrom(headerStore);
}

function back(error: string): never {
  redirect(`/business?error=${encodeURIComponent(error)}#create-profile`);
}

function cleanEmail(value: string) {
  return value.trim().toLowerCase().slice(0, 254);
}

/** Business marketing signup: creates the User (role BUSINESS) + owned workspace in one step. */
export async function actionRegisterBusiness(formData: FormData) {
  if (formData.get("consent") !== "on") {
    back("Agree to the business account terms and privacy policy to continue.");
  }

  const businessName = String(formData.get("businessName") ?? "").trim().slice(0, 120);
  const email = cleanEmail(String(formData.get("email") ?? ""));
  const password = String(formData.get("password") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");
  const country = String(formData.get("country") ?? "").trim();
  const state = String(formData.get("state") ?? "").trim();
  const city = String(formData.get("city") ?? "").trim();
  const businessType = String(formData.get("businessType") ?? "").trim();
  const contactName = String(formData.get("contactName") ?? "").trim().slice(0, 120);
  const contactEmail = cleanEmail(String(formData.get("contactEmail") ?? ""));
  const contactPhone = String(formData.get("contactPhone") ?? "").trim().slice(0, 40);

  if (!businessName) back("Business name is required.");
  if (!email) back("Business email is required.");
  if (!country) back("Country is required.");
  const knownCountry = resolveCountry(country);
  if (!knownCountry) back("Choose the country from the list.");
  // A business in a country Influrios is not in yet joins the waitlist instead.
  const { launchStatusOf } = await import("@/lib/launch-countries");
  if (knownCountry && (await launchStatusOf(knownCountry.code)) === "off") {
    const { notAvailableHref } = await import("@/lib/visitor-country");
    redirect(notAvailableHref("/business", knownCountry.code));
  }
  if (password !== confirmPassword) back("Passwords do not match.");

  const headerStore = await headers();
  const ip = clientIp(headerStore);
  if (await lockoutMessage("register", ip, email)) back(AUTH_LOCKOUT_GENERIC_MESSAGE);

  const plan = String(formData.get("plan") ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "")
    .slice(0, 32);
  const next = plan ? `/business/home?plan=${encodeURIComponent(plan)}` : "/business/home";
  const verifyPath = `/account/verify?email=${encodeURIComponent(email)}&next=${encodeURIComponent(next)}`;

  let userId: string;
  try {
    // Account identity is the business: name + email for login. Contact person is profile-only.
    const user = await registerAccount({
      email,
      name: businessName,
      password,
      source: "business-register",
      ip: ip === "unknown" ? null : ip,
      role: "BUSINESS",
    });
    userId = user.id;
    await recordAuthSuccess("register", ip, email);
  } catch (error) {
    await recordAuthFailure("register", ip, email);
    // The email already has a verified account: its owner was emailed a link and nothing on that account
    // changes (no workspace or profile is added). The visitor sees the same screen as a new sign-up.
    if ((error as Error & { code?: string }).code === ACCOUNT_EXISTS_NOTIFIED) redirect(verifyPath);
    back(error instanceof Error ? error.message : "Could not register.");
  }

  try {
    await ensureOwnedBusinessWorkspace(userId, {
      name: businessName,
      industry: businessType,
    });
    const geography = [city, state, knownCountry?.name ?? country].filter(Boolean).join(", ");
    await prisma.businessProfile.update({
      where: { userId },
      data: {
        ...(geography ? { geography } : {}),
        ...(contactName ? { contactName } : {}),
        ...(contactEmail ? { contactEmail } : {}),
        ...(contactPhone ? { contactPhone } : {}),
        addressLine1: String(formData.get("addressLine1") ?? "").trim() || null,
        addressLine2: String(formData.get("addressLine2") ?? "").trim() || null,
        postalCode: String(formData.get("postalCode") ?? "").trim() || null,
      },
    });
    // registerAccount already records registration docs; also accept business-terms at signup.
    const { recordLegalEvent } = await import("@/lib/legal");
    await recordLegalEvent({
      trigger: "business_registration",
      context: "business_registration",
      userId,
      userRole: "BUSINESS",
      ip: ip === "unknown" ? null : ip,
      extraKeys: ["terms-of-service", "privacy-policy"],
    });
  } catch (error) {
    back(error instanceof Error ? error.message : "Could not set up the business workspace.");
  }

  redirect(verifyPath);
}
