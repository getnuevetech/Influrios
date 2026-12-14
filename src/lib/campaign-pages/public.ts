import { prisma } from "@/lib/db";
import { cleanContent, type CampaignContent } from "@/lib/campaign-pages/content";
import { effectiveStatus, formatInZone } from "@/lib/campaign-pages/dates";
import { cleanPageCode } from "@/lib/campaign-pages/capacity";
import { campaignPagesOn } from "@/lib/campaign-pages/settings";

export type PublicCampaignView =
  | { kind: "missing" }
  | { kind: "unavailable" }
  | { kind: "upcoming"; code: string; ownerName: string; ownerImageUrl: string; startsOn: string; title: string }
  | {
      kind: "live" | "paused" | "ended";
      pageId: string;
      code: string;
      ownerName: string;
      ownerImageUrl: string;
      content: CampaignContent;
      imageUrl: string;
    };

/**
 * What a visitor sees at /p/{code}. Only approved revisions are ever shown; drafts and pages never approved
 * read as missing. The window is evaluated now, so a late sweep can't show a page early or keep it up.
 */
export async function loadPublicCampaign(codeInput: string, now = new Date()): Promise<PublicCampaignView> {
  const code = cleanPageCode(codeInput);
  if (!code) return { kind: "missing" };
  const page = await prisma.campaignPage.findUnique({
    where: { code },
    include: { creatorUser: { select: { creator: { select: { displayName: true, avatarUrl: true } }, name: true } }, workspace: { select: { name: true } } },
  });
  if (!page || !page.liveRevisionId || page.status === "archived") return { kind: "missing" };
  if (!(await campaignPagesOn()) || page.takenDownAt) return { kind: "unavailable" };
  const revision = await prisma.campaignPageRevision.findUnique({ where: { id: page.liveRevisionId } });
  if (!revision?.approvedAt) return { kind: "missing" };
  const ownerName = page.workspace?.name || page.creatorUser?.creator?.displayName || page.creatorUser?.name || "Influrios member";
  // An Influencer's own profile picture tops their page; businesses have no logo field yet, so they get an initial.
  const ownerImageUrl = page.workspace ? "" : ownerImageFrom(page.creatorUser?.creator?.avatarUrl);
  const content = cleanContent(revision.content);
  const status = effectiveStatus(page, now);
  if (status === "scheduled" || (status === "in_review" && page.startsAt && page.startsAt > now)) {
    return { kind: "upcoming", code: page.code, ownerName, ownerImageUrl, startsOn: page.startsAt ? formatInZone(page.startsAt, page.timeZone) : "soon", title: content.name };
  }
  const asset = revision.assetId ? await prisma.campaignPageAsset.findUnique({ where: { id: revision.assetId }, select: { publicPath: true } }) : null;
  const kind = status === "live" ? "live" : status === "paused" ? "paused" : status === "ended" ? "ended" : "missing";
  if (kind === "missing") return { kind: "missing" };
  return { kind, pageId: page.id, code: page.code, ownerName, ownerImageUrl, content, imageUrl: asset?.publicPath ?? "" };
}

/** Only our own uploads or an https picture are shown in the page header. */
export function ownerImageFrom(value: string | null | undefined): string {
  const url = String(value ?? "").trim();
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : "";
}
