import NextLink from "next/link";
import { logoutAction } from "@/app/actions";

/** إطار كل الشاشات: شريط جانبي فيه الشركة والأقسام */
export function Shell({ top, nav, user, children }: { top: React.ReactNode; nav: React.ReactNode; user: string; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="flex flex-col gap-3 bg-petrol-deep p-3 text-white lg:sticky lg:top-0 lg:h-dvh lg:gap-5 lg:overflow-y-auto lg:p-4">
        <div className="flex items-center justify-between gap-3 px-3 lg:pt-2">
          <p className="font-display text-xl font-bold">مرسال</p>
          <NextLink href="/account" className="flex min-h-10 items-center text-sm text-white/70 hover:text-white lg:hidden">حسابي</NextLink>
        </div>
        {top}
        {nav}
        <div className="hidden px-3 text-sm lg:mt-auto lg:block">
          <NextLink href="/account" className="flex min-h-8 items-center text-white/90 hover:text-white">{user}</NextLink>
          <form action={logoutAction}><button className="min-h-8 text-white/65 hover:text-white">تسجيل خروج</button></form>
        </div>
      </aside>
      <main className="min-w-0 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}
