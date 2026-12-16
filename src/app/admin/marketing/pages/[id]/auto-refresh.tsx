"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reloads the editor every few seconds while the AI is still making photos, so they appear when ready. */
export function AutoRefresh({ every = 6000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), every);
    return () => window.clearInterval(timer);
  }, [router, every]);
  return null;
}
