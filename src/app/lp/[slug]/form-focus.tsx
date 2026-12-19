"use client";

import { useEffect } from "react";

/** Opens the page at its sign-up form when the visitor came for it (?step=form or a form error). */
export function FormFocus() {
  useEffect(() => {
    const form = document.getElementById("form");
    if (!form) return;
    form.scrollIntoView({ block: "start" });
    form.querySelector<HTMLElement>("input:not([type=hidden]), select")?.focus({ preventScroll: true });
  }, []);
  return null;
}
