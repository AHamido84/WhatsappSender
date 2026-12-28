/** فرق التوقيت بالملي ثانية بين المنطقة وUTC في لحظة معينة */
function offset(zone: string, at: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(at)
      .map((part) => [part.type, Number(part.value)]),
  ) as Record<string, number>;
  const local = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return local - Math.floor(at.getTime() / 1000) * 1000;
}

/** يحول وقت مكتوب بتوقيت الشركة (2026-12-28T18:30) للحظة فعلية */
export function zonedTime(local: string, zone: string) {
  const naive = new Date(`${local}:00Z`);
  const guess = new Date(naive.getTime() - offset(zone, naive));
  return new Date(naive.getTime() - offset(zone, guess));
}

export const formatDate = (date: Date, zone: string) =>
  new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: zone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(date);

export const formatTime = (date: Date, zone: string) =>
  new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(date);
