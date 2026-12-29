import { createServer } from "node:http";
import { GET } from "@/app/api/webhooks/[channelId]/route";

/** عنوان محلي للموقع بيرد على تأكيد ميتا لرابط الاستقبال بالكود الحقيقي */
export async function startSite() {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://site");
    const result = await GET(new Request(url), { params: Promise.resolve({ channelId: url.pathname.split("/").at(-1)! }) });
    response.writeHead(result.status).end(await result.text());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.APP_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
}
