"use client";

import { useEffect } from "react";

/**
 * Signs this page out when its session ends elsewhere (a sign-in on another device, Sign out of all devices,
 * suspension). Rendered only while one device at a time is on. Network errors never sign anyone out.
 */
export function SessionWatch({ kind, everySeconds, signInPath }: { kind: "member" | "admin"; everySeconds: number; signInPath: string }) {
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState === "hidden") return;
      try {
        const res = await fetch(`/api/session/alive?kind=${kind}`, { cache: "no-store", credentials: "same-origin" });
        if (res.status === 401 && !stopped) {
          stopped = true;
          window.location.assign(signInPath);
        }
      } catch {
        // Offline or the server is restarting: try again on the next tick.
      }
    };
    const timer = window.setInterval(check, Math.max(1, everySeconds) * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [kind, everySeconds, signInPath]);
  return null;
}
