import { actionBuyFeatured, actionUseFreeFeaturedDays } from "@/app/creator/featured-actions";
import type { FeaturedOffer } from "@/lib/featured-placement";
import { dateLabel, usdLabel } from "@/lib/featured-placement/rules";
import { renderWording } from "@/lib/wording/render";
import type { Wording } from "@/lib/wording/catalog";
import { PriceNotes } from "@/components/price-notes";

/** The Get featured card on the influencer dashboard. Every sentence with a number comes from admin wording. */
export function FeaturedCard({ offer, wording, notice, error }: { offer: FeaturedOffer; wording: Wording; notice?: string; error?: string }) {
  const label = offer.settings.label;
  const w = (key: string, values: Record<string, number | string>) => renderWording(wording[key] ?? "", values);
  const hasSomething = offer.current || offer.next || offer.freeLeft > 0 || offer.packages.length > 0;
  if (!hasSomething) return null;
  return (
    <section id="featured" className="rounded-[24px] border border-[#E7ECF5] bg-white p-4 shadow-sm sm:p-5">
      <h2 className="font-display text-lg font-bold text-[#1B1464]">Get featured</h2>
      <p className="mt-1 text-sm text-[#667085]">{w("featured.intro", { label, slots: offer.settings.maxSlots })}</p>
      {notice === "paid" ? (
        <p className="mt-3 rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">
          {offer.current || offer.next ? "Payment received. Your run is booked." : "Thanks. We're waiting for the payment to be confirmed; this can take a minute."}
        </p>
      ) : null}
      {notice === "started" ? <p className="mt-3 rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Your run is booked.</p> : null}
      {error ? <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p> : null}
      {offer.current ? (
        <p className="mt-3 rounded-xl bg-[#F3EEFF] px-3 py-2 text-sm font-semibold text-[#6D4AFF]">
          {w("featured.active", { end: dateLabel(offer.current.endsAt), label })}
        </p>
      ) : null}
      {offer.next ? (
        <p className="mt-2 text-sm text-[#1B1464]">{w("featured.queued", { start: dateLabel(offer.next.startsAt), end: dateLabel(offer.next.endsAt) })}</p>
      ) : null}
      {offer.freeLeft > 0 ? (
        <div className="mt-3 rounded-xl border border-[#E4EBFF] px-3 py-3">
          <p className="text-sm text-[#1B1464]">{w("featured.freeDays", { left: offer.freeLeft, allowance: offer.freeAllowance })}</p>
          {offer.freeStartsAt && offer.freeStartsAt.getTime() > Date.now() ? (
            <p className="mt-1 text-xs text-[#667085]">{w("featured.startsLater", { days: offer.freeLeft, start: dateLabel(offer.freeStartsAt) })}</p>
          ) : null}
          <form action={actionUseFreeFeaturedDays} className="mt-2">
            <button type="submit" className="rounded-full bg-[#6D4AFF] px-4 py-2 text-xs font-semibold text-white">
              {w("featured.freeDaysButton", { left: offer.freeLeft })}
            </button>
          </form>
        </div>
      ) : null}
      {offer.packages.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {offer.packages.map((pkg) => (
            <li key={pkg.id} className="rounded-xl border border-[#E4EBFF] px-3 py-3">
              <p className="text-sm font-semibold text-[#1B1464]">{w("featured.package", { name: pkg.name, days: pkg.days, price: usdLabel(pkg.totalCents) })}</p>
              <PriceNotes wording={wording} totalCents={pkg.totalCents} estimate={pkg.estimate} />
              <p className="mt-1 text-xs text-[#667085]">
                {pkg.startsNow ? w("featured.startsNow", { days: pkg.days }) : w("featured.startsLater", { days: pkg.days, start: dateLabel(pkg.startsAt) })}
              </p>
              <form action={actionBuyFeatured} className="mt-2">
                <input type="hidden" name="packageId" value={pkg.id} />
                <button type="submit" className="rounded-full bg-[#6D4AFF] px-4 py-2 text-xs font-semibold text-white">
                  {pkg.priceCents > 0 ? "Buy" : "Start"}
                </button>
              </form>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
