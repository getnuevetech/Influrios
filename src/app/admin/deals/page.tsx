import Link from "next/link";
import { requireAnyAdminModule } from "@/app/admin/guard";
import { contractPartyProgress } from "@/lib/contract-document";
import { prisma } from "@/lib/db";
import { canAccessModule } from "@/lib/admin-auth";
import { FundedDealsList } from "@/app/admin/deals/funded-deals-list";

export const dynamic = "force-dynamic";
export const metadata = { title: "Deals · Admin" };

type Props = { searchParams: Promise<{ q?: string; status?: string; page?: string; view?: string; saved?: string; error?: string }> };

const STATUSES = ["draft", "sent", "signed", "declined", "voided"];

export default async function AdminDealsPage({ searchParams }: Props) {
  const session = await requireAnyAdminModule(["collaborations", "contracts", "marketplace", "payouts"]);
  const params = await searchParams;
  const canAgreements = (["collaborations", "contracts", "marketplace"] as const).some((module) => canAccessModule(session, module));
  const canFunding = canAccessModule(session, "marketplace") || canAccessModule(session, "payouts");
  const view = (params.view === "funding" && canFunding) || !canAgreements ? "funding" : "agreements";
  const tabs = (
    <>
      <h1 className="font-display text-3xl font-bold text-indigo">Deals</h1>
      {params.saved ? (
        <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Saved {params.saved.replaceAll("_", " ")}.</p>
      ) : null}
      {params.error ? (
        <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{params.error}</p>
      ) : null}
      <nav className="mt-4 flex gap-2" aria-label="Deal views">
        {canAgreements ? (
          <Link href="/admin/deals" className={`rounded-full px-4 py-2 text-sm font-bold ${view === "agreements" ? "bg-[#5836D6] text-white" : "bg-white text-indigo"}`}>
            Agreements
          </Link>
        ) : null}
        {canFunding ? (
          <Link href="/admin/deals?view=funding" className={`rounded-full px-4 py-2 text-sm font-bold ${view === "funding" ? "bg-[#5836D6] text-white" : "bg-white text-indigo"}`}>
            Funded deals
          </Link>
        ) : null}
      </nav>
    </>
  );
  if (view === "funding") {
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        {tabs}
        <p className="max-w-3xl text-sm text-muted">
          Every prefund with what the provider holds, what was released, its milestones and change orders. Open one to see the
          whole deal. Payout releases are on{" "}
          <Link href="/admin/marketplace" className="font-semibold text-violet hover:underline">Payouts &amp; releases</Link>.
        </p>
        <FundedDealsList session={session} params={params} />
      </div>
    );
  }
  const q = (params.q ?? "").trim();
  const status = STATUSES.includes(params.status ?? "") ? (params.status as string) : "";
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const where = {
    ...(status ? { status } : {}),
    ...(q
      ? {
          OR: [
            { title: { contains: q, mode: "insensitive" as const } },
            { id: q },
            { parties: { some: { email: { contains: q, mode: "insensitive" as const } } } },
            { parties: { some: { name: { contains: q, mode: "insensitive" as const } } } },
          ],
        }
      : {}),
  };
  const [total, documents] = await prisma.$transaction([
    prisma.contractDocument.count({ where }),
    prisma.contractDocument.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        parties: { select: { name: true, email: true, role: true, status: true } },
      },
    }),
  ]);
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="mx-auto max-w-5xl">
      {tabs}
      <p className="mt-4 max-w-3xl text-sm text-muted">
        Every agreement, in one list. Open one to see who has signed, whether the provider confirmed the money, which
        milestone or payout is next, and to void it. The template and the queue of agreements waiting for signatures
        are on{" "}
        <Link href="/admin/contracts" className="font-semibold text-violet hover:underline">
          Contracts
        </Link>
        .
      </p>
      <form className="mt-4 flex flex-wrap gap-2" action="/admin/deals">
        <input
          name="q"
          defaultValue={q}
          placeholder="Title, party, or id"
          className="w-full max-w-md rounded-xl border border-border px-3 py-2 text-sm" aria-label="Title, party, or id"
        />
        <select name="status" defaultValue={status} className="rounded-xl border border-border px-3 py-2 text-sm" aria-label="Status">
          <option value="">All statuses</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {value.charAt(0).toUpperCase() + value.slice(1)}
            </option>
          ))}
        </select>
        <button type="submit" className="btn-secondary !py-2 text-sm">
          Search
        </button>
      </form>
      <p className="mt-3 text-xs text-muted">
        {total} agreement{total === 1 ? "" : "s"} · page {page} of {pages}
      </p>
      <ul className="mt-4 space-y-3">
        {documents.map((document) => (
          <li key={document.id} className="rounded-2xl border border-[#E4EBFF] bg-white p-4">
            <Link href={`/admin/deals/${document.id}`} className="font-semibold text-violet hover:underline">
              {document.title}
            </Link>
            <p className="mt-1 text-xs text-muted">
              {document.status.charAt(0).toUpperCase() + document.status.slice(1)} · {contractPartyProgress(document.parties).label} ·{" "}
              {document.signingChannel === "docusign" ? "DocuSign" : "In-app"} ·{" "}
              {document.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
              {document.fundingId ? " · funding linked" : " · no funding yet"}
            </p>
            <p className="mt-1 text-xs text-muted">
              {document.parties.map((party) => `${party.name} (${party.role === "creator" ? "influencer" : party.role}: ${party.status})`).join(" · ")}
            </p>
          </li>
        ))}
        {documents.length === 0 ? <li className="text-sm text-muted">No agreements match.</li> : null}
      </ul>
      <div className="mt-4 flex gap-3 text-sm">
        {page > 1 ? (
          <Link href={`/admin/deals?q=${encodeURIComponent(q)}&status=${status}&page=${page - 1}`} className="font-semibold text-violet">
            Previous
          </Link>
        ) : null}
        {page < pages ? (
          <Link href={`/admin/deals?q=${encodeURIComponent(q)}&status=${status}&page=${page + 1}`} className="font-semibold text-violet">
            Next
          </Link>
        ) : null}
      </div>
    </div>
  );
}
