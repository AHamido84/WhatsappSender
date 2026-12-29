"use client";

import NextLink from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";

const COMPANY = [
  { href: "", label: "الرئيسية", manager: true },
  { href: "/inbox", label: "المحادثات", manager: false },
  { href: "/campaigns", label: "الحملات", manager: true },
  { href: "/contacts", label: "جهات الاتصال", manager: false },
  { href: "/templates", label: "القوالب", manager: true },
  { href: "/automation", label: "الأتمتة", manager: true },
  { href: "/settings", label: "الإعدادات", manager: true },
];

function Items({ links }: { links: { href: string; label: string; exact: boolean; badge?: number }[] }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="الأقسام">
      {links.map(({ href, label, exact, badge = 0 }) => {
        const current = exact ? path === href : path.startsWith(href);
        return (
          <NextLink
            key={href}
            href={href}
            aria-current={current ? "page" : undefined}
            className={`flex min-h-11 shrink-0 items-center justify-between gap-3 rounded-lg px-3 text-sm transition-colors ${
              current ? "bg-white font-medium text-petrol-deep" : "text-white/80 hover:bg-white/10 hover:text-white"
            }`}
          >
            {label}
            {badge > 0 && <span className="rounded-full bg-mango px-2 text-xs font-semibold leading-5 text-ink">{badge}</span>}
          </NextLink>
        );
      })}
    </nav>
  );
}

export function CompanyNav({ manager, unread }: { manager: boolean; unread: number }) {
  const { company } = useParams<{ company: string }>();
  return (
    <Items
      links={COMPANY.filter((link) => manager || !link.manager).map(({ href, label }) => ({
        href: `/c/${company}${href}`,
        label,
        exact: href === "",
        badge: href === "/inbox" ? unread : 0,
      }))}
    />
  );
}

export function AgencyNav({ owner }: { owner: boolean }) {
  return (
    <Items
      links={[
        { href: "/", label: "الشركات", exact: true },
        ...(owner ? [{ href: "/team", label: "الفريق", exact: false }, { href: "/facebook", label: "ربط فيسبوك", exact: false }] : []),
        { href: "/account", label: "حسابي", exact: false },
      ]}
    />
  );
}

/** التنقل بين الشركات مع البقاء في نفس القسم */
export function CompanySwitch({ companies }: { companies: { id: string; name: string }[] }) {
  const { company } = useParams<{ company: string }>();
  const section = usePathname().split("/")[3] ?? "";
  const router = useRouter();
  return (
    <div className="px-3">
      <NextLink href="/" className="mb-1 flex min-h-8 items-center text-sm text-white/70 hover:text-white">كل الشركات</NextLink>
      <select
        aria-label="الشركة المفتوحة"
        className="min-h-11 w-full rounded-lg border border-white/25 bg-petrol px-3 text-sm font-medium text-white"
        value={company}
        onChange={(event) => router.push(`/c/${event.target.value}${section && `/${section}`}`)}
      >
        {companies.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </div>
  );
}
