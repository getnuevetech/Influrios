/** @jsxRuntime automatic */
/** @jsxImportSource react */
import type { CampaignContent } from "@/lib/campaign-pages/content";
import { ctaLabelFor } from "@/lib/campaign-pages/content";

/**
 * The campaign itself: image, offer, dates and the one tracked button. The public /p/ page and the editor preview
 * both render it inside CampaignPublicLayout, so what the owner sees is what visitors get. Text is rendered as text only.
 */
export function CampaignPageView({
  content,
  imageUrl,
  device = "mobile",
  ctaHref,
  disabledNote,
}: {
  content: CampaignContent;
  /** Kept for callers; the owner's name shows in CampaignPublicLayout's header, not in the view. */
  ownerName?: string;
  imageUrl: string;
  device?: "mobile" | "desktop";
  /** Set on the live public page. In previews the button does nothing. */
  ctaHref?: string;
  /** Shown instead of the button when the page is paused or ended. */
  disabledNote?: string;
}) {
  const desktop = device === "desktop";
  const label = ctaLabelFor(content);
  const headline = content.headline || "Your headline";
  const summary = content.summary || "A short description of what you're promoting.";
  const dateLine = formatRange(content.startDate, content.endDate);
  // Only an event shows a line above the headline: its dates. The owner's name is never repeated there.
  const eyebrow = content.template === "event" ? dateLine || "Event" : "";

  const image = imageUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={imageUrl}
      alt={content.altText}
      className={`w-full object-cover ${desktop ? "h-full min-h-[18rem] rounded-2xl" : "aspect-[4/3]"}`}
      style={{ objectPosition: `${content.focusX}% ${content.focusY}%` }}
    />
  ) : (
    <div
      className={`flex w-full items-center justify-center bg-[#EEF0F8] text-sm font-semibold text-[#8A93A8] ${
        desktop ? "h-full min-h-[18rem] rounded-2xl" : "aspect-[4/3]"
      }`}
    >
      Your image
    </div>
  );

  const button = disabledNote ? (
    <p className="rounded-xl bg-[#F1F3F9] px-4 py-3 text-center text-sm font-semibold text-[#4E5872]">{disabledNote}</p>
  ) : ctaHref ? (
    <a
      href={ctaHref}
      rel="nofollow noopener"
      className="block rounded-xl bg-violet px-5 py-3 text-center text-base font-bold text-white hover:opacity-95"
    >
      {label}
    </a>
  ) : (
    <span className="block rounded-xl bg-violet px-5 py-3 text-center text-base font-bold text-white">{label}</span>
  );

  const body = (
    <div className={desktop ? "flex flex-col justify-center gap-4" : "space-y-3 px-5 pb-6 pt-4"}>
      {eyebrow ? <p className="text-xs font-bold uppercase tracking-wide text-violet">{eyebrow}</p> : null}
      <h1 className={`font-extrabold leading-tight text-indigo ${desktop ? "text-4xl" : "text-2xl"}`}>{headline}</h1>
      <p className="whitespace-pre-line text-[15px] leading-relaxed text-[#4E5872]">{summary}</p>
      {content.details ? <p className="whitespace-pre-line text-sm leading-relaxed text-[#4E5872]">{content.details}</p> : null}
      {content.template !== "event" && dateLine ? <p className="text-sm font-semibold text-[#4E5872]">{dateLine}</p> : null}
      {button}
      {content.disclosure ? <p className="text-xs text-[#8A93A8]">{content.disclosure}</p> : null}
    </div>
  );

  // The owner's name sits in CampaignPublicLayout's header, so the view is only the campaign itself.
  if (desktop) {
    return (
      <article className="mx-auto grid max-w-4xl gap-8 bg-white p-8 md:grid-cols-2">
        {image}
        {body}
      </article>
    );
  }
  return (
    <article className="bg-white">
      {image}
      {body}
    </article>
  );
}

function formatRange(start: string, end: string): string {
  const fmt = (value: string) => {
    const date = new Date(`${value}T12:00:00Z`);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  };
  const a = start ? fmt(start) : "";
  const b = end ? fmt(end) : "";
  if (a && b) return a === b ? a : `${a} – ${b}`;
  return a || b;
}
