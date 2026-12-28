export const COMPANY_HEADER = "x-company";

/** معرّف الشركة من رابط زي /c/<id>/inbox */
export function companyFromPath(path: string) {
  return path.match(/^\/c\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\/|$)/i)?.[1]?.toLowerCase() ?? null;
}
