import { AgencyNav } from "@/components/nav";
import { Shell } from "@/components/shell";
import { requireUser } from "@/server/auth";

export default async function AgencyLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return <Shell user={user.name} top={null} nav={<AgencyNav owner={user.owner} />}>{children}</Shell>;
}
