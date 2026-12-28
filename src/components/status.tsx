export type Totals = {
  total: number;
  queued: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
  skipped: number;
};

const CAMPAIGN = {
  scheduled: ["مجدولة", "bg-petrol-soft text-petrol-deep"],
  running: ["شغالة", "bg-leaf-soft text-leaf"],
  paused: ["متوقفة", "bg-mango-soft text-ink"],
  done: ["خلصت", "bg-canvas text-muted"],
  canceled: ["ملغية", "bg-brick-soft text-brick"],
} as const;

export function CampaignBadge({ status }: { status: keyof typeof CAMPAIGN }) {
  const [label, tone] = CAMPAIGN[status];
  return <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}

const CONSENT = {
  subscribed: ["موافق", "bg-leaf-soft text-leaf"],
  unknown: ["غير معروف", "bg-canvas text-muted"],
  opted_out: ["وقف الرسايل", "bg-brick-soft text-brick"],
} as const;

export function ConsentBadge({ consent }: { consent: keyof typeof CONSENT }) {
  const [label, tone] = CONSENT[consent];
  return <span className={`whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}

/** علامات واتساب: واحدة اتبعتت، اتنين وصلت، زرقا اتقرت */
export function Ticks({ status }: { status: string }) {
  if (status === "pending") return <span className="text-muted" title="بتتبعت">…</span>;
  if (status === "failed") return <span className="font-bold text-brick" title="فشلت">!</span>;
  const double = status !== "sent";
  const label = status === "read" ? "اتقرت" : double ? "وصلت" : "اتبعتت";
  return (
    <svg viewBox="0 0 20 11" className={`inline h-3 w-5 ${status === "read" ? "text-tick" : "text-muted"}`} role="img" aria-label={label}>
      <path d="M1 6l3.5 3.5L12 1.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      {double && <path d="M8.5 8.5l1 1L17.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.8" />}
    </svg>
  );
}

const PARTS = [
  { key: "replied", label: "ردوا", color: "bg-mango" },
  { key: "read", label: "قروا من غير رد", color: "bg-tick" },
  { key: "delivered", label: "وصلتهم", color: "bg-[#7fb4d6]" },
  { key: "sent", label: "اتبعتت", color: "bg-[#c3d6de]" },
  { key: "failed", label: "فشلت", color: "bg-brick" },
  { key: "waiting", label: "لسه", color: "bg-line" },
] as const;

/** شريط واحد فيه مكان كل العملاء دلوقتي، والأجزاء مجموعها هو العدد الكلي */
export function DeliveryTrack({ totals, legend = false }: { totals: Totals; legend?: boolean }) {
  const counts: Record<(typeof PARTS)[number]["key"], number> = {
    replied: totals.replied,
    read: totals.read,
    delivered: totals.delivered,
    sent: totals.sent,
    failed: totals.failed,
    waiting: totals.queued,
  };
  const whole = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const shown = PARTS.filter((part) => counts[part.key] > 0);
  return (
    <div>
      <div
        className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-canvas"
        role="img"
        aria-label={shown.map((part) => `${part.label} ${counts[part.key]}`).join("، ") || "مفيش بيانات لسه"}
      >
        {shown.map((part) => (
          <div key={part.key} className={part.color} style={{ width: `${(counts[part.key] / whole) * 100}%` }} title={`${part.label}: ${counts[part.key]}`} />
        ))}
      </div>
      {legend && (
        <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
          {PARTS.map((part) => (
            <li key={part.key} className="flex items-center gap-2 text-sm">
              <span className={`size-3 shrink-0 rounded-sm ${part.color}`} />
              <span className="text-muted">{part.label}</span>
              <span className="font-display font-semibold">{counts[part.key].toLocaleString("en")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
