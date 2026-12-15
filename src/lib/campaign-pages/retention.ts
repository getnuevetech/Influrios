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
export async function assetsInUse(ids: string[]) {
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

type AssetRow = Awaited<ReturnType<typeof prisma.campaignPageAsset.findMany>>[number];

/** Remove an image's file, keep a small compressed copy for the audit log, and record why. */
async function deleteCampaignAsset(asset: AssetRow, now: Date, shrink: Shrinker, reason: string) {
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
      after: { ownerKey: asset.ownerKey, auditCopy: Boolean(auditPath), reason },
    },
  });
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
    await deleteCampaignAsset(asset, now, shrink, asset.status === "ready" ? "unused" : asset.status);
    deleted += 1;
  }
  return { deleted, kept };
}

/**
 * Once a page is sent for review, the AI images made for it that the owner didn't choose are deleted (with
 * the audit copy). Kept: the chosen image, any image in a draft or revision of a page that isn't archived
 * (so live and pending versions keep theirs), published images, uploads (they stay in "images you uploaded
 * before" until the keep period ends) and images still being made.
 */
export async function discardUnusedAiImages(input: { ownerKey: string; pageId: string; keepAssetId?: string; now?: Date; shrink?: Shrinker }) {
  const now = input.now ?? new Date();
  const page = await prisma.campaignPage.findUnique({ where: { id: input.pageId }, select: { createdAt: true } });
  if (!page) return { deleted: 0 };
  const candidates = await prisma.campaignPageAsset.findMany({
    where: {
      ownerKey: input.ownerKey,
      source: "ai",
      deletedAt: null,
      publicPath: "",
      status: { in: ["ready", "failed"] },
      // Images made before a new page's first save have no page yet. Ones made after it was created belong
      // to some other page still being written (another tab), so they stay.
      OR: [{ pageId: input.pageId }, { pageId: null, createdAt: { lte: page.createdAt } }],
      ...(input.keepAssetId ? { id: { not: input.keepAssetId } } : {}),
    },
    take: 200,
  });
  const used = await assetsInUse(candidates.map((asset) => asset.id));
  let deleted = 0;
  for (const asset of candidates) {
    if (used.has(asset.id)) continue;
    await deleteCampaignAsset(asset, now, input.shrink ?? defaultShrink, "not_chosen");
    deleted += 1;
  }
  return { deleted };
}

export type DeleteImageResult = { ok: true } | { ok: false; error: string };

/**
 * The owner deletes one AI image they don't want (the X in the editor). Same rules as the delete on submit:
 * never the chosen image, one used in a saved draft or in a live or pending version, or a published one;
 * an audit copy is kept.
 */
export async function deleteOwnerAiImage(input: { ownerKey: string; assetId: string; chosenAssetId?: string; now?: Date; shrink?: Shrinker }): Promise<DeleteImageResult> {
  const asset = input.assetId ? await prisma.campaignPageAsset.findUnique({ where: { id: input.assetId } }) : null;
  if (!asset || asset.ownerKey !== input.ownerKey || asset.deletedAt) return { ok: false, error: "That image is already gone." };
  if (asset.source !== "ai") return { ok: false, error: "Only AI images can be deleted here." };
  if (asset.status === "pending") return { ok: false, error: "This image is still being made. Try again in a moment." };
  if (asset.id === input.chosenAssetId) return { ok: false, error: "This is your chosen image. Choose another one first." };
  if (asset.publicPath || (await assetsInUse([asset.id])).has(asset.id)) {
    return { ok: false, error: "This image is used on one of your pages, so it can't be deleted. Choose another image and save first." };
  }
  await deleteCampaignAsset(asset, input.now ?? new Date(), input.shrink ?? defaultShrink, "deleted_by_owner");
  return { ok: true };
}
