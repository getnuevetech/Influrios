/**
 * Split what a buyer paid for a one-off charge into its parts, as quoted when the checkout opened.
 * Each part is clamped so the parts never add up to more than was paid; the base is what is left.
 */
export function splitPaidAmount(input: { amountCents: number; taxCents?: number; extraCents?: number; feeCents?: number }) {
  const paid = Math.max(0, Math.round(input.amountCents));
  const clamp = (value: number | undefined, room: number) => Math.min(Math.max(0, Math.round(value ?? 0)), room);
  const taxCents = clamp(input.taxCents, paid);
  const feeCents = clamp(input.feeCents, paid - taxCents);
  const extraCents = clamp(input.extraCents, paid - taxCents - feeCents);
  return { taxCents, feeCents, extraCents, baseCents: paid - taxCents - feeCents - extraCents };
}
