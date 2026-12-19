import Link from "next/link";

const TABS = [
  { id: "connection", label: "Connection", href: "/admin/mail" },
  { id: "templates", label: "Templates", href: "/admin/mail/templates" },
  { id: "health", label: "Health", href: "/admin/mail/health" },
] as const;

/** One Email page in three tabs: SMTP connection, the template catalog, and delivery health. */
export function MailTabs({ active }: { active: (typeof TABS)[number]["id"] }) {
  return (
    <div>
      <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
        ← Admin
      </Link>
      <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Email</h1>
      <nav className="mt-3 flex flex-wrap gap-2" aria-label="Email tabs">
        {TABS.map((tab) => (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={active === tab.id ? "page" : undefined}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${active === tab.id ? "bg-indigo text-white" : "border border-[#E4EBFF] bg-white text-indigo"}`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
