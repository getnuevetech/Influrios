import type { ReactNode } from "react";

/**
 * A "Possible collaborations" card in the board-02 style: a field photo with the idea's title over it,
 * the two avatars of the pairing, then the plan (deliverables, facts, why it fits) and one action.
 * Dark cards sit on the violet and plum canvases (boards 02, 03, 05); light cards on board 04's white page.
 */
export type CollabPhotoCardProps = {
  image: string;
  /** Small pill on the photo, e.g. "Brand deal". */
  kind: string;
  /** Board 05's coral country label, drawn over the photo. */
  tag?: string;
  title: string;
  /** "You × Amberleaf Beauty". */
  pairing: string;
  /** "Fitness · Lagos, Nigeria". */
  meta: string;
  you: { initials: string; image?: string };
  partnerImage: string;
  idea?: string;
  chips?: string[];
  facts?: [string, string][];
  why?: string;
  action?: ReactNode;
  tone?: "dark" | "light";
  accent?: string;
};

export function Avatar({ initials, image, size = 44, ring }: { initials?: string; image?: string; size?: number; ring: string }) {
  const style = { width: size, height: size };
  if (image)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={image} alt="" width={size} height={size} style={style} className={`shrink-0 rounded-full bg-white object-cover ring-[3px] ${ring}`} />;
  return (
    <span style={style} className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#7C3AED] to-[#2A0B5C] ${size < 36 ? "text-[10px]" : "text-sm"} font-bold text-[#D7F53A] ring-[3px] ${ring}`} aria-hidden>
      {initials}
    </span>
  );
}

export function CollabPhotoCard({ image, kind, tag, title, pairing, meta, you, partnerImage, idea, chips = [], facts = [], why, action, tone = "dark", accent = "#D7F53A" }: CollabPhotoCardProps) {
  const dark = tone === "dark";
  return (
    <li className={`flex flex-col overflow-hidden rounded-3xl ${dark ? "border border-white/15 bg-white/[0.06] text-white shadow-xl shadow-black/30 backdrop-blur" : "border border-[#E7EAF3] bg-white text-[#1B1464] shadow-sm"}`}>
      <div className="relative h-56 shrink-0 overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover transition duration-500 hover:scale-105" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#140726]/95 via-[#140726]/40 to-transparent" />
        <span className="absolute left-4 top-4 rounded-full bg-[#140726]/70 px-3 py-1 text-xs font-semibold text-white backdrop-blur">{kind}</span>
        {tag ? (
          <span className="absolute right-4 top-4 -rotate-3 px-3 py-0.5 font-display text-lg font-extrabold text-[#24093A] shadow-lg" style={{ background: "#FF6B6B" }}>
            {tag}
          </span>
        ) : null}
        <div className="absolute inset-x-0 bottom-0 p-5 text-white">
          <h3 className="font-display text-2xl font-bold leading-tight drop-shadow">{title}</h3>
          <div className="mt-2 flex items-center gap-2">
            <span className="flex -space-x-2">
              <Avatar initials={you.initials} image={you.image} size={30} ring="ring-[#140726]" />
              <Avatar image={partnerImage} size={30} ring="ring-[#140726]" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold" style={{ color: accent }}>
                {pairing}
              </span>
              <span className="block truncate text-xs text-white/75">{meta}</span>
            </span>
          </div>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-4 p-5">
        {idea ? <p className={dark ? "text-white/90" : "text-[#3F4668]"}>{idea}</p> : null}
        {chips.length ? (
          <ul className="flex flex-wrap gap-2" aria-label="Deliverables">
            {chips.map((chip) => (
              <li key={chip} className={`rounded-full px-3 py-1 text-xs font-semibold ${dark ? "bg-white/10 text-white ring-1 ring-white/15" : "bg-[#EEE9FF] text-[#2B1C9B]"}`}>
                {chip}
              </li>
            ))}
          </ul>
        ) : null}
        {facts.length ? (
          <dl className={`grid gap-3 rounded-2xl p-4 text-sm sm:grid-cols-2 ${dark ? "bg-black/20" : "bg-[#F6F4FD]"}`}>
            {facts.map(([term, text]) => (
              <div key={term} className="min-w-0">
                <dt className={`text-xs font-semibold uppercase tracking-wider ${dark ? "text-white/60" : "text-[#5B6283]"}`}>{term}</dt>
                <dd className="mt-0.5 font-semibold">{text}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {why ? (
          <p className={`flex gap-2 text-sm ${dark ? "text-white/75" : "text-[#5B6283]"}`}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={dark ? accent : "#4B2BD6"} strokeWidth="2" aria-hidden className="mt-0.5 shrink-0">
              <path d="M12 3l2 6.5L20.5 12 14 14l-2 7-2-7-6.5-2L10 9.5z" />
            </svg>
            <span>
              <span className={`font-semibold ${dark ? "text-white" : "text-[#1B1464]"}`}>Why it fits: </span>
              {why}
            </span>
          </p>
        ) : null}
        {action ? <div className="mt-auto pt-1">{action}</div> : null}
      </div>
    </li>
  );
}
