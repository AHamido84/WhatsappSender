import { NextResponse, type NextRequest } from "next/server";
import { COMPANY_HEADER, companyFromPath } from "@/lib/company";

/** بينقل الشركة من الرابط للصفحات والعمليات. الصلاحية نفسها بتتراجع في requireSession */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  const company = companyFromPath(request.nextUrl.pathname);
  if (company) headers.set(COMPANY_HEADER, company);
  else headers.delete(COMPANY_HEADER);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|api/).*)"] };
