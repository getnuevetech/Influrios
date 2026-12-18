"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { countryByCode } from "@/lib/countries";
import { joinWaitlist, WaitlistInputError } from "@/lib/country-waitlist";
import { launchCountryCode } from "@/lib/launch-countries";
import { CHOSEN_COUNTRY_COOKIE, countryFromRequest, notAvailableHref } from "@/lib/visitor-country";

function safeNext(value: FormDataEntryValue | null) {
  const next = String(value ?? "");
  return next.startsWith("/") && !next.startsWith("//") ? next.slice(0, 300) : "";
}

/** "Notify me": keep the visitor's name and email for their country. */
export async function actionJoinWaitlist(formData: FormData) {
  const next = safeNext(formData.get("next"));
  const country = String(formData.get("country") ?? "");
  const base = notAvailableHref(next, country);
  const join = base.includes("?") ? "&" : "?";
  // Hidden field people never see; a filled one is a bot. Answer as if it worked.
  if (String(formData.get("website") ?? "").trim()) redirect(`${base}${join}joined=1`);
  const detected = countryFromRequest(await headers()).code;
  let name = "";
  try {
    const entry = await joinWaitlist({
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      countryCode: country,
      detectedCountryCode: detected,
      audience: String(formData.get("audience") ?? ""),
      source: next,
    });
    name = entry.name;
  } catch (error) {
    // Only the form's own checks are shown; anything else is logged and gets a plain message.
    const message = error instanceof WaitlistInputError ? error.message : "Could not save that. Try again in a minute.";
    if (!(error instanceof WaitlistInputError)) console.error("waitlist join", error);
    redirect(`${base}${join}error=${encodeURIComponent(message)}`);
  }
  redirect(`${base}${join}joined=1&name=${encodeURIComponent(name.split(" ")[0] ?? "")}`);
}

/** "Choose your country": for travellers and VPN users. The ID check later must still match. */
export async function actionChooseCountry(formData: FormData) {
  const next = safeNext(formData.get("next")) || "/";
  const code = launchCountryCode(String(formData.get("country") ?? ""));
  if (!code || !countryByCode(code)) redirect(notAvailableHref(next));
  const jar = await cookies();
  jar.set(CHOSEN_COUNTRY_COOKIE, code, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365, secure: process.env.NODE_ENV === "production" });
  redirect(next);
}
