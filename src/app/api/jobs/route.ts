import { after } from "next/server";
import { jobsToken, safeEqual } from "@/lib/crypto";
import { runJobs } from "@/server/jobs";

export const maxDuration = 60;

/** قاعدة البيانات بتنادي الرابط ده لما يكون فيه شغل مستني. الرد فوري والشغل بيكمل بعده */
export async function POST(request: Request) {
  if (!safeEqual(request.headers.get("authorization") ?? "", `Bearer ${jobsToken()}`))
    return new Response("Unauthorized", { status: 401 });
  after(() => runJobs(30_000));
  return new Response(null, { status: 202 });
}
