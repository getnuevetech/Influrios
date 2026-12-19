import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { actionDeleteDemo, actionLoadDemoSeed, actionSaveDemo, actionSetDemoStatus } from "@/app/admin/marketing/demo-accounts/actions";
import { hasPermission } from "@/lib/admin-auth";
import { COUNTRIES, resolveCountry } from "@/lib/countries";
import { builtInDemoProfiles, demoImage, possibleCollaborations, type DemoProfile, type PossiblePartner } from "@/lib/marketing/demo";
import { listDemoProfiles } from "@/lib/marketing/demo-store";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { SPECIALTY_TAXONOMY, formatFollowers, specialtyLabel } from "@/lib/seed-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Demo accounts" };

type Params = {
  kind?: string;
  status?: string;
  field?: string;
  country?: string;
  q?: string;
  done?: string;
  error?: string;
  edit?: string;
  add?: string;
  tryKind?: string;
  tryField?: string;
  tryCountry?: string;
};

const input = "mt-1 block w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";

function place(demo: DemoProfile) {
  return [demo.city, resolveCountry(demo.country)?.name ?? demo.country].filter(Boolean).join(", ");
}

function PartnerCard({ partner }: { partner: PossiblePartner }) {
  return (
    <li className="flex gap-3 rounded-2xl border border-border bg-white p-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={partner.image} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-full" />
      <div className="min-w-0 text-sm">
        <p className="font-semibold text-indigo">You × {partner.displayName}</p>
        <p className="text-xs text-muted">
          {partner.field} · {partner.place}
          {partner.followers ? ` · ${formatFollowers(partner.followers)} followers` : ""}
        </p>
        {partner.money ? (
          <p className="text-xs text-muted">
            {partner.money.label}: ${partner.money.low.toLocaleString("en-US")} to ${partner.money.high.toLocaleString("en-US")}
          </p>
        ) : null}
        <p className="mt-1 text-xs text-indigo">{partner.reasons.join(" · ")}</p>
        <p className="text-xs text-muted">Fit {partner.score}</p>
      </div>
    </li>
  );
}

function DemoForm({ demo }: { demo?: DemoProfile }) {
  return (
    <form action={actionSaveDemo} className="card-surface grid gap-3 p-5 sm:grid-cols-2">
      {demo ? <input type="hidden" name="id" value={demo.id} /> : null}
      <h2 className="font-semibold text-indigo sm:col-span-2">{demo ? `Edit ${demo.displayName}` : "Add a demo account"}</h2>
      <label className="text-sm font-semibold text-indigo">
        Kind
        <select name="kind" defaultValue={demo?.kind ?? "influencer"} className={input}>
          <option value="influencer">Influencer</option>
          <option value="business">Business</option>
        </select>
      </label>
      <label className="text-sm font-semibold text-indigo">
        Name
        <input name="displayName" defaultValue={demo?.displayName} required className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Handle (always ends in _demo, never linked)
        <input name="handle" defaultValue={demo?.handle} className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Title
        <input name="title" defaultValue={demo?.title} className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo sm:col-span-2">
        Bio
        <textarea name="bio" defaultValue={demo?.bio} rows={2} className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Fields (specialty slugs, comma separated)
        <input name="specialties" defaultValue={demo?.specialties.join(", ")} placeholder="beauty, skincare" className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Languages (comma separated)
        <input name="languages" defaultValue={demo?.languages.join(", ") ?? "English"} className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        City
        <input name="city" defaultValue={demo?.city} className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Country
        <select name="country" defaultValue={demo?.country ?? "US"} className={input}>
          {COUNTRIES.map((country) => (
            <option key={country.code} value={country.code}>
              {country.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm font-semibold text-indigo">
        Socials, influencers only (PLATFORM:followers, comma separated)
        <input name="socials" defaultValue={demo?.socials.map((social) => `${social.platform}:${social.followers}`).join(", ")} placeholder="INSTAGRAM:25000, TIKTOK:8000" className={input} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-sm font-semibold text-indigo">
          Budget from (USD), businesses
          <input name="budgetMin" type="number" min={0} defaultValue={demo?.budgetMin ?? 0} className={input} />
        </label>
        <label className="text-sm font-semibold text-indigo">
          Budget to (USD)
          <input name="budgetMax" type="number" min={0} defaultValue={demo?.budgetMax ?? 0} className={input} />
        </label>
      </div>
      <label className="text-sm font-semibold text-indigo">
        Offers
        <input name="offer" defaultValue={demo?.offer} className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Looking for
        <input name="need" defaultValue={demo?.need} className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Avatar style (any word; changes the drawing)
        <input name="avatarSeed" defaultValue={demo?.avatarSeed} className={input} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Image (optional; illustrated or licensed only, no real people or brand logos)
        <input name="imageUrl" defaultValue={demo?.imageUrl} placeholder="https://… or /demo/…" className={input} />
      </label>
      <div className="flex gap-3 sm:col-span-2">
        <button type="submit" className="btn-primary">
          {demo ? "Save" : "Add"}
        </button>
        <Link href="/admin/marketing/demo-accounts" className="btn-secondary">
          Cancel
        </Link>
      </div>
    </form>
  );
}

export default async function AdminMarketingDemoAccountsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const session = await requireAdminPage("marketing");
  const canEdit = hasPermission(session, "marketing.accounts");
  const params = await searchParams;
  const kind = params.kind === "business" || params.kind === "influencer" ? params.kind : "";
  const status = params.status === "archived" || params.status === "active" ? params.status : "";
  const [settings, rows, all] = await Promise.all([
    getIntakeSettings(),
    listDemoProfiles({ kind, status, specialty: params.field || undefined, country: params.country || undefined, q: (params.q ?? "").trim() || undefined }).catch(() => []),
    listDemoProfiles({}).catch(() => []),
  ]);
  const editing = params.edit ? all.find((row) => row.id === params.edit) : undefined;
  const tryKind = params.tryKind === "business" ? "business" : "influencer";
  const tried = params.tryField
    ? possibleCollaborations(
        { key: "admin-preview", kind: tryKind, displayName: "You", specialties: [params.tryField], country: params.tryCountry || "US", socials: tryKind === "influencer" ? [{ platform: "INSTAGRAM", followers: 5000 }] : [] },
        all,
        { limit: 6 },
      )
    : null;
  const influencers = all.filter((row) => row.kind === "influencer" && row.status === "active").length;
  const businesses = all.filter((row) => row.kind === "business" && row.status === "active").length;
  const builtIn = builtInDemoProfiles();
  const builtInInfluencers = builtIn.filter((row) => row.kind === "influencer").length;
  const builtInBusinesses = builtIn.filter((row) => row.kind === "business").length;
  return (
    <div className="max-w-6xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Demo accounts</h1>
        <p className="mt-1 text-sm text-muted">
          Example influencers and businesses shown under &ldquo;Possible collaborations&rdquo; on the collaboration pages, paired with the
          visitor by the main pairing engine. They are not members: no profile page, no verified mark, no badge, and their _demo handles
          are never linked. They stay until archived or deleted here. {influencers} influencers and {businesses} businesses are active.
        </p>
        <p className="mt-2 text-sm">
          Shown on the pages:{" "}
          <span className={settings.demoAccountsEnabled ? "font-semibold text-[#146C3A]" : "font-semibold text-[#9A5B00]"}>
            {settings.demoAccountsEnabled ? "on" : "off"}
          </span>{" "}
          <Link href="/admin/marketing/settings" className="text-violet underline">
            Change in Marketing settings
          </Link>
        </p>
      </div>
      {params.done ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">{params.done}</p> : null}
      {params.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{params.error}</p> : null}

      {canEdit ? (
        <div className="flex flex-wrap gap-3">
          <form action={actionLoadDemoSeed}>
            <button type="submit" className="btn-primary">
              Load built-in set ({builtInInfluencers} influencers, {builtInBusinesses} businesses)
            </button>
          </form>
          <Link href="/admin/marketing/demo-accounts?add=1" className="btn-secondary">
            Add a demo account
          </Link>
        </div>
      ) : null}
      {canEdit && (editing || params.add) ? <DemoForm demo={editing} /> : null}

      <section className="card-surface space-y-3 p-5">
        <h2 className="font-semibold text-indigo">Try a pairing</h2>
        <p className="text-sm text-muted">See what a visitor would get, using all active demos (even while the pages switch is off). Nothing is saved.</p>
        <form className="flex flex-wrap items-end gap-3 text-sm">
          <label>
            Visitor
            <select name="tryKind" defaultValue={tryKind} className="mt-1 block rounded-lg border border-border px-3 py-2">
              <option value="influencer">Influencer</option>
              <option value="business">Business</option>
            </select>
          </label>
          <label>
            Field
            <select name="tryField" defaultValue={params.tryField ?? "beauty"} className="mt-1 block rounded-lg border border-border px-3 py-2">
              {SPECIALTY_TAXONOMY.map((row) => (
                <option key={row.slug} value={row.slug}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Country
            <select name="tryCountry" defaultValue={params.tryCountry ?? "US"} className="mt-1 block rounded-lg border border-border px-3 py-2">
              {COUNTRIES.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn-secondary">
            Show
          </button>
        </form>
        {tried ? (
          <div className="space-y-3 rounded-2xl bg-[#F7F5FF] p-4">
            <div>
              <h3 className="font-display text-lg font-bold text-indigo">{tried.title}</h3>
              <p className="text-sm text-muted">{tried.line}</p>
            </div>
            {tried.influencers.length ? (
              <>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Influencers</p>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {tried.influencers.map((partner) => (
                    <PartnerCard key={partner.id} partner={partner} />
                  ))}
                </ul>
              </>
            ) : null}
            {tried.businesses.length ? (
              <>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Businesses</p>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {tried.businesses.map((partner) => (
                    <PartnerCard key={partner.id} partner={partner} />
                  ))}
                </ul>
              </>
            ) : null}
            {!tried.influencers.length && !tried.businesses.length ? <p className="text-sm text-muted">No active demo fits this visitor.</p> : null}
          </div>
        ) : null}
      </section>

      <form className="flex flex-wrap items-end gap-3 text-sm">
        <label>
          Search
          <input name="q" defaultValue={params.q} placeholder="Name or handle" className="mt-1 block rounded-lg border border-border px-3 py-2" />
        </label>
        <label>
          Kind
          <select name="kind" defaultValue={kind} className="mt-1 block rounded-lg border border-border px-3 py-2">
            <option value="">All</option>
            <option value="influencer">Influencers</option>
            <option value="business">Businesses</option>
          </select>
        </label>
        <label>
          Field
          <select name="field" defaultValue={params.field ?? ""} className="mt-1 block rounded-lg border border-border px-3 py-2">
            <option value="">All</option>
            {SPECIALTY_TAXONOMY.map((row) => (
              <option key={row.slug} value={row.slug}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select name="status" defaultValue={status} className="mt-1 block rounded-lg border border-border px-3 py-2">
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        <button type="submit" className="btn-secondary">
          Filter
        </button>
      </form>

      <div className="card-surface overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="px-4 py-3">Account</th>
              <th className="px-4 py-3">Kind</th>
              <th className="px-4 py-3">Fields</th>
              <th className="px-4 py-3">Place</th>
              <th className="px-4 py-3">Followers or budget</th>
              <th className="px-4 py-3">Status</th>
              {canEdit ? <th className="px-4 py-3">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-border align-top">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={demoImage(row)} alt="" width={36} height={36} className="h-9 w-9 rounded-full" />
                    <div>
                      <div className="font-semibold text-indigo">{row.displayName}</div>
                      <div className="text-xs text-muted">@{row.handle}</div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">{row.kind === "business" ? "Business" : "Influencer"}</td>
                <td className="px-4 py-3">{row.specialties.map(specialtyLabel).join(", ")}</td>
                <td className="px-4 py-3">{place(row)}</td>
                <td className="px-4 py-3">
                  {row.kind === "business"
                    ? row.budgetMax
                      ? `$${row.budgetMin.toLocaleString("en-US")} to $${row.budgetMax.toLocaleString("en-US")}`
                      : "Not set"
                    : formatFollowers(row.socials.reduce((sum, social) => sum + social.followers, 0))}
                </td>
                <td className="px-4 py-3">{row.status === "active" ? "Active" : "Archived"}</td>
                {canEdit ? (
                  <td className="space-y-2 px-4 py-3">
                    <Link href={`/admin/marketing/demo-accounts?edit=${row.id}`} className="block text-violet underline">
                      Edit
                    </Link>
                    <form action={actionSetDemoStatus}>
                      <input type="hidden" name="id" value={row.id} />
                      <input type="hidden" name="status" value={row.status === "active" ? "archived" : "active"} />
                      <button type="submit" className="text-violet underline">
                        {row.status === "active" ? "Archive" : "Make active"}
                      </button>
                    </form>
                    <form action={actionDeleteDemo} className="flex gap-1">
                      <input type="hidden" name="id" value={row.id} />
                      <input name="confirm" placeholder="delete" aria-label="Type delete to confirm" className="w-16 rounded border border-border px-1" />
                      <button type="submit" className="text-red-700 underline">
                        Delete
                      </button>
                    </form>
                  </td>
                ) : null}
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted">
                  No demo accounts. Load the built-in set to start.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
