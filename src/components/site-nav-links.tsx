"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Desktop header links; the page you are on is highlighted (approved Categories design). */
export function SiteNavLinks({ links }: { links: { href: string; label: string }[] }) {
  const path = usePathname() ?? "/";
  return (
    <nav className="hidden items-center gap-5 text-sm font-medium text-muted lg:flex">
      {links.map((item) => {
        const active = item.href === "/" ? path === "/" : path === item.href || path.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={
              active
                ? "relative text-violet after:absolute after:-bottom-[1.15rem] after:left-0 after:right-0 after:h-0.5 after:rounded-full after:bg-violet"
                : "hover:text-indigo"
            }
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
