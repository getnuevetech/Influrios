"use client";

import { useState } from "react";

import { IconCopy } from "@/components/icons";

export function CopyLinkButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? "Link copied" : label}
      title={copied ? "Copied" : label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          setCopied(false);
        }
      }}
      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#4E5872] hover:bg-[#F1F3F9]"
    >
      {copied ? <span className="text-[10px] font-bold text-emerald-700">✓</span> : <IconCopy size={15} />}
    </button>
  );
}
