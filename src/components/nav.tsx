"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "الرئيسية", manager: true },
  { href: "/inbox", label: "المحادثات", manager: false },
  { href: "/campaigns", label: "الحملات", manager: true },
  { href: "/contacts", label: "جهات الاتصال", manager: false },
  { href: "/templates", label: "القوالب", manager: true },
  { href: "/automation", label: "الأتمتة", manager: true },
  { href: "/settings", label: "الإعدادات", manager: false },
];

export function Nav({ manager, unread }: { manager: boolean; unread: number }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="الأقسام">
      {LINKS.filter((link) => manager || !link.manager).map(({ href, label }) => {
        const current = href === "/" ? path === "/" : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? "page" : undefined}
            className={`flex min-h-11 shrink-0 items-center justify-between gap-3 rounded-lg px-3 text-sm transition-colors ${
              current ? "bg-white font-medium text-petrol-deep" : "text-white/80 hover:bg-white/10 hover:text-white"
            }`}
          >
            {label}
            {href === "/inbox" && unread > 0 && (
              <span className="rounded-full bg-mango px-2 text-xs font-semibold leading-5 text-ink">{unread}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
