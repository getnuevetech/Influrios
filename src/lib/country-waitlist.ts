/** Visitors waiting for Influrios to launch in their country. One entry per email and country. */
import { prisma } from "@/lib/db";
import { countryByCode } from "@/lib/countries";
import { launchCountryCode } from "@/lib/launch-countries";

export const WAITLIST_AUDIENCES = ["influencer", "business"] as const;
export type WaitlistAudience = (typeof WAITLIST_AUDIENCES)[number];

export type WaitlistInput = {
  name: string;
  email: string;
  countryCode: string;
  detectedCountryCode?: string | null;
  audience?: string | null;
  source?: string | null;
};

export type CheckedWaitlist =
  | { ok: true; value: { name: string; email: string; countryCode: string; detectedCountryCode: string; audience: string; source: string } }
  | { ok: false; error: string };

export function checkWaitlistInput(input: WaitlistInput): CheckedWaitlist {
  const name = input.name.replace(/\s+/g, " ").trim().slice(0, 120);
  const email = input.email.trim().toLowerCase().slice(0, 254);
  const code = launchCountryCode(input.countryCode);
  if (!name) return { ok: false, error: "Add your name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Add a valid email address." };
  if (!code || !countryByCode(code)) return { ok: false, error: "Choose your country." };
  const audience = (WAITLIST_AUDIENCES as readonly string[]).includes(String(input.audience ?? "")) ? String(input.audience) : "";
  const source = String(input.source ?? "");
  return {
    ok: true,
    value: {
      name,
      email,
      countryCode: code,
      detectedCountryCode: launchCountryCode(input.detectedCountryCode) ?? "",
      audience,
      source: source.startsWith("/") && !source.startsWith("//") ? source.slice(0, 200) : "",
    },
  };
}

/** A problem with what the visitor typed: safe to show them. */
export class WaitlistInputError extends Error {}

/** Add or refresh an entry. Joining twice for the same country keeps one entry and its first date. */
export async function joinWaitlist(input: WaitlistInput) {
  const checked = checkWaitlistInput(input);
  if (!checked.ok) throw new WaitlistInputError(checked.error);
  const { email, countryCode, ...rest } = checked.value;
  return prisma.countryWaitlistEntry.upsert({
    where: { email_countryCode: { email, countryCode } },
    create: { email, countryCode, ...rest },
    update: { name: rest.name, ...(rest.audience ? { audience: rest.audience } : {}) },
  });
}

export type WaitlistFilter = { country?: string | null; audience?: string | null };

function where(filter: WaitlistFilter) {
  const country = launchCountryCode(filter.country);
  const audience = (WAITLIST_AUDIENCES as readonly string[]).includes(String(filter.audience ?? "")) ? String(filter.audience) : "";
  return { ...(country ? { countryCode: country } : {}), ...(audience ? { audience } : {}) };
}

/** People waiting, per country, with how many have not had the launch email yet. Largest first. */
export async function waitlistByCountry() {
  const [all, waiting] = await Promise.all([
    prisma.countryWaitlistEntry.groupBy({ by: ["countryCode"], _count: { _all: true } }),
    prisma.countryWaitlistEntry.groupBy({ by: ["countryCode"], where: { notifiedAt: null }, _count: { _all: true } }),
  ]);
  const notNotified = new Map(waiting.map((row) => [row.countryCode, row._count._all]));
  return all
    .map((row) => ({
      code: row.countryCode,
      name: countryByCode(row.countryCode)?.name ?? row.countryCode,
      total: row._count._all,
      notNotified: notNotified.get(row.countryCode) ?? 0,
    }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export async function listWaitlist(filter: WaitlistFilter, take = 200) {
  return prisma.countryWaitlistEntry.findMany({ where: where(filter), orderBy: { createdAt: "desc" }, take });
}

function csvCell(value: string) {
  // Leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function waitlistCsv(filter: WaitlistFilter) {
  const rows = await prisma.countryWaitlistEntry.findMany({ where: where(filter), orderBy: { createdAt: "asc" } });
  const head = ["name", "email", "country_code", "country", "type", "visited_from", "page", "joined_at", "notified_at"];
  const lines = rows.map((row) =>
    [
      row.name,
      row.email,
      row.countryCode,
      countryByCode(row.countryCode)?.name ?? "",
      row.audience,
      row.detectedCountryCode,
      row.source,
      row.createdAt.toISOString(),
      row.notifiedAt ? row.notifiedAt.toISOString() : "",
    ]
      .map((cell) => csvCell(String(cell)))
      .join(","),
  );
  return [head.join(","), ...lines].join("\n") + "\n";
}

/**
 * Email a country's waitlist that it is open now. Only people not emailed yet, at most `limit` a run, each marked
 * notified once their email is accepted. Refused while the country is Not available.
 */
export async function emailCountryWaitlist(input: { countryCode: string; actor: string; limit?: number }) {
  const code = launchCountryCode(input.countryCode);
  const country = countryByCode(code);
  if (!code || !country) throw new Error("Choose a country.");
  const { launchStatusOf } = await import("@/lib/launch-countries");
  if ((await launchStatusOf(code)) === "off") throw new Error(`${country.name} is not live yet. Turn its route on with a gateway in Country routes first.`);
  const [{ sendMail }, { getWording }, { renderWording }, { getAppOrigin }] = await Promise.all([
    import("@/lib/mail"),
    import("@/lib/wording/store"),
    import("@/lib/wording/render"),
    import("@/lib/billing"),
  ]);
  const wording = await getWording();
  const link = `${getAppOrigin().replace(/\/$/, "")}/signup`;
  const rows = await prisma.countryWaitlistEntry.findMany({
    where: { countryCode: code, notifiedAt: null },
    orderBy: { createdAt: "asc" },
    take: Math.min(Math.max(input.limit ?? 200, 1), 500),
  });
  let sent = 0;
  let failed = 0;
  let firstError = "";
  for (const row of rows) {
    const values = { name: row.name.split(" ")[0] || row.name, country: country.name, link };
    const result = await sendMail({
      to: row.email,
      subject: renderWording(wording["availability.launchSubject"], values),
      text: renderWording(wording["availability.launchBody"], values),
    }).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : "send failed" }));
    if (result.ok) {
      sent += 1;
      await prisma.countryWaitlistEntry.update({ where: { id: row.id }, data: { notifiedAt: new Date() } });
    } else {
      failed += 1;
      firstError ||= result.error;
    }
  }
  const left = await prisma.countryWaitlistEntry.count({ where: { countryCode: code, notifiedAt: null } });
  await prisma.auditLog
    .create({ data: { actor: input.actor, action: "waitlist.email", objectType: "Country", objectId: code, after: { sent, failed, left } } })
    .catch(() => undefined);
  return { country: country.name, sent, failed, left, firstError };
}
