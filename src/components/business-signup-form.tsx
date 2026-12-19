"use client";

import Link from "next/link";
import { CountrySelect } from "@/components/country-select";
import { useState } from "react";
import { actionRegisterBusiness } from "@/app/business/signup-actions";
import { IconArrowRight } from "@/components/icons";

export function BusinessSignupForm({
  title,
  subtitle,
  checkboxLabel,
  submitLabel,
  error,
  legalTitles,
  plan,
  countryOptions,
}: {
  title: string;
  subtitle: string;
  checkboxLabel: string;
  submitLabel: string;
  error?: string;
  plan?: string;
  legalTitles?: {
    terms?: string | null;
    electronicConsent?: string | null;
    businessTerms?: string | null;
    privacy?: string | null;
  };
  /** Live countries only (Country routes + Legal). */
  countryOptions?: { code: string; name: string }[];
}) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const mismatch = confirmPassword.length > 0 && password !== confirmPassword;

  return (
    <form
      action={actionRegisterBusiness}
      className="rounded-2xl border border-[#E4E9F5] bg-white p-6 shadow-sm"
    >
      <h2 className="font-display text-2xl font-bold text-indigo">{title}</h2>
      <p className="mt-1 text-sm text-muted">{subtitle}</p>
      {error ? (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {error}
        </p>
      ) : null}
      {plan?.trim() ? <input type="hidden" name="plan" value={plan.trim().slice(0, 32)} /> : null}
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-bold text-indigo sm:col-span-2">
          Business Name
          <input
            name="businessName"
            required
            placeholder="Your brand or company"
            className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="block text-xs font-bold text-indigo sm:col-span-2">
          Business Email
          <input
            name="email"
            type="email"
            required
            placeholder="Used to sign in to this business account"
            className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="block text-xs font-bold text-indigo">
          Password
          <input
            name="password"
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="block text-xs font-bold text-indigo">
          Confirm password
          <input
            name="confirmPassword"
            type="password"
            required
            minLength={8}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm font-normal"
          />
          {mismatch ? <span className="mt-1 block text-[11px] font-semibold text-rose-600">Passwords do not match.</span> : null}
        </label>
        <label className="block text-xs font-bold text-indigo sm:col-span-2">
          Country
          <CountrySelect name="country" required placeholder="Choose your country" options={countryOptions} className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm font-normal" />
          <span className="mt-1 block text-[11px] font-normal text-muted">Used for tax and payments. You add your address and contact person after signing up.</span>
        </label>
      </div>

      {checkboxLabel.trim() ? (
        <label className="mt-4 flex items-start gap-2 text-sm text-muted">
          <input type="checkbox" name="marketingOptIn" className="mt-1 accent-[#633CFF]" />
          {checkboxLabel}
        </label>
      ) : null}

      <label className="mt-4 flex items-start gap-2 text-sm text-indigo">
        <input type="checkbox" name="consent" required className="mt-1 accent-[#633CFF]" />
        <span>
          By creating a business account, I agree to the{" "}
          <Link href="/legal/terms-of-service" className="font-semibold text-violet underline" target="_blank">
            {legalTitles?.terms ?? "Terms of Service"}
          </Link>
          , the{" "}
          <Link href="/legal/business-terms" className="font-semibold text-violet underline" target="_blank">
            {legalTitles?.businessTerms ?? "Business / Brand Terms"}
          </Link>
          , and the{" "}
          <Link href="/legal/electronic-consent" className="font-semibold text-violet underline" target="_blank">
            {legalTitles?.electronicConsent ?? "User Registration & Electronic Consent Agreement"}
          </Link>
          , and I acknowledge the{" "}
          <Link href="/legal/privacy-policy" className="font-semibold text-violet underline" target="_blank">
            {legalTitles?.privacy ?? "Privacy Policy"}
          </Link>
          .
        </span>
      </label>

      <button type="submit" className="btn-primary mt-5 flex w-full justify-center" disabled={mismatch}>
        {submitLabel} <IconArrowRight size={14} />
      </button>
      <p className="mt-3 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href="/login?next=%2Fcollaboration%2Fbusiness&gate=business" className="font-semibold text-violet">
          Log in
        </Link>
      </p>
    </form>
  );
}
