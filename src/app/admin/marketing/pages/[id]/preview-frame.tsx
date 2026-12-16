"use client";

import { useState } from "react";

/**
 * The page as visitors see it, in a frame beside the editor. Admins can open drafts, so the frame shows a
 * draft too. It reloads after each save.
 */
export function PreviewFrame({ src, version }: { src: string; version: string }) {
  const [mode, setMode] = useState<"desktop" | "mobile">("desktop");
  const [step, setStep] = useState<"" | "form">("");
  const url = `${src}?admin_preview=1${step ? "&step=form" : ""}`;
  const button = (active: boolean) => `rounded-full px-3 py-1 text-xs font-semibold ${active ? "bg-[#EDE9FE] text-[#5B21B6]" : "bg-[#F1F1F5] text-[#555]"}`;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button(mode === "desktop")} onClick={() => setMode("desktop")}>
          Desktop
        </button>
        <button type="button" className={button(mode === "mobile")} onClick={() => setMode("mobile")}>
          Mobile
        </button>
        <span className="mx-1 h-4 w-px bg-border" />
        <button type="button" className={button(step === "")} onClick={() => setStep("")}>
          Intro
        </button>
        <button type="button" className={button(step === "form")} onClick={() => setStep("form")}>
          Form
        </button>
        <a href={`${src}${step ? "?step=form" : ""}`} target="_blank" rel="noreferrer" className="ml-auto text-xs font-semibold text-violet underline">
          Open in a new tab
        </a>
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-white">
        {mode === "desktop" ? (
          <div className="relative h-[560px] w-full overflow-hidden">
            {/* A 1440px wide page, scaled to the column. */}
            <iframe key={`${url}:${version}`} src={url} title="Desktop preview" className="absolute left-0 top-0 h-[1400px] w-[1440px] origin-top-left scale-[0.4] border-0" />
          </div>
        ) : (
          <div className="flex justify-center bg-[#F4F1FB] py-4">
            <iframe key={`${url}:${version}:m`} src={url} title="Mobile preview" className="h-[640px] w-[360px] rounded-2xl border border-border bg-white" />
          </div>
        )}
      </div>
    </div>
  );
}
