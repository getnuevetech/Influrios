import { promises as fs } from "fs";
import path from "path";

import { prisma } from "@/lib/db";
import { campaignMediaPath } from "@/lib/campaign-pages/media";
import { getCampaignPageSettings } from "@/lib/campaign-pages/settings";

/** Longest side of the audit copy, and how long a failed or stuck AI image is kept. */
export const AUDIT_MAX_SIDE = 480;
const STUCK_AI_MS = 86_400_000;

type Shrinker = (bytes: Buffer) => Promise<{ bytes: Buffer; ext: string } | null>;

/** A small WebP copy for the audit log. If the image library isn't there, the original is kept instead. */
async function defaultShrink(bytes: Buffer): Promise<{ bytes: Buffer; ext: string } | null> {
  try {
    const sharp = (await import("sharp")).default;
    const out = await sharp(bytes).rotate().resize({ width: AUDIT_MAX_SIDE, height: AUDIT_MAX_SIDE, fit: "inside", withoutEnlargement: true }).webp({ quality: 55 }).toBuffer();
    return { bytes: out, ext: "webp" };
  } catch {
    return null;
  }
}

/** Assets a page still needs: the image in any page's current draft, and in any revision of a page that isn't archived. */
async function assetsInUse(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const [revisions, pages] = await Promise.all([
    prisma.campaignPageRevision.findMany({ where: { assetId: { in: ids }, page: { status: { not: "archived" } } }, select: { assetId: true } }),
    prisma.campaignPage.findMany({
      where: { status: { notIn: ["archived", "ended"] }, OR: ids.map((id) => ({ draft: { path: ["assetId"], equals: id } })) },
      select: { draft: true },
    }),
  ]);
  const used = new Set<string>();
  for (const row of revisions) if (row.assetId) used.add(row.assetId);
  for (const page of pages) {
    const id = (page.draft as { assetId?: unknown } | null)?.assetId;
    if (typeof id === "string") used.add(id);
  }
  return used;
}

/**
 * Delete images nobody uses once their keep-until date passes (the editor tells owners how many days that
 * is). Each one leaves a small compressed copy for the audit log. Failed or stuck AI images go after a day.
 */
export async function sweepCampaignAssets(now = new Date(), options: { shrink?: Shrinker; limit?: number } = {}) {
  const shrink = options.shrink ?? defaultShrink;
  const due = await prisma.campaignPageAsset.findMany({
    where: {
      deletedAt: null,
      OR: [{ deleteAfter: { lte: now } }, { status: { in: ["failed", "pending"] }, createdAt: { lte: new Date(now.getTime() - STUCK_AI_MS) } }],
    },
    orderBy: { createdAt: "asc" },
    take: options.limit ?? 200,
  });
  const used = await assetsInUse(due.map((asset) => asset.id));
  const { imageRetentionDays } = await getCampaignPageSettings();
  let deleted = 0;
  let kept = 0;
  for (const asset of due) {
    if (used.has(asset.id) || asset.publicPath) {
      // Still on a page: check again after another keep period instead of on every sweep.
      await prisma.campaignPageAsset.update({
        where: { id: asset.id },
        data: { deleteAfter: asset.publicPath ? null : new Date(now.getTime() + imageRetentionDays * 86_400_000) },
      });
      kept += 1;
      continue;
    }
    const full = asset.privatePath ? campaignMediaPath(asset.privatePath) : null;
    let auditPath = asset.auditPath;
    if (full && !auditPath) {
      const bytes = await fs.readFile(full).catch(() => null);
      if (bytes) {
        const small = (await shrink(bytes)) ?? { bytes, ext: path.extname(full).slice(1) || "bin" };
        const relative = `audit/${asset.ownerKey.replace(/[^a-z0-9]+/gi, "_")}/${asset.id}.${small.ext}`;
        const target = campaignMediaPath(relative);
        if (target) {
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, small.bytes);
          auditPath = relative;
        }
      }
    }
    if (full) await fs.rm(full, { force: true });
    await prisma.campaignPageAsset.update({ where: { id: asset.id }, data: { deletedAt: now, privatePath: "", auditPath } });
    await prisma.auditLog.create({
      data: {
        actor: "system",
        action: "campaign_page.image_deleted",
        objectType: "CampaignPageAsset",
        objectId: asset.id,
        after: { ownerKey: asset.ownerKey, auditCopy: Boolean(auditPath), reason: asset.status === "ready" ? "unused" : asset.status },
      },
    });
    deleted += 1;
  }
  return { deleted, kept };
}
