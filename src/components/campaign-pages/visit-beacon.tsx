"use client";

import { useEffect } from "react";

/** Counts one visit after the page loads; crawlers and link previews never run it. */
export function CampaignVisitBeacon({ code, placement }: { code: string; placement: string }) {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const body = JSON.stringify({ code, s: placement, utm_source: params.get("utm_source") ?? "", referrer: document.referrer });
    fetch("/api/campaign-visit", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => undefined);
  }, [code, placement]);
  return null;
}
