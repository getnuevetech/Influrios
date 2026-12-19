"use client";

import { useState } from "react";
import Link from "next/link";
import { actionConfirmPlanCharge } from "@/app/admin/billing/actions";
import { SubscriptionsDialog } from "@/app/admin/subscriptions/dialog";
import { IconCalendar, IconCheck, IconCopy, IconSearch, IconX } from "@/components/icons";
import {
  CHECKOUT_STATUS_LABEL,
  filterCheckoutActivity,
  type CheckoutActivityRow,
  type CheckoutDisplayStatus,
} from "@/lib/admin-subscription-view";


type OverrideRow = {
  creatorSlug: string;
  plan: string;
  source: string;
  updatedAt: string;
};

export function BillingActivity({
  canConfirmCharges = false,
  gateways = [],
  portalOn,
  sessions,
  overrides,
}: {
  /** Confirming a plan payment turns the plan on: billing.confirm_charges. */
  canConfirmCharges?: boolean;
  gateways?: { name: string; mode: string }[];
  portalOn: boolean;
  sessions: CheckoutActivityRow[];
  overrides: OverrideRow[];
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | CheckoutDisplayStatus>("all");
  const [range, setRange] = useState<"all" | "7" | "30" | "90">("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [showOverrides, setShowOverrides] = useState(false);
  const [copied, setCopied] = useState(false);
  const rows = filterCheckoutActivity(sessions, { query, status, range, now: Date.now() });
  const open = sessions.find((session) => session.id === openId) ?? null;

  async function copyReference(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <div className="mt-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-indigo">Billing activity</h1>
          <div className="mt-3 flex flex-wrap gap-2">
            {gateways.map((gateway) => (
              <span key={gateway.name} className="inline-flex items-center gap-2 rounded-full border border-[#E4EBFF] bg-white px-3 py-1 text-sm font-semibold text-indigo">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-violet text-[11px] font-bold text-white">{gateway.name.charAt(0)}</span>
                {gateway.name}
                <span className="text-muted">·</span>
                {gateway.mode}
              </span>
            ))}
            <span className="inline-flex items-center gap-2 rounded-full border border-[#E4EBFF] bg-white px-3 py-1 text-sm font-semibold text-indigo">
              <span className={`h-2.5 w-2.5 rounded-full ${portalOn ? "bg-emerald-500" : "bg-slate-300"}`} />
              Stripe customer portal
              <span className="text-muted">·</span>
              {portalOn ? "On" : "Off"}
            </span>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Link href="/admin/payment-settings?section=providers#stripe-billing" className="text-sm font-semibold text-violet hover:underline">
            Stripe portal and prices →
          </Link>
          <button type="button" className="text-sm font-semibold text-violet hover:underline" onClick={() => setShowOverrides(true)}>
            Manage account overrides
          </button>
        </div>
      </div>

      <section className="card-surface mt-6 p-5">
        <h2 className="font-display text-lg font-bold text-indigo">Plan payments</h2>
        <p className="mt-1 text-sm text-muted">Plan payments on every gateway (Stripe, Airwallex and Kora): first payments, renewals and plan changes.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <div className="relative min-w-[16rem] flex-1">
            <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by account or reference..."
              className="w-full rounded-full border border-[#E4EBFF] py-2 pl-9 pr-3 text-sm text-indigo" aria-label="Search by account or reference"
            />
          </div>
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as "all" | CheckoutDisplayStatus)}
            aria-label="Status"
            className="rounded-full border border-[#E4EBFF] bg-white px-3 py-2 text-sm text-indigo"
          >
            <option value="all">Status: All</option>
            <option value="completed">Status: Completed</option>
            <option value="open">Status: Open</option>
            <option value="expired">Status: Expired</option>
          </select>
          <label className="relative">
            <span className="sr-only">Date range</span>
            <IconCalendar size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <select
              value={range}
              onChange={(event) => setRange(event.target.value as "all" | "7" | "30" | "90")}
              className="rounded-full border border-[#E4EBFF] bg-white py-2 pl-9 pr-3 text-sm text-indigo"
            >
              <option value="all">Date range: All time</option>
              <option value="7">Date range: Last 7 days</option>
              <option value="30">Date range: Last 30 days</option>
              <option value="90">Date range: Last 90 days</option>
            </select>
          </label>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead>
              <tr className="bg-[#F3EEFF] text-xs font-semibold text-indigo">
                <th className="rounded-l-xl px-4 py-3">Date</th>
                <th className="px-4 py-3">Account</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Gateway</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="rounded-r-xl px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-muted">
                    {sessions.length === 0 ? "No plan payments yet. A plan changes once its gateway confirms the payment." : "No payments match these filters."}
                  </td>
                </tr>
              ) : (
                rows.map((session) => (
                  <tr
                    key={session.id}
                    className={`cursor-pointer border-t border-[#F0F3FA] ${openId === session.id ? "bg-[#F7F4FF]" : "hover:bg-[#F7F4FF]"}`}
                    onClick={() => {
                      setCopied(false);
                      setOpenId(session.id);
                    }}
                  >
                    <td className="px-4 py-3 text-indigo">{session.dateLabel}</td>
                    <td className="px-4 py-3 font-semibold text-indigo">{session.account}</td>
                    <td className="px-4 py-3 text-indigo">
                      {session.plan}
                      {session.kindLabel ? <span className="mt-0.5 block text-xs text-muted">{session.kindLabel}</span> : null}
                    </td>
                    <td className="px-4 py-3 text-indigo">{session.gateway ?? "Stripe"}</td>
                    <td className="px-4 py-3 text-indigo">{session.amountLabel ?? "—"}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={session.displayStatus} />
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        className="font-semibold text-violet hover:underline"
                        onClick={() => {
                          setCopied(false);
                          setOpenId(session.id);
                        }}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {open ? (
        <SubscriptionsDialog
          title="Payment details"
          onClose={() => {
            setOpenId(null);
            setCopied(false);
          }}
        >
          <StatusBadge status={open.displayStatus} />
          <dl className="mt-4 divide-y divide-[#F0F3FA] text-sm">
            <Detail label="Account" value={open.account} />
            <Detail label="Plan" value={open.kindLabel ? `${open.plan} · ${open.kindLabel}` : open.plan} />
            <Detail label="Gateway" value={open.gateway ?? "Stripe"} />
            {open.amountLabel ? <Detail label="Amount with tax" value={open.amountLabel} /> : null}
            <div className="flex items-center justify-between gap-3 py-3">
              <dt className="text-muted">Environment</dt>
              <dd>
                <span className="rounded-full bg-[#EEE8FF] px-2.5 py-0.5 text-xs font-semibold text-violet">{open.environment}</span>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-3">
              <dt className="text-muted">Provider reference</dt>
              <dd className="flex min-w-0 items-center gap-2">
                <code className="truncate rounded-lg bg-[#F4F6FB] px-2 py-1 text-xs text-indigo">{open.reference}</code>
                <button type="button" aria-label="Copy provider reference" className="text-indigo hover:text-violet" onClick={() => copyReference(open.reference)}>
                  <IconCopy size={16} />
                </button>
              </dd>
            </div>
          </dl>
          {copied ? <p className="text-xs font-semibold text-emerald-700">Copied.</p> : null}
          {open.canConfirm && canConfirmCharges ? (
            <form action={actionConfirmPlanCharge} className="mt-4 rounded-xl border border-[#E4EBFF] p-3 text-sm">
              <p className="text-muted">Not confirmed yet. Ask {open.gateway} now whether it was paid; a paid one is captured and the plan applied.</p>
              <button type="submit" name="chargeId" value={open.id.replace(/^charge_/, "")} className="btn-secondary mt-2 !py-2 text-sm">
                Check with {open.gateway} now
              </button>
            </form>
          ) : null}
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              className="btn-primary !py-2 text-sm"
              onClick={() => {
                setOpenId(null);
                setCopied(false);
              }}
            >
              Close
            </button>
          </div>
        </SubscriptionsDialog>
      ) : null}

      {showOverrides ? (
        <SubscriptionsDialog title="Account overrides" onClose={() => setShowOverrides(false)}>
          {overrides.length === 0 ? (
            <p className="text-sm text-muted">None yet</p>
          ) : (
            <ul className="divide-y divide-[#F0F3FA] text-sm">
              {overrides.map((override) => (
                <li key={override.creatorSlug} className="flex justify-between gap-3 py-2.5">
                  <span className="font-semibold text-indigo">{override.creatorSlug}</span>
                  <span className="text-right text-muted">
                    {override.plan} · {override.source}
                    <span className="mt-0.5 block">{new Date(override.updatedAt).toLocaleString()}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex justify-end">
            <button type="button" className="btn-primary !py-2 text-sm" onClick={() => setShowOverrides(false)}>
              Close
            </button>
          </div>
        </SubscriptionsDialog>
      ) : null}
    </>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <dt className="text-muted">{label}</dt>
      <dd className="font-semibold text-indigo">{value}</dd>
    </div>
  );
}

function StatusBadge({ status }: { status: CheckoutDisplayStatus }) {
  if (status === "completed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
        <IconCheck size={12} />
        {CHECKOUT_STATUS_LABEL.completed}
      </span>
    );
  }
  if (status === "open") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
        <span className="h-2.5 w-2.5 rounded-full border-2 border-blue-500" />
        {CHECKOUT_STATUS_LABEL.open}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700">
      <IconX size={12} />
      {CHECKOUT_STATUS_LABEL.expired}
    </span>
  );
}
