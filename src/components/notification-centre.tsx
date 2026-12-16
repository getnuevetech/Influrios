import Link from "next/link";
import { NoticeDialog } from "@/components/notice-dialog";
import { actionMarkAllNoticesRead } from "@/app/notifications/actions";
import { NoticesChanged } from "@/components/notification-bell";
import { listAccountNotices, markNoticeRead, unreadNoticeCount } from "@/lib/account-notices";
import { prisma } from "@/lib/db";
import { liveInvitationNotices, type LiveNotice } from "@/lib/notice-tasks";
import {
  PAYOUT_RETURNED_NOTE,
  noticeActor,
  noticeEventLabel,
  noticeKeepsWorkApproved,
  noticeMatchesFilter,
  noticeNeedsAction,
  type NoticeFilter,
} from "@/lib/notice-filters";

function when(value: Date) {
  const minutes = Math.round((Date.now() - value.getTime()) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "Yesterday" : `${days} days ago`;
}

export async function NotificationCentre({
  userId,
  basePath,
  filter,
  openId,
}: {
  userId: string;
  basePath: string;
  filter: NoticeFilter;
  openId?: string;
}) {
  const notices = await listAccountNotices(userId).catch(() => []);
  const open = openId ? notices.find((row) => row.id === openId) ?? null : null;
  const destination = open ? await markNoticeRead(userId, open.id).catch(() => open.href) : null;
  // The bell sits in the shared layout, which a ?open= navigation does not re-render: tell it the new count.
  const unreadAfterOpen = open && !open.readAt ? await unreadNoticeCount(userId) : null;
  const unreadCount = notices.filter((row) => !row.readAt && row.id !== open?.id).length;
  // Action required follows the live task (P1-AUD-01); history and read state are untouched.
  const creator = await prisma.creator.findFirst({ where: { userId }, select: { slug: true } }).catch(() => null);
  const live = await liveInvitationNotices(notices, creator?.slug ?? null).catch(() => new Map<string, LiveNotice>());
  const needsAction = (row: (typeof notices)[number]) => noticeNeedsAction(row.kind, row.title) && live.get(row.id)?.open !== false;
  // Invitation notices show the invitation's current state, never the text they were created with.
  const detailOf = (row: (typeof notices)[number]) => {
    const status = live.get(row.id)?.status;
    if (!status) return row.detail;
    const subject = row.detail.split(" · ")[0];
    return subject && subject !== row.detail ? `${subject} · Now: ${status}` : `Now: ${status}`;
  };
  const matches = (next: NoticeFilter, row: (typeof notices)[number]) =>
    next === "action" ? needsAction(row) : noticeMatchesFilter(next, row.kind, row.title);
  const rows = notices.filter((row) => matches(filter, row));
  const actionCount = notices.filter(needsAction).length;
  const count = (next: NoticeFilter) => notices.filter((row) => matches(next, row)).length;
  const href = (nextFilter: NoticeFilter, id?: string) => {
    const params = new URLSearchParams();
    if (nextFilter !== "all") params.set("filter", nextFilter);
    if (id) params.set("open", id);
    const query = params.toString();
    return query ? `${basePath}?${query}` : basePath;
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#1B1464]">Notification centre</h1>
        <p className="mt-1 text-sm text-[#667085]">
          Unread and action required are different. Opening a notice marks it read and does not complete the task.
        </p>
      </div>
      <div className="flex flex-wrap gap-2 text-sm font-semibold">
        <Link href={href("all")} className={`rounded-full px-3 py-1.5 ${filter === "all" ? "bg-[#F3EEFF] text-[#6D4AFF]" : "bg-white text-[#667085]"}`}>All ({notices.length})</Link>
        <Link href={href("action")} className={`rounded-full px-3 py-1.5 ${filter === "action" ? "bg-[#F3EEFF] text-[#6D4AFF]" : "bg-white text-[#667085]"}`}>Action required ({actionCount})</Link>
        <Link href={href("invitations")} className={`rounded-full px-3 py-1.5 ${filter === "invitations" ? "bg-[#F3EEFF] text-[#6D4AFF]" : "bg-white text-[#667085]"}`}>Invitations ({count("invitations")})</Link>
        <Link href={href("work")} className={`rounded-full px-3 py-1.5 ${filter === "work" ? "bg-[#F3EEFF] text-[#6D4AFF]" : "bg-white text-[#667085]"}`}>Work ({count("work")})</Link>
        <Link href={href("payments")} className={`rounded-full px-3 py-1.5 ${filter === "payments" ? "bg-[#F3EEFF] text-[#6D4AFF]" : "bg-white text-[#667085]"}`}>Payments ({count("payments")})</Link>
        {unreadCount > 0 ? (
          <form action={actionMarkAllNoticesRead} className="ml-auto">
            <input type="hidden" name="back" value={href(filter)} />
            <button type="submit" className="rounded-full bg-white px-3 py-1.5 text-[#6D4AFF] hover:bg-[#F3EEFF]">
              Mark all as read
            </button>
          </form>
        ) : null}
      </div>
      {unreadAfterOpen !== null ? <NoticesChanged key={open?.id} count={unreadAfterOpen} /> : null}
      {rows.length === 0 ? (
        <p className="rounded-2xl border border-[#E7ECF5] bg-white p-5 text-sm text-[#667085]">Nothing in this filter.</p>
      ) : (
        <ul className="divide-y divide-[#EEF2F7] rounded-2xl border border-[#E7ECF5] bg-white">
          {rows.map((row) => {
            const action = needsAction(row);
            const read = Boolean(row.readAt) || row.id === openId;
            return (
              <li key={row.id}>
                <Link href={href(filter, row.id)} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-[#F8F6FF]">
                  <span>
                    <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#98A2B3]">{noticeActor(row.kind, row.detail)}</span>
                    <span className="block text-sm font-semibold text-[#1B1464]">{row.title}</span>
                    <span className="text-xs text-[#667085]">{noticeEventLabel(row.kind, row.title)} · {detailOf(row)}</span>
                  </span>
                  <span className="text-right text-[11px] font-semibold">
                    <span className={`block ${read ? "text-[#98A2B3]" : "text-[#6D4AFF]"}`}>{read ? "Read" : "Unread"}</span>
                    <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 ${action ? "bg-amber-50 text-amber-800" : "bg-[#F4F6FB] text-[#667085]"}`}>
                      {noticeEventLabel(row.kind, row.title)}
                    </span>
                    <span className="mt-1 block font-normal text-[#98A2B3]">{when(row.createdAt)}</span>
                    <span className="mt-1 block font-semibold text-[#6D4AFF]">Open</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {open && destination ? (
        <NoticeDialog
          title={open.title}
          detail={detailOf(open)}
          note={noticeKeepsWorkApproved(open.kind) ? PAYOUT_RETURNED_NOTE : null}
          closeHref={href(filter)}
          destination={destination}
        />
      ) : null}
    </div>
  );
}
