import { createHash, randomBytes } from "crypto";
import { promises as fs } from "fs";
import path from "path";

import { prisma } from "@/lib/db";
import { sniffImageType } from "@/lib/profile-uploads";
import { getCampaignPageSettings } from "@/lib/campaign-pages/settings";
import type { CampaignOwner } from "@/lib/campaign-pages/store";

/**
 * Campaign images. Uploads and AI candidates are private: they live under data/campaign-media and are served
 * only to their owner through /api/campaign-assets/{id}. Publishing (PR 5) copies the chosen one to public.
 */
const ROOT = path.join(process.cwd(), "data", "campaign-media");
export const CAMPAIGN_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);
const EXTENSION: Record<string, string> = { "image/png": "png", "image/webp": "webp", "image/jpeg": "jpg" };

function ownerFolder(ownerKey: string) {
  return ownerKey.replace(/[^a-z0-9]+/gi, "_");
}

/** Resolve a stored relative path inside ROOT, refusing anything that escapes it. */
export function campaignMediaPath(relative: string): string | null {
  const clean = relative.replace(/\\/g, "/");
  if (!clean || clean.includes("..") || clean.startsWith("/")) return null;
  const root = path.resolve(ROOT);
  const full = path.resolve(ROOT, clean);
  return full.startsWith(root + path.sep) ? full : null;
}

export type UploadResult = { ok: true; assetId: string } | { ok: false; error: string };

export async function saveCampaignUpload(input: { owner: CampaignOwner; file: File; pageId?: string | null; now?: Date }): Promise<UploadResult> {
  const { file, owner } = input;
  if (!file || typeof file.arrayBuffer !== "function" || file.size <= 0) return { ok: false, error: "Choose an image to upload." };
  if (file.size > CAMPAIGN_IMAGE_MAX_BYTES) return { ok: false, error: "Images must be 5 MB or smaller." };
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (!type || !ALLOWED.has(type)) return { ok: false, error: "Use a JPG, PNG or WEBP image." };
  const now = input.now ?? new Date();
  const settings = await getCampaignPageSettings();
  const folder = ownerFolder(owner.key);
  const name = `${randomBytes(16).toString("hex")}.${EXTENSION[type]}`;
  const relative = `${folder}/${name}`;
  const full = campaignMediaPath(relative);
  if (!full) return { ok: false, error: "The image could not be stored." };
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, bytes);
  try {
    const asset = await prisma.campaignPageAsset.create({
      data: {
        ownerKey: owner.key,
        creatorUserId: owner.creatorUserId,
        workspaceId: owner.workspaceId,
        pageId: input.pageId ?? null,
        source: "upload",
        privatePath: relative,
        mime: type,
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        deleteAfter: new Date(now.getTime() + settings.imageRetentionDays * 86_400_000),
      },
      select: { id: true },
    });
    return { ok: true, assetId: asset.id };
  } catch {
    await fs.unlink(full).catch(() => undefined);
    return { ok: false, error: "The image could not be stored." };
  }
}

/** An asset the owner may see, or null. Deleted files and other owners' assets read as missing. */
export async function ownedAsset(ownerKey: string, assetId: string) {
  if (!assetId) return null;
  const asset = await prisma.campaignPageAsset.findUnique({ where: { id: assetId } });
  if (!asset || asset.ownerKey !== ownerKey || asset.deletedAt || asset.status !== "ready") return null;
  return asset;
}

/** An AI image's progress, for its owner's editor. */
export async function assetProgress(ownerKey: string, assetId: string) {
  const asset = await prisma.campaignPageAsset.findUnique({ where: { id: assetId }, select: { ownerKey: true, status: true, error: true, deletedAt: true } });
  if (!asset || asset.ownerKey !== ownerKey || asset.deletedAt) return null;
  return { status: asset.status, error: asset.error };
}

export async function readCampaignAsset(ownerKey: string, assetId: string) {
  const asset = await ownedAsset(ownerKey, assetId);
  if (!asset) return null;
  if (asset.publicPath) return { redirect: asset.publicPath } as const;
  const full = campaignMediaPath(asset.privatePath);
  if (!full) return null;
  const bytes = await fs.readFile(full).catch(() => null);
  if (!bytes) return null;
  return { bytes, mime: asset.mime || "application/octet-stream" } as const;
}

/** The owner's recent images, newest first, for "choose an image you uploaded before". */
export async function listOwnerAssets(ownerKey: string, limit = 12) {
  return prisma.campaignPageAsset.findMany({
    where: { ownerKey, deletedAt: null, status: "ready" },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, source: true, createdAt: true, altText: true, publicPath: true },
  });
}

/** Where the owner's browser loads an image from. */
export function assetUrl(assetId: string) {
  return assetId ? `/api/campaign-assets/${encodeURIComponent(assetId)}` : "";
}
