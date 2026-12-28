const STOP = ["stop", "unsubscribe", "ايقاف", "الغاء", "الغاء الاشتراك", "وقف", "توقف", "ايقاف الرسايل", "ايقاف الرسائل", "ايقاف العروض", "stop promotions"];
const START = ["start", "subscribe", "اشتراك", "اشترك"];

/** توحيد الكتابة العربية علشان «إيقاف» و«ايقاف» يبقوا واحد */
export function normalizeText(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const stopSet = new Set(STOP.map(normalizeText));
const startSet = new Set(START.map(normalizeText));

/** الرسالة لازم تكون الكلمة نفسها بس، علشان «عايز ألغي الطلب» ما تخرجش العميل */
export function consentIntent(text: string): "stop" | "start" | null {
  const clean = normalizeText(text);
  if (stopSet.has(clean)) return "stop";
  if (startSet.has(clean)) return "start";
  return null;
}

export function matchesKeyword(text: string, keywords: string[]) {
  const haystack = ` ${normalizeText(text)} `;
  return keywords.some((keyword) => {
    const needle = normalizeText(keyword);
    return needle !== "" && haystack.includes(` ${needle} `);
  });
}
