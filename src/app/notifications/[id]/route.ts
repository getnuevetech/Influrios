import { redirect } from "next/navigation";
import { markNoticeRead } from "@/lib/account-notices";
import { getAccountSession } from "@/lib/accounts";

export const dynamic = "force-dynamic";

/** Opens one notice for any member (influencer or business): marks it read, then goes to its item. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(`/notifications/${id}`)}`);
  const href = await markNoticeRead(account.id, id).catch(() => null);
  redirect(href || "/notifications");
}
