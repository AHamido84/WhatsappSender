import "./env";
import { count } from "drizzle-orm";
import { db, pool } from "@/db";
import { quickReplies, users, workspaces } from "@/db/schema";
import { hashPassword, randomToken } from "@/lib/crypto";
import { parseContacts, saveContacts } from "@/server/import-contacts";

const [existing] = await db.select({ count: count() }).from(users);
if (existing!.count > 0) throw new Error("The database already has accounts. Demo data only goes into an empty one.");

const password = process.env.DEMO_PASSWORD ?? randomToken().slice(0, 14);
const [workspace] = await db.insert(workspaces).values({ name: "معرض الندى", sendFromHour: 0, sendToHour: 0, marketingPrice: "0.05" }).returning();
await db.insert(users).values([
  { workspaceId: workspace!.id, name: "أحمد", email: "demo@example.com", role: "owner", passwordHash: await hashPassword(password) },
  { workspaceId: workspace!.id, name: "نورا", email: "sales@example.com", role: "agent", passwordHash: await hashPassword(password) },
]);
await db.insert(quickReplies).values([
  { workspaceId: workspace!.id, title: "العنوان", body: "المعرض مفتوح كل يوم من 11 الصبح لـ 10 بالليل." },
  { workspaceId: workspace!.id, title: "طرق الدفع", body: "تقدر تدفع كاش عند الاستلام أو بالفيزا في المعرض." },
]);

const names = ["منى عادل", "كريم سمير", "سارة فؤاد", "محمود رضا", "هالة نبيل", "طارق زكي", "ريم شوقي", "عمر حلمي", "دينا كمال", "باسم لطفي", "نهى سالم", "وليد فتحي"];
const cities = ["القاهرة", "الجيزة", "طنطا"];
const groups = ["جملة", "قطاعي", "عميل قديم"];
const rows = Array.from({ length: 48 }, (_, i) => `${names[i % names.length]},0100${String(2_000_000 + i * 7).padStart(7, "0")},${groups[i % 3]},${cities[(i >> 1) % 3]}`);
const { contacts } = parseContacts(["الاسم,الرقم,الوسوم,المدينة", ...rows].join("\n"), "EG");
await saveContacts(workspace!.id, contacts, { consentSource: "بيانات تجريبية", extraTags: [] });
await pool().end();
console.log(`Demo account: demo@example.com / ${password}`);
