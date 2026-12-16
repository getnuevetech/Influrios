"use client";

import { useEffect } from "react";

/**
 * Counts one visit to a marketing landing page and the channel that brought it (UTM tags or the referring
 * site). `landing` is an admin-made page's id. Renders nothing. The server keeps one visit per browser, page and day.
 */
export function TrafficBeacon({ page, landing = "" }: { page: "card" | "influencer" | "business" | "global"; landing?: string }) {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const body = JSON.stringify({
      page,
      landing,
      utm_source: params.get("utm_source") ?? "",
      utm_medium: params.get("utm_medium") ?? "",
      utm_campaign: params.get("utm_campaign") ?? "",
      referrer: document.referrer,
    });
    fetch("/api/marketing-visit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => undefined);
  }, [page, landing]);
  return null;
}
