"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { actionSaveGatewayFeeRate } from "@/app/admin/payment-settings/pricing-actions";
import type { FeeRate } from "@/lib/pricing/quote";

/**
 * This gateway's transaction fee, edited inside the gateway's own settings. Stored once per gateway;
 * every country price on this gateway adds it on the total including tax.
 */
export function GatewayFeeEditor({
  gateway,
  name,
  rate,
  countries,
  canEdit,
}: {
  gateway: string;
  name: string;
  rate: FeeRate | null;
  countries: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [percent, setPercent] = useState(rate ? String(rate.percentBps / 100) : "");
  const [fixed, setFixed] = useState(rate ? (rate.fixedCents / 100).toFixed(2) : "");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function save() {
    setPending(true);
    setMessage("");
    try {
      const data = new FormData();
      data.set("gateway", gateway);
      data.set("percent", percent);
      data.set("fixed", fixed);
      const result = await actionSaveGatewayFeeRate(data);
      setMessage(result.ok ? result.message : result.error);
      if (result.ok) router.refresh();
    } catch {
      setMessage("The fee rate could not be saved.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-3 border-t border-[#E4EBFF] pt-3">
      <h3 className="text-sm font-semibold text-indigo">Transaction fee</h3>
      <p className="mt-1 text-xs text-muted">
        Added to every country price on {name}, on the total including tax. {countries} {countries === 1 ? "country uses" : "countries use"} this
        gateway{rate ? "." : ". No fee is saved, so no fee is added."} If a payment fails over to another gateway, Influrios absorbs any difference.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1 text-xs text-muted">
          <input value={percent} disabled={!canEdit} onChange={(e) => setPercent(e.target.value)} inputMode="decimal" aria-label={`${name} percent fee`} placeholder="2.9" className="w-16 rounded-lg border border-[#E6ECF7] px-2 py-1 text-right text-sm text-indigo" />%
        </label>
        <label className="flex items-center gap-1 text-xs text-muted">
          + $<input value={fixed} disabled={!canEdit} onChange={(e) => setFixed(e.target.value)} inputMode="decimal" aria-label={`${name} fixed fee`} placeholder="0.30" className="w-16 rounded-lg border border-[#E6ECF7] px-2 py-1 text-right text-sm text-indigo" />
        </label>
        {canEdit ? (
          <button type="button" disabled={pending} onClick={() => void save()} className="rounded-full bg-violet px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
            {pending ? "Saving…" : "Save fee"}
          </button>
        ) : null}
        {message ? <span className="w-full text-xs font-semibold text-muted">{message}</span> : null}
      </div>
    </div>
  );
}
