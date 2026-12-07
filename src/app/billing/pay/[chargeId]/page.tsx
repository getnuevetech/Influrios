import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";
import { payChargePage } from "@/lib/subscription-charges";

export const dynamic = "force-dynamic";

/** A subscriber's renewal link: opens the gateway's payment page for that period (no card is saved). */
export default async function PaySubscriptionPeriod({ params }: { params: Promise<{ chargeId: string }> }) {
  const { chargeId } = await params;
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(`/billing/pay/${chargeId}`)}`);
  const opened = await payChargePage({ chargeId, userId: account.id }).catch(() => ({ ok: false as const, error: "The payment page could not be opened. Try again shortly." }));
  if (opened.ok) redirect(opened.url);
  redirect(`/account?tab=billing&error=${encodeURIComponent(opened.error)}`);
}
