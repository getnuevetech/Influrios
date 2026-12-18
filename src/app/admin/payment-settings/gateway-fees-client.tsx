"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { actionSaveGatewayFeeRate } from "@/app/admin/payment-settings/pricing-actions";
import type { FeeRate } from "@/lib/pricing/quote";

type Gateway = { code: string; name: string; countries: number; rate: FeeRate | null };

export function GatewayFeesClient({ gateways, defaultGateway, canEdit }: { gateways: Gateway[]; defaultGateway: string; canEdit: boolean }) {
  return (
    <section className="mx-auto max-w-5xl rounded-2xl border border-[#E6ECF7] bg-white p-4">
      <h2 className="font-display text-xl font-bold text-indigo">Gateway transaction fees</h2>
      <p className="mt-1 text-sm text-muted">
        Enter each gateway&apos;s fee once. Every country price adds the fee of that country&apos;s gateway (or the default gateway) on the total
        including tax. If a payment fails over to another gateway, Influrios absorbs any difference.
      </p>
      <div className="mt-3 divide-y divide-[#EEF2F7]">
        {gateways.length === 0 ? <p className="py-2 text-sm text-muted">No payment gateways yet.</p> : null}
        {gateways.map((g) => <FeeRow key={g.code} gateway={g} isDefault={g.code === defaultGateway} canEdit={canEdit} />)}
      </div>
    </section>
  );
}

function FeeRow({ gateway, isDefault, canEdit }: { gateway: Gateway; isDefault: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [percent, setPercent] = useState(gateway.rate ? String(gateway.rate.percentBps / 100) : "");
  const [fixed, setFixed] = useState(gateway.rate ? (gateway.rate.fixedCents / 100).toFixed(2) : "");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function save() {
    setPending(true);
    setMessage("");
    try {
      const data = new FormData();
      data.set("gateway", gateway.code);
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
    <div className="flex flex-wrap items-center gap-3 py-2 text-sm">
      <span className="min-w-[10rem] flex-1 font-semibold text-indigo">
        {gateway.name}
        <span className="block text-xs font-normal text-muted">
          {isDefault ? "Default gateway · " : ""}{gateway.countries} {gateway.countries === 1 ? "country" : "countries"} set to it
          {gateway.rate ? "" : " · no fee saved, so no fee is added"}
        </span>
      </span>
      <label className="flex items-center gap-1 text-xs text-muted">
        <input value={percent} disabled={!canEdit} onChange={(e) => setPercent(e.target.value)} inputMode="decimal" aria-label={`${gateway.name} percent fee`} placeholder="2.9" className="w-16 rounded-lg border border-[#E6ECF7] px-2 py-1 text-right text-sm text-indigo" />%
      </label>
      <label className="flex items-center gap-1 text-xs text-muted">
        + $<input value={fixed} disabled={!canEdit} onChange={(e) => setFixed(e.target.value)} inputMode="decimal" aria-label={`${gateway.name} fixed fee`} placeholder="0.30" className="w-16 rounded-lg border border-[#E6ECF7] px-2 py-1 text-right text-sm text-indigo" />
      </label>
      {canEdit ? <button type="button" disabled={pending} onClick={() => void save()} className="rounded-full bg-violet px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">{pending ? "Saving…" : "Save"}</button> : null}
      {message ? <span className="w-full text-xs font-semibold text-muted">{message}</span> : null}
    </div>
  );
}
