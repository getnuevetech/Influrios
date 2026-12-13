/**
 * The intro page that comes before each landing form. The intro lives at the page's own URL; its button
 * opens the form at ?step=form on the same single-segment URL, carrying the campaign's UTM tags so the
 * form (and the draft it creates) keeps the channel. Links that already carry form values, results,
 * errors or a step skip the intro and open the form as before.
 */
export type SearchParams = Record<string, string | string[] | undefined>;

export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign"] as const;

/** Values other pages pass in to prefill a form; any of them means "go straight to the form". */
const PREFILL_KEYS = ["platform", "handle", "specialty", "country", "city", "displayName", "homeCountry", "target1", "target2", "language", "format"];

function first(params: SearchParams, key: string) {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export function showIntro(params: SearchParams, extraKeys: string[] = []) {
  return !["r", "d", "step", "error", ...PREFILL_KEYS, ...extraKeys].some((key) => first(params, key));
}

/** `${path}?{base}` plus the visit's UTM tags. */
export function withUtm(path: string, params: SearchParams, base: Record<string, string> = {}) {
  const query = new URLSearchParams(base);
  for (const key of UTM_KEYS) {
    const value = first(params, key).slice(0, 120);
    if (value) query.set(key, value);
  }
  const text = query.toString();
  return `${path}${text ? `?${text}` : ""}`;
}

export const introFormHref = (path: string, params: SearchParams) => withUtm(path, params, { step: "form" });
export const introHref = (path: string, params: SearchParams) => withUtm(path, params);
