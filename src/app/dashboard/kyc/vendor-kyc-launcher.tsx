"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { actionStartVendorKyc } from "@/app/dashboard/kyc/actions";

type SmileIdentityConfig = Record<string, unknown>;
declare global {
  interface Window {
    SmileIdentity?: (config: SmileIdentityConfig) => void;
  }
}

const loaded = new Map<string, Promise<void>>();

function loadScript(src: string) {
  const existing = loaded.get(src);
  if (existing) return existing;
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loaded.delete(src);
      reject(new Error("The ID check screen could not load."));
    };
    document.head.appendChild(script);
  });
  loaded.set(src, promise);
  return promise;
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

/** Opens the fallback vendor's own capture screen (Smile ID: ID photo and live selfie). */
export function VendorKycLauncher({ vendorName, label }: { vendorName: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await actionStartVendorKyc();
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      const browser = result.browser;
      await loadScript(text(browser.scriptUrl));
      if (typeof window.SmileIdentity !== "function") throw new Error("The ID check screen could not load.");
      const origin = window.location.origin;
      window.SmileIdentity({
        token: text(browser.token),
        product: text(browser.product),
        callback_url: text(browser.callbackUrl),
        environment: text(browser.environment),
        partner_details: {
          partner_id: text(browser.partnerId),
          name: text(browser.partnerName),
          logo_url: `${origin}/favicon.ico`,
          policy_url: `${origin}/legal/privacy`,
          theme_color: "#3B2E8F",
        },
        onSuccess: () => {
          setMessage(`Thanks. ${vendorName} is checking your ID. This page updates when the result is in.`);
          router.refresh();
        },
        onClose: () => router.refresh(),
        onError: () => setMessage(`${vendorName} could not finish the check. Try again.`),
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not start the ID check.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <button type="button" onClick={start} disabled={busy} className="btn-primary !px-4 !py-2 text-sm disabled:opacity-60">
        {busy ? "Opening…" : label}
      </button>
      {message ? <p className="mt-2 text-sm text-indigo">{message}</p> : null}
    </div>
  );
}
