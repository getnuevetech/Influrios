import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { actionResetLandingContent, actionSaveLandingContent } from "@/app/admin/marketing/actions";
import { hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import {
  DEFAULT_CONTENT,
  LANDING_PAGES,
  getLandingContent,
  isLandingPageKey,
  type LandingPageKey,
} from "@/lib/marketing/content";
import { LandingContentFields } from "./content-fields";
import { LandingPagesList } from "./list";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Landing pages" };

export default async function AdminLandingPagesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; saved?: string; reset?: string; error?: string; deleted?: string }>;
}) {
  const session = await requireAdminPage("marketing");
  const canEdit = hasPermission(session, "marketing.edit");
  const params = await searchParams;
  // Without a built-in page picked, the list of all landing pages.
  if (!params.page || !isLandingPageKey(params.page)) return <LandingPagesList canEdit={canEdit} notice={{ error: params.error, deleted: params.deleted }} />;
  const current: LandingPageKey = params.page;
  const meta = LANDING_PAGES.find((page) => page.key === current)!;
  const [content, row] = await Promise.all([
    getLandingContent(current),
    prisma.marketingPageContent.findUnique({ where: { page: current }, select: { updatedAt: true, updatedBy: true } }).catch(() => null),
  ]);
  return (
    <div className="max-w-4xl space-y-5">
      <div>
        <Link href="/admin/marketing/pages" className="text-sm text-violet underline">
          ← All landing pages
        </Link>
        <h1 className="font-display text-2xl font-bold text-indigo">Landing pages</h1>
        <p className="mt-1 text-sm text-muted">
          Hero slides, headlines, buttons and examples for the four marketing pages. The hero changes slide on its own, pauses while
          a visitor points at it or types in the form, and stays still for visitors who turn motion off. Every save is written to the
          audit log.
        </p>
      </div>
      <nav className="flex flex-wrap gap-2" aria-label="Landing pages">
        {LANDING_PAGES.map((page) => (
          <Link
            key={page.key}
            href={`/admin/marketing/pages?page=${page.key}`}
            aria-current={page.key === current ? "page" : undefined}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${page.key === current ? "bg-indigo text-white" : "border border-border text-indigo hover:bg-[#F4F1FB]"}`}
          >
            {page.name}
          </Link>
        ))}
      </nav>
      {params.saved ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Saved. The page shows it now.</p> : null}
      {params.reset ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Back to the built-in content.</p> : null}
      {params.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{params.error}</p> : null}
      <p className="text-sm text-muted">
        <a href={meta.path} target="_blank" rel="noreferrer" className="font-semibold text-indigo underline">
          Open {meta.path}
        </a>{" "}
        · {row ? `Last saved ${row.updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC by ${row.updatedBy || "unknown"}.` : "Using the built-in content."}
      </p>
      <form action={actionSaveLandingContent} className="card-surface space-y-6 p-5">
        <input type="hidden" name="page" value={current} />
        <fieldset disabled={!canEdit} className="space-y-6">
          <LandingContentFields type={current} content={content} path={meta.path} />

          <button type="submit" className="rounded-lg bg-indigo px-4 py-2 text-sm font-semibold text-white">
            Save {meta.name.toLowerCase()}
          </button>
        </fieldset>
      </form>
      {canEdit && row ? (
        <form action={actionResetLandingContent} className="text-sm">
          <input type="hidden" name="page" value={current} />
          <button type="submit" className="text-muted underline">
            Reset {meta.name.toLowerCase()} to the built-in content ({DEFAULT_CONTENT[current].slides.length} slides)
          </button>
        </form>
      ) : null}
    </div>
  );
}
