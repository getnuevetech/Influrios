"use server";

import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { clientIpFrom } from "@/lib/client-ip";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { accountDestination } from "@/lib/account-nav";
import { safeNextPath } from "@/lib/account-policy";
import { loginDestination, recipientEmailForReturn } from "@/lib/invite-return";
import {
  ACCOUNT_EXISTS_NOTIFIED,
  accountEmailMatches,
  clearAccountSession,
  getAccountSession,
  homePathForRole,
  loginAccount,
  registerAccount,
  verifyAccountPassword,
  requestPasswordReset,
  resendAccountVerification,
  resetPassword,
  setAccountPassword,
  signOutEverywhere,
  verifyAccountEmail,
} from "@/lib/accounts";
import {
  AUTH_LOCKOUT_GENERIC_MESSAGE,
  lockoutMessage,
  recordAuthFailure,
  recordAuthSuccess,
} from "@/lib/auth-lockout";
import { REFERRAL_COOKIE } from "@/lib/referral-cookie";
import { recordReferralRegistration } from "@/lib/referrals";

function back(path: string, error: string, next?: string) {
  const url = new URL(path, "http://influrios.local");
  url.searchParams.set("error", error);
  if (next) url.searchParams.set("next", next);
  redirect(`${url.pathname}?${url.searchParams.toString()}`);
}

function clientIp(headerStore: Headers) {
  return clientIpFrom(headerStore);
}

export async function actionRegister(formData: FormData) {
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const email = String(formData.get("email") ?? "");
  const requestedReturn = String(formData.get("returnTo") ?? "");
  const returnTo =
    requestedReturn === "/claim" || requestedReturn === "/register" || requestedReturn === "/signup"
      ? requestedReturn
      : "/signup";
  const role = String(formData.get("role") ?? "") === "BUSINESS" ? "BUSINESS" : "CREATOR";
  if (formData.get("consent") !== "on") {
    back(returnTo, "Consent is required to create an account.", next);
  }
  // Same check as the sign-up page, for a form posted from an old tab.
  const { redirectIfSignupClosed } = await import("@/lib/visitor-country");
  await redirectIfSignupClosed(returnTo);
  const headerStore = await headers();
  const ip = clientIp(headerStore);
  const locked = await lockoutMessage("register", ip, email);
  if (locked) back(returnTo, AUTH_LOCKOUT_GENERIC_MESSAGE, next);
  try {
    const user = await registerAccount({
      email,
      name: String(formData.get("name") ?? ""),
      password: String(formData.get("password") ?? ""),
      source: "register",
      ip: ip === "unknown" ? null : ip,
      role,
    });
    const jar = await cookies();
    const shortLinkId = jar.get(REFERRAL_COOKIE)?.value ?? "";
    if (shortLinkId) {
      await recordReferralRegistration({
        userId: user.id,
        email: user.email,
        shortLinkId,
      }).catch((error) => {
        console.error("referral registration", error);
      });
      jar.set(REFERRAL_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
    }
    await recordAuthSuccess("register", ip, email);
  } catch (error) {
    await recordAuthFailure("register", ip, email);
    // The email already has a verified account: its owner was emailed a link. Same screen as a new sign-up.
    if ((error as Error & { code?: string }).code !== ACCOUNT_EXISTS_NOTIFIED) {
      back(returnTo, error instanceof Error ? error.message : "Could not register.", next);
    }
  }
  const verifyNext =
    role === "BUSINESS" && (next === "/creator" || next.startsWith("/creator?")) ? "/business" : next;
  redirect(`/account/verify?email=${encodeURIComponent(email.trim().toLowerCase())}&next=${encodeURIComponent(verifyNext)}`);
}

export async function actionLogin(formData: FormData) {
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const email = String(formData.get("email") ?? "");
  const headerStore = await headers();
  const ip = clientIp(headerStore);
  const locked = await lockoutMessage("account-login", ip, email);
  if (locked) back("/login", AUTH_LOCKOUT_GENERIC_MESSAGE, next);
  let user: Awaited<ReturnType<typeof loginAccount>> | null = null;
  try {
    user = await loginAccount(email, String(formData.get("password") ?? ""));
    if (!user || !accountEmailMatches(user.email, email)) {
      await clearAccountSession();
      back("/login", "That email does not match the account that was signed in.", next);
    }
    await recordAuthSuccess("account-login", ip, email);
  } catch (error) {
    const coded = error as Error & { code?: string };
    if (coded.code === "unverified") {
      redirect(`/account/verify?email=${encodeURIComponent(email.trim().toLowerCase())}&next=${encodeURIComponent(next)}`);
    }
    await recordAuthFailure("account-login", ip, email);
    back("/login", coded.message || "Could not log in.", next);
  }
  const fallback = homePathForRole(user?.role);
  const requested = accountDestination(user?.role, next);
  const destination = loginDestination({
    next: requested,
    accountEmail: user?.email ?? email,
    recipientEmail: await recipientEmailForReturn(requested),
    fallback,
  });
  redirect(destination);
}

export async function actionVerifyEmail(formData: FormData) {
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const email = String(formData.get("email") ?? "");
  const headerStore = await headers();
  const ip = clientIp(headerStore);
  const locked = await lockoutMessage("account-verify", ip, email);
  if (locked) {
    redirect(
      `/account/verify?email=${encodeURIComponent(email.trim().toLowerCase())}&next=${encodeURIComponent(next)}&error=${encodeURIComponent(AUTH_LOCKOUT_GENERIC_MESSAGE)}`,
    );
  }
  let user: Awaited<ReturnType<typeof verifyAccountEmail>> | null = null;
  try {
    user = await verifyAccountEmail(email, String(formData.get("code") ?? ""));
    await recordAuthSuccess("account-verify", ip, email);
    // A temporary marketing account (such as a /campaign-brief business) closes once the email is verified.
    await import("@/lib/marketing/store").then((lib) => lib.closeMarketingAccountForEmail(user?.email)).catch(() => undefined);
  } catch (error) {
    await recordAuthFailure("account-verify", ip, email);
    const message = error instanceof Error ? error.message : "Verification failed.";
    redirect(
      `/account/verify?email=${encodeURIComponent(email.trim().toLowerCase())}&next=${encodeURIComponent(next)}&error=${encodeURIComponent(message)}`,
    );
  }
  if (!user?.passwordHash) {
    redirect(`/account/password?next=${encodeURIComponent(accountDestination(user?.role, next))}`);
  }
  const fallback = homePathForRole(user?.role);
  const requested = accountDestination(user?.role, next);
  const destination = loginDestination({
    next: requested,
    accountEmail: user.email,
    recipientEmail: await recipientEmailForReturn(requested),
    fallback,
  });
  // First verification: send incomplete profiles to edit once; login later uses the dashboard.
  if (destination === "/creator") {
    redirect(`${destination}?welcome=1`);
  }
  redirect(destination);
}

export async function actionResendVerification(formData: FormData) {
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const headerStore = await headers();
  const ip = clientIp(headerStore);
  const locked = await lockoutMessage("account-verify", ip, email);
  if (locked) {
    redirect(
      `/account/verify?email=${encodeURIComponent(email)}&next=${encodeURIComponent(next)}&error=${encodeURIComponent(AUTH_LOCKOUT_GENERIC_MESSAGE)}`,
    );
  }
  // Each code email counts toward the send limit. A resend never clears the wrong-code count, so it
  // cannot be used to keep guessing.
  const sendLocked = await lockoutMessage("verify-send", ip, email);
  if (sendLocked) {
    redirect(
      `/account/verify?email=${encodeURIComponent(email)}&next=${encodeURIComponent(next)}&error=${encodeURIComponent(AUTH_LOCKOUT_GENERIC_MESSAGE)}`,
    );
  }
  await recordAuthFailure("verify-send", ip, email);
  try {
    await resendAccountVerification(email);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not resend the code.";
    redirect(
      `/account/verify?email=${encodeURIComponent(email)}&next=${encodeURIComponent(next)}&error=${encodeURIComponent(message)}`,
    );
  }
  redirect(
    `/account/verify?email=${encodeURIComponent(email)}&next=${encodeURIComponent(next)}&resent=1`,
  );
}

export async function actionRequestReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const headerStore = await headers();
  const ip = clientIp(headerStore);
  const locked = await lockoutMessage("password-reset", ip, email);
  if (locked) {
    redirect("/account/reset?sent=1");
  }
  await requestPasswordReset(email).catch(() => null);
  await recordAuthFailure("password-reset", ip, email);
  redirect("/account/reset?sent=1");
}

export async function actionResetPassword(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  try {
    await resetPassword(token, String(formData.get("password") ?? ""));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Reset failed.";
    redirect(`/account/reset?token=${encodeURIComponent(token)}&error=${encodeURIComponent(message)}`);
  }
  const session = await getAccountSession().catch(() => null);
  redirect(homePathForRole(session?.role));
}

export async function actionSetPassword(formData: FormData) {
  const session = await getAccountSession();
  if (!session) redirect("/login?next=/account/password");
  const next = safeNextPath(String(formData.get("next") ?? ""), homePathForRole(session.role));
  // First password only. Changing an existing password needs the current one (Account > Security).
  if (session.hasPassword) redirect("/account?tab=security");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password !== confirm) {
    redirect(
      `/account/password?next=${encodeURIComponent(next)}&error=${encodeURIComponent("Passwords do not match.")}`,
    );
  }
  try {
    await setAccountPassword(session.id, password);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save password.";
    redirect(`/account/password?next=${encodeURIComponent(next)}&error=${encodeURIComponent(message)}`);
  }
  const fallback = homePathForRole(session.role);
  redirect(
    loginDestination({
      next,
      accountEmail: session.email,
      recipientEmail: await recipientEmailForReturn(next),
      fallback,
    }),
  );
}

/** Ends every signed-in session for this account, on every device, then signs this browser out. */
export async function actionSignOutEverywhere() {
  const session = await getAccountSession();
  if (!session) redirect("/login");
  await signOutEverywhere(session.id);
  const { clearCreatorSession } = await import("@/lib/claim");
  await clearCreatorSession().catch(() => undefined);
  redirect(`/login?error=${encodeURIComponent("You were signed out on every device. Log in again here.")}`);
}

export async function actionLogout(formData?: FormData) {
  await clearAccountSession();
  const { clearCreatorSession } = await import("@/lib/claim");
  await clearCreatorSession().catch(() => undefined);
  const nextRaw = String(formData?.get("next") ?? "").trim();
  if (nextRaw) {
    const next = safeNextPath(nextRaw, "/");
    if (next.startsWith("/collaboration/contracts")) {
      redirect(`/login?next=${encodeURIComponent(next)}`);
    }
  }
  redirect("/");
}

export async function actionSaveEmailPreference(formData: FormData) {
  const session = await getAccountSession();
  if (!session) redirect("/login?next=/account/notifications");
  const { saveEmailPreference } = await import("@/lib/email-live");
  await saveEmailPreference({
    email: session.email,
    collaborations: formData.get("collaborations") === "on",
    billing: formData.get("billing") === "on",
    outreach: formData.get("outreach") === "on",
    productNews: formData.get("productNews") === "on",
  });
  redirect("/account?tab=notifications&saved=1");
}

export async function actionSaveCommPreference(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const session = await getAccountSession();
  if (!session) redirect("/login?next=/account");
  try {
    const { setUserCommPreference } = await import("@/lib/comm-templates");
    await setUserCommPreference({
      userId: session.id,
      phone: String(formData.get("phone") ?? ""),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save preference.";
    redirect(`/account?tab=notifications&error=${encodeURIComponent(message)}`);
  }
  redirect("/account?tab=notifications&saved=1");
}

export async function actionSavePersonalDetails(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const session = await getAccountSession();
  if (!session) redirect("/login?next=/account?tab=account");
  const name = String(formData.get("name") ?? "").trim();
  const displayName = String(formData.get("displayName") ?? "").trim();
  if (!name) redirect("/account?tab=account&error=Name%20is%20required.");
  const { prisma } = await import("@/lib/db");
  await prisma.user.update({ where: { id: session.id }, data: { name } });
  const { getCreatorSessionDraft, updateDraftProfile } = await import("@/lib/claim");
  const draft = await getCreatorSessionDraft().catch(() => null);
  if (draft && displayName) await updateDraftProfile(draft.id, { displayName });
  redirect("/account?tab=account&saved=details");
}

export async function actionSaveCountry(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const session = await getAccountSession();
  if (!session) redirect("/login?next=/account?tab=account");
  const country = String(formData.get("country") ?? "").trim();
  if (!country) redirect(`/account?tab=account&error=${encodeURIComponent("Choose a country.")}`);
  // Only Live countries can be chosen (Country routes + Legal).
  const notLive = await (await import("@/lib/launch-countries")).notLiveCountryError(country);
  if (notLive) redirect(`/account?tab=account&error=${encodeURIComponent(notLive)}`);
  const { getCreatorSessionDraft, updateDraftProfile } = await import("@/lib/claim");
  const draft = await getCreatorSessionDraft().catch(() => null);
  if (!draft) {
    redirect(`/account?tab=account&error=${encodeURIComponent("Create your Influencer Card before changing country.")}`);
  }
  let saved: Awaited<ReturnType<typeof updateDraftProfile>>;
  try {
    saved = await updateDraftProfile(draft.id, { locationCountry: country });
  } catch (error) {
    redirect(`/account?tab=account&error=${encodeURIComponent(error instanceof Error ? error.message : "Could not save the country.")}`);
  }
  if (saved.countryReview) redirect("/account?tab=account&country=review");
  redirect("/account?tab=account&saved=country");
}

export async function actionReplacePassword(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const session = await getAccountSession();
  if (!session) redirect("/login?next=/account?tab=security");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password !== confirm) {
    redirect(`/account?tab=security&error=${encodeURIComponent("Passwords do not match.")}`);
  }
  if (session.hasPassword) {
    // Guessing the current password from a signed-in browser counts like a failed sign-in.
    const ip = clientIp(await headers());
    if (await lockoutMessage("account-login", ip, session.email)) {
      redirect(`/account?tab=security&error=${encodeURIComponent(AUTH_LOCKOUT_GENERIC_MESSAGE)}`);
    }
    const { prisma } = await import("@/lib/db");
    const user = await prisma.user.findUnique({ where: { id: session.id }, select: { passwordHash: true } });
    const current = String(formData.get("current") ?? "");
    if (!user?.passwordHash || !verifyAccountPassword(current, user.passwordHash)) {
      await recordAuthFailure("account-login", ip, session.email);
      redirect(`/account?tab=security&error=${encodeURIComponent("Current password is incorrect.")}`);
    }
  }
  try {
    await setAccountPassword(session.id, password);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save password.";
    redirect(`/account?tab=security&error=${encodeURIComponent(message)}`);
  }
  redirect("/account?tab=security&saved=password");
}
