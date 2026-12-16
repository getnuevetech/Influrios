import { getAccountSession } from "@/lib/accounts";
import { rethrowIfNextDynamicError } from "@/lib/next-dynamic";
import { ENDED_ELSEWHERE_MESSAGE, SESSION_CHECK_SECONDS, oneDeviceAtATime } from "@/lib/session-policy";
import { SessionWatch } from "@/components/session-watch";

/** Mounted on every page: watches a signed-in member's session while one device at a time is on. */
export async function MemberSessionWatch() {
  try {
    const account = await getAccountSession();
    if (!account || !(await oneDeviceAtATime())) return null;
    return <SessionWatch kind="member" everySeconds={SESSION_CHECK_SECONDS} signInPath={`/login?error=${encodeURIComponent(ENDED_ELSEWHERE_MESSAGE)}`} />;
  } catch (error) {
    rethrowIfNextDynamicError(error);
    return null;
  }
}
