"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <div><h1>حصل خطأ في تحميل الصفحة</h1><button className="btn btn-main mt-4" onClick={reset}>حاول تاني</button></div>
    </main>
  );
}
