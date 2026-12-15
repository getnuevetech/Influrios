import { prisma } from "@/lib/db";
import { WORDING_KEYS, WORDING_SPECS, mergeWording, type Wording, type WordingArea } from "@/lib/wording/catalog";
import { renderWording, type WordingValues } from "@/lib/wording/render";

/** All editable wording: admin text where saved, defaults elsewhere. A missing table reads as the defaults. */
export async function getWording(): Promise<Wording> {
  const rows = await prisma.wordingText.findMany({ select: { key: true, text: true } }).catch(() => []);
  return mergeWording(rows);
}

/** One message, filled with live numbers. */
export async function wordingText(key: string, values: WordingValues): Promise<string> {
  const wording = await getWording();
  return renderWording(wording[key] ?? WORDING_SPECS[key]?.default ?? key, values);
}

/** The plan card line templates, by feature key, for plan-presentation. */
export async function planLineWording(): Promise<Record<string, string>> {
  const wording = await getWording();
  const out: Record<string, string> = {};
  for (const key of WORDING_KEYS) if (key.startsWith("plan.")) out[key.slice(5)] = wording[key];
  return out;
}

/** Save one area. A blank value removes the admin text, so the default shows again. Audit-logged. */
export async function saveWordingArea(area: WordingArea, values: Record<string, string>, actor: string) {
  const keys = Object.keys(values).filter((key) => WORDING_SPECS[key]?.area === area);
  const before = await prisma.wordingText.findMany({ where: { key: { in: keys } } });
  await prisma.$transaction([
    prisma.wordingText.deleteMany({ where: { key: { in: keys.filter((key) => !values[key]) } } }),
    ...keys
      .filter((key) => values[key])
      .map((key) =>
        prisma.wordingText.upsert({
          where: { key },
          create: { key, text: values[key], updatedBy: actor },
          update: { text: values[key], updatedBy: actor },
        }),
      ),
  ]);
  await prisma.auditLog
    .create({
      data: {
        actor,
        action: "wording.save",
        objectType: "WordingText",
        objectId: area,
        before: Object.fromEntries(before.map((row) => [row.key, row.text])),
        after: Object.fromEntries(keys.filter((key) => values[key]).map((key) => [key, values[key]])),
      },
    })
    .catch(() => undefined);
}
