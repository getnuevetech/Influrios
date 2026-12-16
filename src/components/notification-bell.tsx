"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { IconBell } from "@/components/icons";
import { NOTICES_CHANGED_EVENT } from "@/lib/notice-events";

/**
 * Header bell. The member layout renders once and stays mounted across in-app navigation,
 * so the count it was rendered with goes stale as soon as a notice is opened. The bell
 * refetches after every navigation, when a page says notices changed, and when the tab regains focus.
 */
export function NotificationBell({ href, initialCount }: { href: string; initialCount: number }) {
  const [count, setCount] = useState(initialCount);
  const pathname = usePathname();
  const firstRender = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/account/notices/unread", { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) return;
      const data = (await response.json()) as { count?: unknown };
      if (typeof data.count === "number" && Number.isFinite(data.count)) setCount(Math.max(0, data.count));
    } catch {
      // Keep the last known count when offline.
    }
  }, []);

  useEffect(() => {
    setCount(initialCount);
  }, [initialCount]);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    void refresh();
  }, [pathname, refresh]);

  useEffect(() => {
    const onChanged = (event: Event) => {
      const next = (event as CustomEvent<{ count?: number }>).detail?.count;
      if (typeof next === "number") setCount(Math.max(0, next));
      else void refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener(NOTICES_CHANGED_EVENT, onChanged);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(NOTICES_CHANGED_EVENT, onChanged);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  return (
    <Link
      href={href}
      aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"}
      className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E6ECF7] text-[#4E5872]"
    >
      <IconBell size={18} />
      {count > 0 ? (
        <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#6D4AFF] px-1 text-[10px] font-bold text-white">
          {count > 9 ? "9+" : count}
        </span>
      ) : null}
    </Link>
  );
}

/** Rendered by a page right after it marked notices read: tells the header bell the new unread count. */
export function NoticesChanged({ count }: { count: number }) {
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(NOTICES_CHANGED_EVENT, { detail: { count } }));
  }, [count]);
  return null;
}
