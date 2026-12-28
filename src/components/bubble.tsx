import type { RenderedTemplate } from "@/lib/template";

const MEDIA: Record<string, string> = { IMAGE: "صورة", VIDEO: "فيديو", DOCUMENT: "ملف", LOCATION: "موقع", GIF: "صورة متحركة" };

/** شكل الرسالة زي ما العميل هيشوفها */
export function Bubble({ message, imageUrl }: { message: RenderedTemplate; imageUrl?: string }) {
  const { header, body, footer, buttons } = message;
  return (
    <div className="max-w-80 overflow-hidden rounded-xl rounded-ss-sm bg-bubble text-sm leading-6">
      {header && header.format !== "TEXT" && (
        <div className="p-1">
          {imageUrl && header.format === "IMAGE" ? (
            // eslint-disable-next-line @next/next/no-img-element -- رابط خارجي بيختاره المستخدم للمعاينة بس
            <img src={imageUrl} alt="" className="max-h-44 w-full rounded-lg object-cover" />
          ) : (
            <div className="grid h-24 place-items-center rounded-lg bg-petrol/10 text-petrol">{MEDIA[header.format] ?? header.format}</div>
          )}
        </div>
      )}
      <div className="space-y-1 px-3 py-2" dir="auto">
        {header?.format === "TEXT" && <p className="font-semibold">{header.text}</p>}
        <p className="whitespace-pre-wrap break-words">{body}</p>
        {footer && <p className="text-xs text-muted">{footer}</p>}
      </div>
      {buttons.map((button, index) => (
        <div key={index} className="border-t border-petrol/15 px-3 py-2 text-center font-medium text-tick">
          {button.text}
        </div>
      ))}
    </div>
  );
}
