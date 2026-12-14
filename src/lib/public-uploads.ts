import { promises as fs } from "fs";
import path from "path";

/**
 * Files written to public/uploads while the server runs (published campaign images, avatars, covers,
 * banners). The production Next.js server only serves public files that existed when it started, so a
 * file added later 404s until the next restart. /uploads/[...path] falls back to this.
 */
const ROOT = path.join(process.cwd(), "public", "uploads");

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

/** The file on disk for /uploads/{segments}, or null for anything outside public/uploads or not an image. */
export function publicUploadPath(segments: string[], root = ROOT): { full: string; mime: string } | null {
  if (!segments.length || segments.some((s) => !s || s === "." || s === ".." || s.includes("/") || s.includes("\\") || s.includes("\0"))) return null;
  const mime = TYPES[path.extname(segments[segments.length - 1]).toLowerCase()];
  if (!mime) return null;
  const base = path.resolve(root);
  const full = path.resolve(base, ...segments);
  return full.startsWith(base + path.sep) ? { full, mime } : null;
}

export async function readPublicUpload(segments: string[], root = ROOT) {
  const found = publicUploadPath(segments, root);
  if (!found) return null;
  const stat = await fs.stat(found.full).catch(() => null);
  if (!stat?.isFile()) return null;
  const bytes = await fs.readFile(found.full);
  return { bytes, mime: found.mime };
}
