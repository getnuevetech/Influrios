"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

type Answer = { show: boolean; text: string; link: string };

const DISMISS_KEY = "influrios.countryBanner.closed";

/** "Influrios isn't in {country} yet" across the top of public pages, for visitors from a Not available country. */
export function CountryBanner() {
  const path = usePathname() ?? "/";
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    try {
      if (sessionStorage.getItem(DISMISS_KEY)) return;
    } catch {
      // Storage off: show it every time.
    }
    let live = true;
    fetch("/api/visitor-country", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: Answer | null) => {
        if (live && data?.show) setAnswer(data);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!answer || path.startsWith("/not-available")) return null;
  const close = () => {
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignore
    }
    setAnswer(null);
  };
  return (
    <div role="region" aria-label="Country availability" className="bg-[#FFF4D6] text-[#5B4300]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 text-sm">
        <span>{answer.text}</span>
        <span className="flex items-center gap-3">
          <Link href={`/not-available?next=${encodeURIComponent(path)}`} className="font-semibold underline">
            {answer.link}
          </Link>
          <button type="button" onClick={close} aria-label="Close" className="rounded px-2 py-1 text-base leading-none hover:bg-black/5">
            ×
          </button>
        </span>
      </div>
    </div>
  );
}
