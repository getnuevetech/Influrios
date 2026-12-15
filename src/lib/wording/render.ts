/**
 * Fill admin-written wording with live numbers. Shared by every editable message in the app.
 *
 * - {price} is replaced by the live value.
 * - {drafts|# AI draft|# AI drafts} picks the first form for 1 and the second otherwise; # is the number.
 * - Text in [square brackets] is left out when any value inside it is 0 or blank.
 * - An unknown placeholder stays as typed, so an admin sees the mistake.
 */

export type WordingValues = Record<string, number | string>;

function isZero(value: number | string | undefined) {
  if (value === undefined) return true;
  if (typeof value === "number") return value <= 0;
  return value.trim() === "";
}

function fillPlaceholders(text: string, values: WordingValues, seen: Array<number | string | undefined>) {
  return text.replace(/\{([a-z]+)(?:\|([^|{}]*)\|([^|{}]*))?\}/gi, (whole, name: string, one?: string, many?: string) => {
    if (!(name in values)) return whole;
    const value = values[name];
    seen.push(value);
    if (one === undefined || many === undefined) return String(value);
    const n = typeof value === "number" ? value : Number(value);
    return (n === 1 ? one : many).replace(/#/g, String(value));
  });
}

export function renderWording(template: string, values: WordingValues): string {
  const withSections = template.replace(/\[([^[\]]*)\]/g, (_whole, inner: string) => {
    const seen: Array<number | string | undefined> = [];
    const filled = fillPlaceholders(inner, values, seen);
    return seen.some(isZero) ? "" : filled;
  });
  return fillPlaceholders(withSections, values, []).replace(/\s{2,}/g, " ").trim();
}

/** Placeholder names used in a template. */
export function placeholdersIn(template: string): string[] {
  return [...new Set([...template.matchAll(/\{([a-z]+)(?:\|[^{}]*)?\}/gi)].map((m) => m[1]))];
}
