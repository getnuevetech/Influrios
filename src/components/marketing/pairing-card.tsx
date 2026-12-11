import type { ReactNode } from "react";
import { compactCount, type Badge, type DeliverableTile, type TimelineSegment, type VisualIcon } from "@/lib/marketing/pairing-visual";

/**
 * The image-led pairing card (approved mockups, 2026-12-11): both faces first with a "×" between them,
 * deliverables as icon tiles with counts, a strip of weeks, budget and reach as bars, reasons as badges,
 * one line of text, and the full written plan behind "See full plan".
 */

const PATHS: Record<VisualIcon, ReactNode> = {
  reel: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="3" />
      <path d="M10 9.5v5l4-2.5z" />
    </>
  ),
  story: (
    <>
      <circle cx="12" cy="12" r="8" strokeDasharray="3 2.2" />
      <circle cx="12" cy="12" r="4" />
    </>
  ),
  post: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <circle cx="9" cy="9.5" r="1.8" />
      <path d="M5 17l5-5 4 4 2-2 3 3" />
    </>
  ),
  live: (
    <>
      <circle cx="12" cy="12" r="2.5" />
      <path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.6 4.6a10.5 10.5 0 0 0 0 14.8M19.4 4.6a10.5 10.5 0 0 1 0 14.8" />
    </>
  ),
  event: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  code: (
    <>
      <path d="M4 9V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3a3 3 0 0 0 0 6v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3a3 3 0 0 0 0-6z" />
      <path d="M10 9l4 6" />
    </>
  ),
  video: (
    <>
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="M16 10l5-3v10l-5-3" />
    </>
  ),
  rights: (
    <>
      <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-6-5.5-6-11a6 6 0 1 1 12 0c0 5.5-6 11-6 11z" />
      <circle cx="12" cy="10" r="2.2" />
    </>
  ),
  spark: <path d="M12 3l2 6.5L20.5 12 14 14l-2 7-2-7-6.5-2L10 9.5z" />,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  people: (
    <>
      <circle cx="9" cy="8" r="3" />
      <circle cx="17" cy="9" r="2.4" />
      <path d="M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M15 14.2c3 0 6 1.6 6 4.8" />
    </>
  ),
  cash: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.6 2.6 2.6 14.4 0 17M12 3.5c-2.6 2.6-2.6 14.4 0 17" />
    </>
  ),
  store: <path d="M4 10v10h16V10M3 10l2-6h14l2 6M3 10c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  rocket: (
    <>
      <path d="M12 3c3.5 2 5 5.5 5 9l-2.5 3h-5L7 12c0-3.5 1.5-7 5-9z" />
      <circle cx="12" cy="9.5" r="1.6" />
      <path d="M9.5 15l-2 4 3-1.5M14.5 15l2 4-3-1.5" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
};

export function VisualIconSvg({ name, size = 22, className }: { name: VisualIcon; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      {PATHS[name]}
    </svg>
  );
}

export type PairingFace = { name: string; field: string; image?: string; initials?: string; brand?: boolean; icon?: VisualIcon };

function Face({ face, size = 92 }: { face: PairingFace; size?: number }) {
  const shape = face.brand ? "rounded-3xl" : "rounded-full";
  const style = { width: size, height: size };
  return (
    <figure className="flex w-[42%] min-w-0 flex-col items-center text-center">
      {face.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={face.image} alt="" width={size} height={size} style={style} className={`${shape} border-4 border-white bg-white object-cover shadow-xl shadow-black/40`} />
      ) : (
        <span
          style={style}
          className={`${shape} flex items-center justify-center border-4 border-white font-display text-3xl font-bold shadow-xl shadow-black/40 ${face.brand ? "bg-gradient-to-br from-[#7C3AED] to-[#2B1C9B] text-white" : "bg-gradient-to-br from-[#D7F53A] to-[#A3E635] text-[#1E0B2B]"}`}
          aria-hidden
        >
          {face.initials}
        </span>
      )}
      <figcaption className="mt-2 w-full">
        <span className="block truncate text-[15px] font-bold text-white drop-shadow">{face.name}</span>
        <span className="mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold text-white backdrop-blur">
          <VisualIconSvg name={face.icon ?? (face.brand ? "store" : "spark")} size={13} />
          {face.field}
        </span>
      </figcaption>
    </figure>
  );
}

export type PairingCardProps = {
  image: string;
  kind: string;
  /** Board 05's coral country label. */
  tag?: string;
  you: PairingFace;
  partner: PairingFace;
  title: string;
  line: string;
  deliverables: DeliverableTile[];
  timeline: { text: string; segments: TimelineSegment[] };
  /** null: no fee, the pairing grows both audiences. */
  money: { label: string; low: number; high: number; max?: number } | null;
  reach: { name: string; value: number }[];
  badges: Badge[];
  /** The full written plan, shown behind "See full plan". */
  details: ReactNode;
  action?: ReactNode;
  tone?: "dark" | "light";
  /** The "×" colour: lime on violet, coral on board 05. */
  cross?: string;
};

const SEGMENT_COLORS = ["bg-[#A78BFA]", "bg-[#D7F53A]", "bg-[#FF8FB1]", "bg-[#67E8F9]"];
const REACH_COLORS = ["#D7F53A", "#A78BFA", "#FF8FB1"];

function money(value: number) {
  return `$${Math.max(0, Math.round(value)).toLocaleString("en-US")}`;
}

export function PairingCard({ image, kind, tag, you, partner, title, line, deliverables, timeline, money: budget, reach, badges, details, action, tone = "dark", cross = "#D7F53A" }: PairingCardProps) {
  const dark = tone === "dark";
  const weeks = timeline.segments.reduce((sum, segment) => sum + segment.weeks, 0);
  const shownReach = reach.filter((row) => row.value > 0);
  const total = shownReach.reduce((sum, row) => sum + row.value, 0);
  const max = budget ? (budget.max ?? Math.max(budget.high * 1.25, 1)) : 1;
  const sub = dark ? "text-white/70" : "text-[#5B6283]";
  const reachColors = dark ? REACH_COLORS : ["#4B2BD6", "#A78BFA", "#FF8FB1"];
  return (
    <li className={`flex flex-col overflow-hidden rounded-[28px] ${dark ? "border border-white/15 bg-white/[0.07] text-white shadow-xl shadow-black/30" : "border border-[#E7EAF3] bg-white text-[#1B1464] shadow-[0_8px_24px_rgba(27,20,100,0.08)]"}`}>
      <div className="relative h-64 shrink-0 overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-b from-[#140726]/25 to-[#140726]/90" />
        <span className="absolute left-4 top-4 rounded-full bg-[#140726]/70 px-3 py-1 text-xs font-semibold text-white backdrop-blur">{kind}</span>
        {tag ? (
          <span className="absolute right-4 top-4 -rotate-3 px-3 py-0.5 font-display text-lg font-extrabold text-[#24093A] shadow-lg" style={{ background: "#FF6B6B" }}>
            {tag}
          </span>
        ) : null}
        <div className="absolute inset-x-0 bottom-4 flex items-start justify-center gap-2 px-3">
          <Face face={you} />
          <span className="mt-6 flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-display text-2xl font-bold text-[#1E0B2B]" style={{ background: cross, boxShadow: `0 0 0 6px ${cross}40` }} aria-label="with">
            ×
          </span>
          <Face face={partner} />
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-4 p-5">
        <div>
          <h3 className="font-display text-[22px] font-bold leading-tight">{title}</h3>
          <p className={`mt-1 ${dark ? "text-white/85" : "text-[#3F4668]"}`}>{line}</p>
        </div>

        {deliverables.length ? (
          <ul className="grid grid-cols-3 gap-2.5" aria-label="Deliverables">
            {deliverables.map((tile) => (
              <li key={tile.label + tile.count} className={`flex flex-col items-center rounded-2xl px-1.5 py-3 text-center ${dark ? "bg-white/[0.08] text-[#D7F53A]" : "bg-[#F1EDFF] text-[#4B2BD6]"}`}>
                <VisualIconSvg name={tile.icon} size={26} />
                <span className={`font-display text-2xl font-bold leading-tight ${dark ? "text-white" : "text-[#1B1464]"}`}>{tile.count}</span>
                <span className={`text-xs font-semibold leading-snug ${dark ? "text-white/85" : "text-[#3F4668]"}`}>{tile.label}</span>
              </li>
            ))}
          </ul>
        ) : null}

        <div>
          <p className={`mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider ${sub}`}>
            <VisualIconSvg name="clock" size={15} />
            Timeline · {timeline.text}
          </p>
          <div className="flex h-8 gap-[3px] overflow-hidden rounded-xl">
            {timeline.segments.map((segment, index) => (
              <span key={segment.label} className={`flex items-center justify-center truncate px-1 text-xs font-bold text-[#1E0B2B] ${SEGMENT_COLORS[index % SEGMENT_COLORS.length]}`} style={{ flex: segment.weeks }}>
                {segment.label}
              </span>
            ))}
          </div>
          <div className={`mt-1 flex justify-between px-1 text-[11px] ${dark ? "text-white/55" : "text-[#8A8FA8]"}`} aria-hidden>
            {Array.from({ length: weeks }, (_, index) => (
              <span key={index}>W{index + 1}</span>
            ))}
          </div>
        </div>

        <div className={`grid gap-4 ${shownReach.length ? "grid-cols-2" : "grid-cols-1"}`}>
          <div className="min-w-0">
            <p className={`mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider ${sub}`}>
              <VisualIconSvg name="cash" size={15} />
              {budget ? budget.label : "Money"}
            </p>
            {budget ? (
              <>
                <div className={`relative h-2.5 rounded-full ${dark ? "bg-white/15" : "bg-[#ECEAF5]"}`}>
                  <span
                    className={`absolute inset-y-0 rounded-full ${dark ? "bg-gradient-to-r from-[#D7F53A] to-[#A3E635]" : "bg-gradient-to-r from-[#7C3AED] to-[#4B2BD6]"}`}
                    style={{ left: `${(budget.low / max) * 100}%`, right: `${100 - Math.min(100, (budget.high / max) * 100)}%` }}
                  />
                </div>
                <p className="mt-1.5 flex justify-between text-sm font-bold">
                  <span>{money(budget.low)}</span>
                  <span>{money(budget.high)}</span>
                </p>
              </>
            ) : (
              <p className={`flex items-center gap-2 rounded-xl px-2.5 py-1.5 ${dark ? "bg-[#A78BFA]/25" : "bg-[#F1EDFF]"}`}>
                <VisualIconSvg name="people" size={18} className="shrink-0" />
                <span className="min-w-0 leading-tight">
                  <span className="block text-sm font-bold">No fee</span>
                  <span className={`block text-xs ${dark ? "text-white/75" : "text-[#5B6283]"}`}>Audience swap</span>
                </span>
              </p>
            )}
          </div>
          {shownReach.length ? (
            <div className="min-w-0">
              <p className={`mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider ${sub}`}>
                <VisualIconSvg name="people" size={15} />
                Reach
                <span className={`ml-auto text-sm normal-case tracking-normal ${dark ? "text-white" : "text-[#1B1464]"}`}>{compactCount(total)}</span>
              </p>
              <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
                {shownReach.map((row, index) => (
                  <span key={row.name} style={{ flex: row.value, background: reachColors[index % reachColors.length] }} />
                ))}
              </div>
              <p className={`mt-1.5 truncate text-xs ${dark ? "text-white/80" : "text-[#3F4668]"}`}>
                {shownReach.map((row, index) => (
                  <span key={row.name} className="mr-2 inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full" style={{ background: reachColors[index % reachColors.length] }} />
                    {row.name} {compactCount(row.value)}
                  </span>
                ))}
              </p>
            </div>
          ) : null}
        </div>

        {badges.length ? (
          <ul className="flex flex-wrap gap-2" aria-label="Why it fits">
            {badges.map((badge) => (
              <li key={badge.text} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold ${dark ? "bg-[#D7F53A]/[0.12] text-[#E9FBA0]" : "bg-[#EAFBF1] text-[#13734A]"}`}>
                <VisualIconSvg name={badge.icon} size={15} />
                {badge.text}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-auto space-y-3 pt-1">
          {action}
          <details className="group">
            <summary className={`flex cursor-pointer list-none items-center justify-center gap-1 text-sm font-semibold [&::-webkit-details-marker]:hidden ${dark ? "text-white/80 hover:text-white" : "text-[#4B2BD6]"}`}>
              <span className="group-open:hidden">See full plan</span>
              <span className="hidden group-open:inline">Hide full plan</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden className="transition group-open:rotate-180">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </summary>
            <div className={`mt-3 space-y-2 rounded-2xl p-4 text-sm ${dark ? "bg-black/20 text-white/85" : "bg-[#F6F4FD] text-[#3F4668]"}`}>{details}</div>
          </details>
        </div>
      </div>
    </li>
  );
}

/** The plan written out, for "See full plan". */
export function PlanDetails({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="space-y-2">
      {rows.map(([term, text]) => (
        <div key={term}>
          <dt className="font-semibold">{term}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}
