import { Bubble } from "./bubble";
import { Ticks } from "./status";

/** إطار شاشات الدخول: رسالة بيع حقيقية ورد العميل عليها */
export function Gate({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <main className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <p className="mb-8 font-display text-2xl font-bold text-petrol">مرسال</p>
          <h1 className="mb-6">{title}</h1>
          {children}
        </div>
      </main>
      <div className="hidden flex-col justify-center gap-4 bg-petrol-deep p-14 lg:flex" aria-hidden>
        <div className="self-end">
        <Bubble
          message={{
            header: null,
            body: "أهلًا منى، المقاس اللي سألتِ عنه رجع متوفر. تحبي نحجزه لك النهارده؟",
            footer: "للإيقاف ابعت كلمة إيقاف",
            buttons: [{ type: "QUICK_REPLY", text: "احجزيه لي" }],
          }}
        />
          <p className="mt-1 text-end text-sm text-white">
            <Ticks status="read" />
          </p>
        </div>
        <p className="w-fit rounded-xl rounded-ss-sm bg-white px-4 py-2 text-sm">احجزيه لي</p>
      </div>
    </div>
  );
}
