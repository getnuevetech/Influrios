import { renderWording } from "@/lib/wording/render";
import { WORDING_SPECS, type Wording } from "@/lib/wording/catalog";

/** Admin wording under a price: what it includes, and an estimate in the buyer's currency. A single "-" hides a line. */
export function PriceNotes({ wording, totalCents, estimate }: { wording: Wording; totalCents: number; estimate: string | null }) {
  if (totalCents <= 0) return null;
  const line = (key: string, values: Record<string, string>) => {
    const template = (wording[key] ?? WORDING_SPECS[key]?.default ?? "").trim();
    return !template || template === "-" ? "" : renderWording(template, values);
  };
  const includes = line("pricing.includes", {});
  const local = estimate ? line("pricing.localEstimate", { amount: estimate }) : "";
  if (!includes && !local) return null;
  return (
    <p className="mt-0.5 text-xs text-[#667085]">
      {includes}
      {includes && local ? " " : ""}
      {local}
    </p>
  );
}
