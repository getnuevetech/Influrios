import {
  actionCreateAirwallexRoleAccount,
  actionCreateStripeRoleAccount,
  actionFinishStripeRoleAccount,
  actionMoveWaitingTax,
  actionSavePlatformAccount,
} from "@/app/admin/payment-settings/actions";
import { verifyCollaborationCollectionAccess } from "@/lib/collaboration-collection-access";
import { prisma } from "@/lib/db";
import { maskAccountId, resolveSandboxDeploymentHost, stripeCapabilityStatus } from "@/lib/payment-account-routing";
import { listPlatformAccounts, PLATFORM_ROLE_LABELS, type PlatformRole } from "@/lib/platform-accounts";

const GATEWAYS = [
  { code: "stripe", name: "Stripe", placeholder: "acct_…", holding: "the Stripe platform balance." },
  { code: "airwallex", name: "Airwallex", placeholder: "Airwallex account id", holding: "the main Airwallex account." },
] as const;

const ROLE_HELP: Record<PlatformRole, string> = {
  COLLABORATION: "Receives collaboration payments; influencer payouts are paid from it. On Airwallex, the main account.",
  SUBSCRIPTION: "Receives subscription payments.",
  TAX: "Receives the tax on every transaction, moved as its own transfer.",
  OPERATIONS: "Receives Influrios's earned collaboration fees as each milestone is released.",
};

const PROOF_LABEL = {
  draft: "Draft",
  sandbox_proven: "Sandbox-proven",
  live_approved: "Live-approved",
} as const;

export async function AccountRolesPanel() {
  const deploymentHost = resolveSandboxDeploymentHost();
  const access = await verifyCollaborationCollectionAccess({
    originOrHost: deploymentHost,
    environment: "sandbox",
  });
  const status = stripeCapabilityStatus({
    secretPresent: Boolean(access.stripeKeyMode),
    probe: {
      allocatedFunds: access.allocatedFunds,
      treasury: access.treasury,
      status: access.probe.status,
    },
    collectionDecision: access,
    checkedAt: access.checkedAt,
  });
  const platformAccounts = await listPlatformAccounts().catch(() => []);
  const { loadAirwallexConfig } = await import("@/lib/providers/airwallex-config");
  const airwallex = await loadAirwallexConfig().catch(() => null);
  const airwallexBalances = airwallex
    ? await import("@/lib/providers/airwallex-runtime").then((mod) => mod.airwallexWalletBalances()).catch(() => null)
    : null;
  const money = (cents: number, currency: string) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 10 ** (new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2));
  const savedAccount = (gateway: string, role: PlatformRole) =>
    platformAccounts.find((row) => row.gateway === gateway && row.role === role)?.externalAccountId ?? "";
  const { stripeRoleAccountState } = await import("@/lib/stripe-admin");
  const stripeStates = Object.fromEntries(
    await Promise.all(
      (["SUBSCRIPTION", "TAX", "OPERATIONS"] as const).map(async (role) => {
        const id = savedAccount("stripe", role);
        return [role, id ? await stripeRoleAccountState(id).catch(() => "unreadable" as const) : "missing"] as const;
      }),
    ),
  ) as Record<"SUBSCRIPTION" | "TAX" | "OPERATIONS", "active" | "setup_needed" | "unreadable" | "missing">;
  const { dealTaxOwing } = await import("@/lib/tax-transfers");
  const stripeTaxWaiting = (await dealTaxOwing().catch(() => [])).filter((row) => row.gateway === "stripe");
  // Each gateway stays folded unless something on it needs admin.
  const roleList = ["SUBSCRIPTION", "TAX", "OPERATIONS"] as const;
  const attention: Record<string, string[]> = {
    stripe: [
      ...roleList.filter((role) => stripeStates[role as "SUBSCRIPTION"] === "missing").map((role) => `${PLATFORM_ROLE_LABELS[role]} account not set`),
      ...roleList.filter((role) => stripeStates[role as "SUBSCRIPTION"] === "setup_needed").map((role) => `${PLATFORM_ROLE_LABELS[role]} account setup not finished`),
      ...(stripeTaxWaiting.length ? ["tax waiting in the Collaboration account"] : []),
    ],
    airwallex: !airwallex
      ? []
      : [
          ...(airwallex.holdingAccountId ? [] : ["Collaboration account not set"]),
          ...roleList.filter((role) => !savedAccount("airwallex", role)).map((role) => `${PLATFORM_ROLE_LABELS[role]} account not set`),
          ...(airwallexBalances && !airwallexBalances.ok ? ["balances could not be read"] : []),
          ...(airwallexBalances?.ok ? airwallexBalances.wallets.filter((wallet) => wallet.error).map((wallet) => `${PLATFORM_ROLE_LABELS[wallet.role as PlatformRole] ?? wallet.role} account cannot be read`) : []),
        ],
  };
  const [connections, accounts, routes] = await Promise.all([
    prisma.providerConnection.findMany({ orderBy: { updatedAt: "desc" }, take: 40 }).catch(() => []),
    prisma.providerAccount.findMany({ orderBy: { updatedAt: "desc" }, take: 40, include: { connection: true } }).catch(() => []),
    prisma.paymentRouteVersion.findMany({ orderBy: [{ countryCode: "asc" }, { version: "desc" }], take: 40, include: { bindings: true } }).catch(() => []),
  ]);

  return (
    <section className="mx-auto max-w-5xl space-y-4">
      <div>
        <h2 className="font-display text-2xl font-bold text-indigo">Account roles</h2>
        <p className="mt-2 max-w-3xl text-sm text-muted">
          Subscription, Collaboration Funds, Operations, and the influencer recipient are responsibilities. A saved note does not prove Stripe access, and this screen does not move money.
        </p>
      </div>
      <div className="rounded-2xl border border-border bg-white p-5 text-sm">
        <h3 className="font-display text-lg font-bold text-indigo">How money moves</h3>
        <p className="mt-1 text-muted">
          The same structure on every gateway: the Collaboration account takes collaboration payments, the Subscription account takes subscriptions, Tax takes the tax on
          every transaction, and Operations takes earned fees.
        </p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
          <li>The business pays the full collaboration amount into the Collaboration account.</li>
          <li>Once the payment is confirmed, the deal&apos;s tax moves to the Tax account as its own transfer, with its details on the ledger.</li>
          <li>
            When a milestone is released, Stripe transfers the influencer&apos;s net amount for that milestone to their Stripe account,
            and transfers that milestone&apos;s platform fees to the Operations account below.
          </li>
          <li>Each transfer is tied to the original charge and is posted to the Contract ledger only after Stripe returns it.</li>
        </ol>
        <div className="mt-4 space-y-5">
          {GATEWAYS.map((gateway) => (
            <details key={gateway.code} open={(attention[gateway.code] ?? []).length > 0} className="group rounded-xl border border-border p-4">
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
                <span className="font-display text-base font-bold text-indigo">{gateway.name}</span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    gateway.code === "airwallex" && !airwallex
                      ? "bg-cloud text-muted"
                      : (attention[gateway.code] ?? []).length
                        ? "bg-amber-50 text-amber-900"
                        : "bg-emerald-50 text-emerald-800"
                  }`}
                >
                  {gateway.code === "airwallex" && !airwallex
                    ? "Not connected"
                    : (attention[gateway.code] ?? []).length
                      ? `Needs attention: ${(attention[gateway.code] ?? []).join("; ")}`
                      : "All set"}
                  <span className="ml-1 group-open:hidden">· Show</span>
                  <span className="ml-1 hidden group-open:inline">· Hide</span>
                </span>
              </summary>
              {gateway.code === "stripe" ? <p className="mt-2 text-xs text-muted">Collaboration account: {gateway.holding}</p> : null}
              <ul className="mt-3 space-y-3">
                {(gateway.code === "airwallex" ? (["COLLABORATION", "SUBSCRIPTION", "OPERATIONS", "TAX"] as const) : (["SUBSCRIPTION", "OPERATIONS", "TAX"] as const)).map((role) => {
                  const current = savedAccount(gateway.code, role) || (gateway.code === "airwallex" && role === "COLLABORATION" ? (airwallex?.holdingAccountId ?? "") : "");
                  return (
                    <li key={role}>
                      <p className="font-semibold text-indigo">
                        {PLATFORM_ROLE_LABELS[role]} account: {current ? maskAccountId(current) || current : "not set"}
                      </p>
                      <p className="text-xs text-muted">{ROLE_HELP[role]}</p>
                      <form action={actionSavePlatformAccount} className="mt-1.5 flex flex-wrap items-center gap-2">
                        <input type="hidden" name="gateway" value={gateway.code} />
                        <input type="hidden" name="role" value={role} />
                        <input
                          name="accountId"
                          defaultValue={current}
                          placeholder={gateway.placeholder}
                          aria-label={`${gateway.name} ${PLATFORM_ROLE_LABELS[role]} account id`}
                          className="w-64 rounded-lg border border-border px-3 py-2 text-sm"
                        />
                        <button type="submit" className="rounded-full bg-indigo px-4 py-2 text-xs font-bold text-white">
                          Save {PLATFORM_ROLE_LABELS[role]} account
                        </button>
                      </form>
                      {gateway.code === "stripe" && role !== "COLLABORATION" ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                          {stripeStates[role as "SUBSCRIPTION"] === "missing" ? (
                            <form action={actionCreateStripeRoleAccount}>
                              <input type="hidden" name="role" value={role} />
                              <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                                Create {PLATFORM_ROLE_LABELS[role]} account in Stripe
                              </button>
                            </form>
                          ) : stripeStates[role as "SUBSCRIPTION"] === "setup_needed" ? (
                            <>
                              <span className="font-semibold text-amber-800">Stripe still needs the Influrios details before this account can receive transfers.</span>
                              <form action={actionFinishStripeRoleAccount}>
                                <input type="hidden" name="role" value={role} />
                                <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">Finish setup in Stripe</button>
                              </form>
                            </>
                          ) : stripeStates[role as "SUBSCRIPTION"] === "active" ? (
                            <span className="font-semibold text-emerald-800">Receives transfers.</span>
                          ) : (
                            <span className="text-muted">Stripe status could not be read.</span>
                          )}
                        </div>
                      ) : null}
                      {gateway.code === "stripe" && role === "TAX" && stripeTaxWaiting.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                          <span>
                            Tax from {stripeTaxWaiting.length} deal{stripeTaxWaiting.length === 1 ? "" : "s"} is waiting in the Collaboration account (
                            {Object.entries(
                              stripeTaxWaiting.reduce<Record<string, number>>((sum, row) => ({ ...sum, [row.currency]: (sum[row.currency] ?? 0) + row.owedCents }), {}),
                            )
                              .map(([currency, cents]) => money(cents, currency))
                              .join(", ")}
                            ).
                          </span>
                          {stripeStates.TAX === "active" ? (
                            <form action={actionMoveWaitingTax}>
                              <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">Move waiting tax now</button>
                            </form>
                          ) : (
                            <span>It moves once the Tax account can receive transfers.</span>
                          )}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {gateway.code === "stripe" ? (
                <p className="mt-3 text-xs text-muted">
                  Each must be an Influrios-owned connected account in this Stripe platform; saving checks with Stripe that it exists. Without a
                  Tax account, tax stays in the Collaboration account and is retried every hour. Each paid plan invoice is split: the amount before tax goes to
                  the Subscription account and the tax to Tax. Subscriptions that already sent whole invoices to the Subscription account have only their tax pulled back to Tax.
                  The Stripe webhook needs the invoice.paid event; an hourly check covers the last three days either way.
                </p>
              ) : (
                <div className="mt-3 space-y-2 text-xs text-muted">
                  {!airwallex ? (
                    <p>Connect Airwallex on Providers first.</p>
                  ) : (
                    <>
                      {(["SUBSCRIPTION", "TAX", "OPERATIONS"] as const).some((role) => !savedAccount("airwallex", role)) ? (
                        <p>
                          Save the id of an account you already have in Airwallex (Settings → Entities → the account), or create one here: it is
                          opened under the Influrios legal entity
                          {airwallex.legalEntityId ? ` (${airwallex.legalEntityId})` : " (read from the main Airwallex account)"} with its own wallet.
                        </p>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        {(["SUBSCRIPTION", "TAX", "OPERATIONS"] as const)
                          .filter((role) => !savedAccount("airwallex", role))
                          .map((role) => (
                            <form key={role} action={actionCreateAirwallexRoleAccount}>
                              <input type="hidden" name="role" value={role} />
                              <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                                Create {PLATFORM_ROLE_LABELS[role]} account in Airwallex
                              </button>
                            </form>
                          ))}
                      </div>
                      {airwallexBalances?.ok ? (
                        <table className="mt-2 w-full text-left">
                          <thead>
                            <tr>
                              <th className="py-1 pr-3">Wallet</th>
                              <th className="py-1 pr-3">Available</th>
                              <th className="py-1 pr-3">Pending</th>
                              <th className="py-1">Reserved</th>
                            </tr>
                          </thead>
                          <tbody>
                            {airwallexBalances.wallets.map((wallet) =>
                              wallet.error ? (
                                <tr key={wallet.role} className="border-t border-border">
                                  <td className="py-1 pr-3 font-semibold text-indigo">{PLATFORM_ROLE_LABELS[wallet.role as PlatformRole] ?? wallet.role}</td>
                                  <td colSpan={3} className="py-1 text-amber-800">{wallet.error}</td>
                                </tr>
                              ) : wallet.balances.length === 0 ? (
                                <tr key={wallet.role} className="border-t border-border">
                                  <td className="py-1 pr-3 font-semibold text-indigo">{PLATFORM_ROLE_LABELS[wallet.role as PlatformRole] ?? wallet.role}</td>
                                  <td colSpan={3} className="py-1">No balance</td>
                                </tr>
                              ) : (
                                wallet.balances.map((balance) => (
                                  <tr key={`${wallet.role}-${balance.currency}`} className="border-t border-border">
                                    <td className="py-1 pr-3 font-semibold text-indigo">{PLATFORM_ROLE_LABELS[wallet.role as PlatformRole] ?? wallet.role}</td>
                                    <td className="py-1 pr-3">{money(balance.availableCents, balance.currency)}</td>
                                    <td className="py-1 pr-3">{money(balance.pendingCents, balance.currency)}</td>
                                    <td className="py-1">{money(balance.reservedCents, balance.currency)}</td>
                                  </tr>
                                ))
                              ),
                            )}
                          </tbody>
                        </table>
                      ) : airwallexBalances && !airwallexBalances.ok ? (
                        <p className="text-amber-800">Balances could not be read: {airwallexBalances.error}</p>
                      ) : null}
                    </>
                  )}
                </div>
              )}
            </details>
          ))}
        </div>
      </div>
      <div className="rounded-2xl border border-border bg-white p-5 text-sm">
        <p className="font-semibold text-indigo">Stripe capability check · {status.checkedAt}</p>
        <p className="mt-2">{status.reason}</p>
        <p className="mt-2">
          Environment: {access.environment}. Key mode: {access.stripeKeyMode ?? "none"}.
        </p>
        <p className="mt-2">
          Allocated funds: {status.allocatedFunds}. Treasury: {status.treasury}. New collaboration funding:{" "}
          {status.newCollaborationFunding}. Provider E2E complete: {String(status.providerE2eComplete)}.
        </p>
        {status.limitation ? <p className="mt-2 text-muted">{status.limitation}</p> : null}
        {access.probe.status === "failed" ? (
          <p className="mt-2 text-muted">Verification failed: {access.probe.reason}</p>
        ) : null}
        {status.simulation ? (
          <p className="mt-2 text-muted">
            Stripe test mode: deposits and transfers move sandbox money only. Only test accounts can fund until live keys and launch approvals are in place.
          </p>
        ) : null}
        <ul className="mt-3 space-y-2">
          {status.unproven.map((row) => (
            <li key={row.id}>
              <span className="font-semibold">{row.label}</span>: {row.status}. {row.note}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-muted">A sandbox checkbox does not prove these capabilities. Ordinary card checkout is not allocated-funds collection. Paid is recorded only after a confirmed bank payout.</p>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border bg-white">
        <table className="w-full min-w-[880px] text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Connection</th>
              <th className="px-4 py-3">Account</th>
              <th className="px-4 py-3">Parent</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Environment</th>
              <th className="px-4 py-3">Country / currency</th>
              <th className="px-4 py-3">Capability</th>
              <th className="px-4 py-3">Last verification</th>
            </tr>
          </thead>
          <tbody>
            {routes.flatMap((route) => route.bindings).length === 0 && accounts.length === 0 ? (
              <tr>
                <td className="px-4 py-4 text-muted" colSpan={9}>
                  No verified account is stored. New collaboration funding stays off until Stripe returns allocated funds or a Treasury financial account.
                </td>
              </tr>
            ) : (
              routes.flatMap((route) =>
                route.bindings.map((binding) => {
                  const account = accounts.find((row) => row.externalAccountId && row.externalAccountId === binding.providerAccountId);
                  const proof = PROOF_LABEL[route.proofState as keyof typeof PROOF_LABEL] ?? "Draft";
                  return (
                    <tr key={binding.id} className="border-t border-[#f0f3fa]">
                      <td className="px-4 py-3 font-semibold">{binding.role}</td>
                      <td className="px-4 py-3">{account?.connection.providerCode ?? route.providerCode}</td>
                      <td className="px-4 py-3">{maskAccountId(binding.providerAccountId) || "Unverified"}</td>
                      <td className="px-4 py-3">{maskAccountId(account?.parentPlatformId ?? "") || "—"}</td>
                      <td className="px-4 py-3">{account?.accountKind ?? "—"}</td>
                      <td className="px-4 py-3">{account?.environment ?? route.environment}</td>
                      <td className="px-4 py-3">{[account?.country, route.currency].filter(Boolean).join(" · ") || route.currency}</td>
                      <td className="px-4 py-3">{proof}</td>
                      <td className="px-4 py-3">{account?.verifiedAt ? account.verifiedAt.toISOString().slice(0, 10) : "Not verified"}</td>
                    </tr>
                  );
                }),
              )
            )}
          </tbody>
        </table>
      </div>
      {connections.length > 0 ? (
        <p className="text-sm text-muted">{connections.length} provider connection{connections.length === 1 ? "" : "s"} stored. Health is unknown until a retrieve succeeds.</p>
      ) : null}
    </section>
  );
}
