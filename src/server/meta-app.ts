import { eq } from "drizzle-orm";
import { db } from "@/db";
import { channels, metaApp } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { MetaError, readApp } from "./meta";

export const appWebhookUrl = () => `${appUrl()}/api/webhooks/app`;

export async function getMetaApp() {
  const [row] = await db.select().from(metaApp);
  return row ? { appId: row.appId, name: row.name, configId: row.configId, appSecret: decrypt(row.appSecretEnc) } : null;
}

/** السر الفاضي معناه سيب القديم */
export async function saveMetaApp(input: { appId: string; appSecret: string; configId: string }) {
  const before = await getMetaApp();
  const appSecret = input.appSecret || (before?.appId === input.appId ? before.appSecret : "");
  if (!appSecret) throw new MetaError("اكتب سر التطبيق (App secret)", 0, 400);
  const { name } = await readApp({ appId: input.appId, appSecret });
  const values = { appId: input.appId, name, configId: input.configId, appSecretEnc: encrypt(appSecret), updatedAt: new Date() };
  await db.transaction(async (tx) => {
    await tx.insert(metaApp).values({ id: 1, ...values }).onConflictDoUpdate({ target: metaApp.id, set: values });
    // لو السر اتغير عند ميتا، الأرقام المربوطة بنفس التطبيق لازم تتأكد من الإشعارات بالسر الجديد
    if (before?.appId === input.appId && before.appSecret !== appSecret)
      for (const channel of await tx.select().from(channels))
        if (decrypt(channel.appSecretEnc) === before.appSecret)
          await tx.update(channels).set({ appSecretEnc: encrypt(appSecret) }).where(eq(channels.id, channel.id));
  });
  return name;
}
