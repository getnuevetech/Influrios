import Link from "next/link";
import { actionSaveCanonicalCountryRoute, actionSuspendUnreadyRoutes } from "@/app/admin/payment-settings/actions";
import { actionSetDefaultBackupGateway } from "@/app/admin/gateways/actions";
import {
  actionCreateCorridor,
  actionDeleteCorridorGroup,
  actionSaveCorridorGroup,
  actionSavePayoutFallback,
  actionRemoveCountryFromLive,
  actionToggleCorridor,
} from "@/app/admin/corridors/actions";
import { LaunchControlsPanel } from "@/app/admin/payment-settings/launch-controls-panel";
import { ResetCountriesPanel } from "@/app/admin/payment-settings/reset-countries-panel";
import { paymentSettingsHref, paymentSettingsParams } from "@/app/admin/payment-settings/owner";
import { requireAnyAdminModule } from "@/app/admin/guard";
import { AdminCollapse } from "@/components/admin-collapse";
import { hasPermission } from "@/lib/admin-auth";
import { catalogMinorDigits } from "@/lib/canonical-country-route";
import { listCorridorGroups, payoutMethodOptions } from "@/lib/collab-control-plane";
import { storedPayoutMethodList } from "@/lib/corridor-checkout";
import {
  corridorCountries,
  corridorCountryByCode,
  corridorCountryLabel,
  corridorCurrencyOptions,
  countriesAvailableForCorridor,
} from "@/lib/corridor-countries";
import { prisma } from "@/lib/db";
import { kycRoutesByCountry, type KycRoute } from "@/lib/kyc-routing";
import { decidePaymentRoute } from "@/lib/payment-route";
import { loadPayoutFallbackCurrency } from "@/lib/payout-readiness";
import { loadGatewayFacts } from "@/lib/payment-flow-facts";
import { chainMissing, PAYMENT_FLOW_LABELS, PAYMENT_FLOWS } from "@/lib/payment-flows";
import { launchStatusFromRoute } from "@/lib/launch-countries";
import { countryLegalMap, legalHoldReason } from "@/lib/country-legal";
import { BLOCKED_GROUP_NAME, isBlockedGroupName, pickGateway, recentBlockedPayments } from "@/lib/payment-gateway-resolver";
import { getDefaultBackupGateway, listProviders } from "@/lib/providers";
import { loadRouteReadinessContext, routeMissing } from "@/lib/route-readiness";

const selectClass = "mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-sm font-normal text-indigo";
const labelClass = "block text-xs font-semibold text-muted";

type Gateway = { code: string; name: string };

function GatewaySelect({
  gateways,
  value,
  blankLabel,
}: {
  gateways: Gateway[];
  value: string;
  blankLabel: string;
}) {
  const known = gateways.some((row) => row.code === value);
  return (
    <select name="gatewayCode" defaultValue={value} className={selectClass} aria-label="Gateway">
      <option value="">{blankLabel}</option>
      {value && !known ? <option value={value}>{value}</option> : null}
      {gateways.map((row) => (
        <option key={row.code} value={row.code}>
          {row.name}
        </option>
      ))}
    </select>
  );
}

function PayoutMethodBoxes({ selected }: { selected: string[] }) {
  return (
    <fieldset>
      <legend className={labelClass}>Payout methods influencers can choose</legend>
      <div className="mt-2 flex flex-wrap gap-3">
        {payoutMethodOptions().map((method) => (
          <label key={method.method} className="flex items-center gap-2 text-xs text-indigo">
            <input type="checkbox" name="payoutMethod" value={method.method} defaultChecked={selected.includes(method.method)} />
            {method.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function kycLabel(route: KycRoute | undefined) {
  if (!route) return "Identity checks by document upload.";
  return route.reason;
}

export async function CountryRoutesPanel({
  searchParams,
  canAddCountry = false,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  canAddCountry?: boolean;
}) {
  const session = await requireAnyAdminModule(["gateways", "collab_finance", "marketplace"]);
  const canEdit = hasPermission(session, "collab_finance.manage");
  const params = paymentSettingsParams(await searchParams);
  const [corridors, jurisdictions, groups, gatewayRows, fallbackCurrency, kycRoutes, readiness, defaultGateway, facts, blockedPayments] = await Promise.all([
    prisma.countryActivationCorridor.findMany({ orderBy: { countryCode: "asc" } }),
    prisma.collaborationJurisdiction.findMany(),
    listCorridorGroups().catch(() => []),
    listProviders("payment").catch(() => []),
    loadPayoutFallbackCurrency().catch(() => "USD"),
    kycRoutesByCountry().catch(() => new Map<string, KycRoute>()),
    loadRouteReadinessContext(),
    getDefaultBackupGateway().catch(() => null),
    loadGatewayFacts().catch(() => new Map()),
    recentBlockedPayments(8).catch(() => []),
  ]);
  const legalBy = await countryLegalMap();
  const canSetDefault = hasPermission(session, "gateways.edit");
  const defaultGaps = PAYMENT_FLOWS.map((flow) => ({
    flow,
    missing: defaultGateway ? chainMissing(facts.get(defaultGateway.code), flow) : [],
  }));
  const gateways: Gateway[] = gatewayRows.map((row) => ({ code: row.code, name: row.name }));
  const gatewayName = (code: string | null | undefined) =>
    code ? gateways.find((row) => row.code === code.toLowerCase())?.name ?? code : null;
  const jurisdictionBy = new Map(jurisdictions.map((row) => [row.code, row]));
  const groupBy = new Map(groups.flatMap((group) => group.members.map((member) => [member.countryCode, group] as const)));

  const rows = corridors.map((corridor) => {
    const jurisdiction = jurisdictionBy.get(corridor.countryCode);
    const decision = decidePaymentRoute({
      countryCode: corridor.countryCode,
      corridorActive: corridor.active,
      corridorCurrency: corridor.currency,
      corridorCollectionProvider: corridor.collectionProviderCode,
      corridorPayoutMethods: storedPayoutMethodList(corridor.payoutMethodsJson),
      jurisdictionCurrency: jurisdiction?.currency,
      jurisdictionMinorDigits: jurisdiction?.minorDigits,
      jurisdictionHoldingProvider: jurisdiction?.providerCode,
      jurisdictionProtectedPayments: jurisdiction?.protectedPaymentsEnabled,
      gatewayProvider: corridor.collectionProviderCode,
      gatewayActive: Boolean(corridor.collectionProviderCode),
    });
    const missing = routeMissing(
      {
        countryCode: corridor.countryCode,
        blockedReason: decision.blockedReason,
        collectionProvider: decision.collectionProvider,
        holdingProvider: jurisdiction?.providerCode ?? null,
        payoutGatewayActive: Boolean(corridor.collectionProviderCode),
      },
      readiness,
    );
    const group = groupBy.get(corridor.countryCode) ?? null;
    const blocked = isBlockedGroupName(group?.name);
    const candidates = [
      ...(corridor.collectionProviderCode
        ? [{ code: corridor.collectionProviderCode, source: (corridor.gatewaySource === "group" ? "group" : "country") as "group" | "country" }]
        : []),
      ...(defaultGateway && !blocked ? [{ code: defaultGateway.code, source: "default" as const }] : []),
    ];
    const dealChoice = pickGateway({ candidates, facts, flow: "DEAL", countryName: corridor.countryCode });
    // Live: route on with a gateway, not Blocked, and legal review Approved (Admin -> Legal -> Countries).
    // Everything else is Coming soon and takes no money.
    const legal = legalBy.get(corridor.countryCode) ?? null;
    const legalHold = legalHoldReason(legal ?? { status: "PENDING", effectiveFrom: null, effectiveTo: null });
    const launch = launchStatusFromRoute({ active: corridor.active, gatewayCode: corridor.collectionProviderCode, blocked, legalApproved: legalHold === null });
    return { corridor, jurisdiction, decision, missing, group, blocked, dealChoice, launch, legal, legalHold };
  });
  const liveRows = rows.filter((row) => row.launch === "live");
  // Ready on routes but held back by legal review: only Legal can let these go Live.
  const heldByLegal = rows.filter((row) => row.corridor.active && row.corridor.collectionProviderCode && !row.blocked && row.legalHold);
  const soonRows = rows.filter((row) => row.launch !== "live");
  // Only Live countries take money, so only they can be "missing" a gateway or account.
  const noGateway = rows.filter((row) => row.launch === "live" && row.corridor.active && !row.blocked && !row.dealChoice.ok);
  const unready = rows.filter((row) => row.launch === "live" && row.corridor.active && !row.decision.blockedReason && row.missing.length > 0);
  const editCode = (params.route ?? "").toUpperCase();
  const editing = rows.find((row) => row.corridor.countryCode === editCode) ?? null;
  const available = countriesAvailableForCorridor(liveRows.map((row) => row.corridor.countryCode));
  const allCountries = corridorCountries();

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-indigo">Country routes</h2>
          <p className="mt-2 max-w-3xl text-sm text-muted">
            Each country collects, holds and pays out through one gateway, using that gateway&apos;s main account and its
            Subscription, Operations and Tax accounts. Give a gateway to a group of countries, and set a single country
            only when it differs from its group. A deal keeps the gateway it was funded on.
          </p>
        </div>
        {canAddCountry ? (
          <a href="#add-country-route" className="rounded-full bg-[#5836D6] px-4 py-2 text-sm font-bold text-white">
            Add country route
          </a>
        ) : null}
      </div>

      {params.error ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{params.error}</p>
      ) : null}
      {params.saved ? (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          Saved {params.saved}.
        </p>
      ) : null}

      <section id="default-gateway" className="rounded-2xl border border-[#E4EBFF] bg-white p-4">
        <h3 className="font-display text-lg font-bold text-indigo">Default gateway</h3>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Takes a new payment when a country has no gateway, or when its gateway can&apos;t take that kind of payment
          (off, a key missing, or one of its accounts not set). Countries in a group named &quot;{BLOCKED_GROUP_NAME}&quot; never use
          it. Money already collected stays on the gateway that collected it. With no default, those payments are
          refused and listed below.
        </p>
        {canSetDefault ? (
          <form action={actionSetDefaultBackupGateway} className="mt-3 flex flex-wrap items-end gap-3">
            <input type="hidden" name="returnTo" value="routes" />
            <label className={labelClass}>
              Default gateway
              <select name="providerId" defaultValue={defaultGateway?.id ?? ""} className={selectClass} aria-label="Default gateway">
                <option value="">No default (refuse instead)</option>
                {gatewayRows.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="btn-secondary !px-4 !py-2 text-xs">
              Save default
            </button>
          </form>
        ) : (
          <p className="mt-3 text-sm font-semibold text-indigo">{defaultGateway ? defaultGateway.name : "No default gateway."}</p>
        )}
        {defaultGateway ? (
          <ul className="mt-3 space-y-1 text-sm">
            {defaultGaps.map((row) => (
              <li key={row.flow} className={row.missing.length ? "text-amber-800" : "text-emerald-700"}>
                {PAYMENT_FLOW_LABELS[row.flow]}: {row.missing.length ? `can't take yet (${row.missing.join(", ")})` : "ready"}
              </li>
            ))}
          </ul>
        ) : null}
        {noGateway.length > 0 ? (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
            No gateway can take deal money in {noGateway.length} countr{noGateway.length === 1 ? "y" : "ies"} that{" "}
            {noGateway.length === 1 ? "is" : "are"} on:{" "}
            {noGateway
              .slice(0, 12)
              .map((row) => corridorCountryByCode(row.corridor.countryCode)?.name ?? row.corridor.countryCode)
              .join(", ")}
            {noGateway.length > 12 ? ", …" : ""}. Deals there are refused until a gateway is ready.
          </p>
        ) : null}
        {blockedPayments.length > 0 ? (
          <AdminCollapse title="Payments refused for no gateway" subtitle={`Latest ${blockedPayments.length}`}>
            <ul className="space-y-2 text-sm text-muted">
              {blockedPayments.map((row) => {
                const after = (row.after ?? {}) as { flow?: string; error?: string };
                return (
                  <li key={row.id}>
                    <span className="font-semibold text-indigo">
                      {corridorCountryByCode(row.objectId)?.name ?? row.objectId}
                    </span>{" "}
                    · {new Date(row.createdAt).toLocaleString()} · {after.error ?? after.flow ?? ""}
                  </li>
                );
              })}
            </ul>
          </AdminCollapse>
        ) : null}
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="font-display text-lg font-bold text-indigo">Country groups</h3>
          <p className="mt-1 text-sm text-muted">
            Every country in a group uses the group&apos;s gateway, unless the country has its own. A country belongs to
            one group. Adding a country here also adds it to Country routes, with its currency from the country list. Put
            countries that must take no payments in a group named &quot;{BLOCKED_GROUP_NAME}&quot; with no gateway.
          </p>
        </div>
        {groups.length === 0 ? <p className="text-sm text-muted">No groups yet.</p> : null}
        {groups.map((group) => {
          const codes = group.members.map((member) => member.countryCode);
          const names = codes.map((code) => corridorCountryByCode(code)?.name ?? code);
          return (
            <AdminCollapse
              key={group.id}
              title={`${group.name} · ${gatewayName(group.gatewayCode) ?? "no gateway"}`}
              subtitle={`${codes.length} countr${codes.length === 1 ? "y" : "ies"}${names.length ? `: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ", …" : ""}` : ""}`}
            >
              {canEdit ? (
                <>
                  <form action={actionSaveCorridorGroup} className="grid gap-3 sm:grid-cols-2">
                    <input type="hidden" name="id" value={group.id} />
                    <label className={labelClass}>
                      Group name
                      <input name="name" required defaultValue={group.name} className={selectClass} />
                    </label>
                    <label className={labelClass}>
                      Gateway
                      <GatewaySelect gateways={gateways} value={group.gatewayCode} blankLabel="No gateway" />
                    </label>
                    <label className={`${labelClass} sm:col-span-2`}>
                      Countries (hold Ctrl or ⌘ to choose several)
                      <select name="countryCode" multiple required size={10} defaultValue={codes} className={selectClass} aria-label="Countries">
                        {allCountries.map((country) => (
                          <option key={country.code} value={country.code}>
                            {corridorCountryLabel(country)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button type="submit" className="btn-primary w-fit !px-4 !py-2 text-xs">
                      Save group
                    </button>
                  </form>
                  <form action={actionDeleteCorridorGroup} className="mt-3">
                    <input type="hidden" name="id" value={group.id} />
                    <button type="submit" className="text-xs font-semibold text-amber-800 hover:underline">
                      Remove group (its countries lose the group&apos;s gateway)
                    </button>
                  </form>
                </>
              ) : (
                <p className="text-sm text-muted">{names.join(", ")}</p>
              )}
            </AdminCollapse>
          );
        })}
        {canEdit ? (
          <AdminCollapse title="Add a group" subtitle="Name, gateway and countries">
            <form action={actionSaveCorridorGroup} className="grid gap-3 sm:grid-cols-2">
              <label className={labelClass}>
                Group name
                <input name="name" required placeholder="West Africa" className={selectClass} />
              </label>
              <label className={labelClass}>
                Gateway
                <GatewaySelect gateways={gateways} value="" blankLabel="No gateway" />
              </label>
              <label className={`${labelClass} sm:col-span-2`}>
                Countries (hold Ctrl or ⌘ to choose several)
                <select name="countryCode" multiple required size={10} className={selectClass} aria-label="Countries">
                  {allCountries.map((country) => (
                    <option key={country.code} value={country.code}>
                      {corridorCountryLabel(country)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="btn-primary w-fit !px-4 !py-2 text-xs">
                Create group
              </button>
            </form>
          </AdminCollapse>
        ) : null}
      </section>

      <section className="overflow-x-auto rounded-2xl border border-[#E4EBFF] bg-white">
        <div className="border-b border-[#E4EBFF] px-4 py-3">
          <h3 className="font-display text-lg font-bold text-indigo">Live countries</h3>
          <p className="mt-1 text-sm text-muted">
            A country is live when its route is on, it has a gateway (its own or its group&apos;s) and its legal review is Approved on{" "}
            <Link href="/admin/legal?tab=countries" className="font-semibold text-violet hover:underline">
              Legal → Countries
            </Link>
            . Only live countries can sign up and pay. Every other country is Coming soon: its visitors see the waitlist message.
          </p>
        </div>
        {heldByLegal.length > 0 ? (
          <div className="border-b border-[#E4EBFF] bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Ready here but held back by legal review:{" "}
            {heldByLegal.map((row) => `${corridorCountryByCode(row.corridor.countryCode)?.name ?? row.corridor.countryCode} (${row.legalHold})`).join(", ")}.{" "}
            <Link href="/admin/legal?tab=countries" className="font-semibold underline">
              Review them in Legal
            </Link>
          </div>
        ) : null}
        {unready.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4EBFF] bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <span>
              {unready.length} countr{unready.length === 1 ? "y is" : "ies are"} on but can&apos;t complete a deal yet.
            </span>
            {canEdit ? (
              <form action={actionSuspendUnreadyRoutes}>
                <button type="submit" className="btn-secondary !py-1.5 text-xs">
                  Turn those countries off
                </button>
              </form>
            ) : null}
          </div>
        ) : null}
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="border-b border-[#E4EBFF] text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-3">Country</th>
              <th className="px-4 py-3">Group</th>
              <th className="px-4 py-3">Gateway</th>
              <th className="px-4 py-3">Currency</th>
              <th className="px-4 py-3">Can complete a deal</th>
              <th className="px-4 py-3" title="Set on Legal → Countries; read only here.">Legal</th>
              <th className="px-4 py-3" title="Turning a country off moves it to Coming soon: no sign-ups or payments.">Route</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {liveRows.map(({ corridor, decision, missing, group, blocked, dealChoice, legal }) => (
              <tr key={corridor.countryCode} className="border-b border-[#E4EBFF] align-top last:border-0">
                <td className="px-4 py-3 font-semibold text-indigo">
                  {corridorCountryByCode(corridor.countryCode)?.name ?? corridor.countryCode}
                  <span className="block text-xs font-normal text-muted">{corridor.countryCode}</span>
                </td>
                <td className="px-4 py-3">{group?.name ?? <span className="text-muted">—</span>}</td>
                <td className="px-4 py-3">
                  {gatewayName(corridor.collectionProviderCode) ?? <span className="text-muted">None</span>}
                  <span className="block text-xs text-muted">
                    {corridor.gatewaySource === "country" ? "This country's own" : corridor.gatewaySource === "group" ? "From its group" : ""}
                  </span>
                  {blocked ? (
                    <span className="block text-xs font-semibold text-amber-800">Blocked: no default</span>
                  ) : dealChoice.ok && dealChoice.source === "default" ? (
                    <span className="block text-xs font-semibold text-violet">Deals use the default ({dealChoice.name})</span>
                  ) : null}
                </td>
                <td className="px-4 py-3">{decision.currency ?? "—"}</td>
                <td className="px-4 py-3 text-xs">
                  {decision.blockedReason && corridor.collectionProviderCode ? (
                    <span className="text-amber-800">{decision.blockedReason}</span>
                  ) : !corridor.collectionProviderCode ? (
                    <span className="text-muted">No gateway</span>
                  ) : missing.length === 0 ? (
                    <span className="font-semibold text-emerald-700">Ready</span>
                  ) : (
                    <span className="text-amber-800">{missing.join("; ")}</span>
                  )}
                </td>
                <td className="px-4 py-3 text-xs">
                  <span className="font-semibold text-emerald-700">Approved</span>
                  {legal?.effectiveTo ? <span className="block text-muted">until {legal.effectiveTo.toISOString().slice(0, 10)}</span> : null}
                </td>
                <td className="px-4 py-3">
                  {canEdit ? (
                    <form action={actionToggleCorridor}>
                      <input type="hidden" name="countryCode" value={corridor.countryCode} />
                      <input type="hidden" name="active" value="0" />
                      <button type="submit" className="text-xs font-semibold text-violet hover:underline" aria-label={`Turn ${corridor.countryCode} off`}>
                        Turn off
                      </button>
                    </form>
                  ) : corridor.active ? (
                    "On"
                  ) : (
                    "Off"
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex items-center justify-end gap-3">
                    <Link
                      href={`${paymentSettingsHref("routes", { route: corridor.countryCode })}#edit-country`}
                      className="text-xs font-semibold text-violet hover:underline"
                    >
                      Edit
                    </Link>
                    {canEdit ? (
                      <form action={actionRemoveCountryFromLive}>
                        <input type="hidden" name="countryCode" value={corridor.countryCode} />
                        <button
                          type="submit"
                          className="text-xs font-semibold text-rose-700 hover:underline"
                          aria-label={`Remove ${corridor.countryCode} from the live list`}
                          title="Takes the country out of its group, clears its gateway and turns its route off. Its settings and history stay."
                        >
                          Remove
                        </button>
                      </form>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
            {liveRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-muted">
                  No live countries yet. Give a country a gateway (or put it in a group with one) and turn its route on.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        {soonRows.length > 0 ? (
          <div className="border-t border-[#E4EBFF] px-4 py-3">
            <AdminCollapse title="Coming soon" subtitle={`${soonRows.length} countr${soonRows.length === 1 ? "y" : "ies"}: route off, no gateway, Blocked, or legal review not Approved`}>
              <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
                {soonRows.map(({ corridor, blocked }) => (
                  <li key={corridor.countryCode} className="flex items-center justify-between gap-2">
                    <span>
                      {corridorCountryByCode(corridor.countryCode)?.name ?? corridor.countryCode}{" "}
                      <span className="text-xs text-muted">
                        {blocked ? "Blocked" : !corridor.collectionProviderCode ? "no gateway" : !corridor.active ? "route off" : "legal review"}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      {canEdit && !blocked && corridor.collectionProviderCode && !corridor.active ? (
                        <form action={actionToggleCorridor}>
                          <input type="hidden" name="countryCode" value={corridor.countryCode} />
                          <input type="hidden" name="active" value="1" />
                          <button type="submit" className="text-xs font-semibold text-violet hover:underline" aria-label={`Turn ${corridor.countryCode} on`}>
                            Turn on
                          </button>
                        </form>
                      ) : null}
                      <Link
                        href={`${paymentSettingsHref("routes", { route: corridor.countryCode })}#edit-country`}
                        className="text-xs font-semibold text-violet hover:underline"
                      >
                        Edit
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
            </AdminCollapse>
          </div>
        ) : null}
      </section>

      {editing ? (
        <section id="edit-country" className="scroll-mt-24 rounded-2xl border border-[#E4EBFF] bg-white p-4">
          <h3 className="font-display text-lg font-bold text-indigo">
            {corridorCountryByCode(editing.corridor.countryCode)?.name ?? editing.corridor.countryCode}
          </h3>
          <p className="mt-1 text-xs text-muted">{kycLabel(kycRoutes.get(editing.corridor.countryCode))}</p>
          {canEdit ? (
            <form action={actionSaveCanonicalCountryRoute} className="mt-3 grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="countryCode" value={editing.corridor.countryCode} />
              <label className={labelClass}>
                Gateway
                <GatewaySelect
                  gateways={gateways}
                  value={editing.corridor.gatewaySource === "country" ? editing.corridor.collectionProviderCode ?? "" : ""}
                  blankLabel={
                    editing.group
                      ? `Use the group's (${gatewayName(editing.group.gatewayCode) ?? "none"})`
                      : "None"
                  }
                />
              </label>
              <label className={labelClass}>
                Notes
                <input name="notes" defaultValue={editing.corridor.notes} className={selectClass} />
              </label>
              <div className="sm:col-span-2">
                <PayoutMethodBoxes selected={storedPayoutMethodList(editing.corridor.payoutMethodsJson)} />
              </div>
              <details className="sm:col-span-2 rounded-xl border border-[#E4EBFF] p-3">
                <summary className="cursor-pointer text-xs font-semibold text-indigo">
                  Currency: {editing.corridor.currency}, {editing.jurisdiction?.minorDigits ?? catalogMinorDigits(editing.corridor.currency)} decimals. Change only if it differs from the country list.
                </summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className={labelClass}>
                    Currency
                    <select name="currency" defaultValue={editing.corridor.currency} className={selectClass}>
                      {corridorCurrencyOptions(editing.corridor.currency).map((currency) => (
                        <option key={currency} value={currency}>
                          {currency}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={labelClass}>
                    Decimals (blank: from the currency)
                    <input name="minorDigits" inputMode="numeric" placeholder="Automatic" className={selectClass} />
                  </label>
                </div>
              </details>
              <div className="flex gap-3 sm:col-span-2">
                <button type="submit" className="btn-primary !px-4 !py-2 text-sm">
                  Save {editing.corridor.countryCode}
                </button>
                <Link href={paymentSettingsHref("routes")} className="btn-secondary !px-4 !py-2 text-sm">
                  Close
                </Link>
              </div>
            </form>
          ) : (
            <p className="mt-3 text-xs text-muted">Country edits need the collaboration finance permission.</p>
          )}
        </section>
      ) : null}

      {canEdit ? (
        <section id="add-country-route" className="scroll-mt-24 rounded-2xl border border-[#E4EBFF] bg-white p-4">
          <h3 className="font-display text-lg font-bold text-indigo">Add a single country</h3>
          <p className="mt-1 text-sm text-muted">
            Any country that is not Live yet, including one under Coming soon. Pick its own gateway, or leave it blank to use its group&apos;s. The currency comes from the country list.
          </p>
          {available.length > 0 ? (
            <form action={actionCreateCorridor} className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className={labelClass}>
                Country
                <select name="countryCode" required defaultValue="" className={selectClass}>
                  <option value="" disabled>
                    Choose a country
                  </option>
                  {available.map((country) => (
                    <option key={country.code} value={country.code}>
                      {corridorCountryLabel(country)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                Gateway
                <GatewaySelect gateways={gateways} value="" blankLabel="None for now" />
              </label>
              <div className="sm:col-span-2">
                <PayoutMethodBoxes selected={["local_bank"]} />
              </div>
              <button type="submit" className="btn-primary w-fit !px-4 !py-2 text-xs">
                Add country
              </button>
            </form>
          ) : (
            <p className="mt-3 text-sm text-muted">Every country in the list is already live.</p>
          )}
        </section>
      ) : null}

      <div className="space-y-3">
        <AdminCollapse title="Payout currency when a country has none" subtitle={fallbackCurrency}>
          <p className="text-sm text-muted">
            A new influencer payout profile in a country that isn&apos;t added here stores this currency.
          </p>
          {canEdit ? (
            <form action={actionSavePayoutFallback} className="mt-3 flex flex-wrap items-end gap-3">
              <label className={labelClass}>
                Currency
                <select name="payoutFallbackCurrency" defaultValue={fallbackCurrency} className={`${selectClass} w-28`}>
                  {corridorCurrencyOptions(fallbackCurrency).map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="btn-secondary !px-4 !py-2 text-xs">
                Save
              </button>
            </form>
          ) : null}
        </AdminCollapse>
        {canEdit ? <ResetCountriesPanel /> : null}
        <LaunchControlsPanel />
      </div>
    </div>
  );
}
