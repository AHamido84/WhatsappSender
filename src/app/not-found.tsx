import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <div><h1>الصفحة مش موجودة</h1><p className="mt-3"><Link href="/" className="link">ارجع للرئيسية</Link></p></div>
    </main>
  );
}
