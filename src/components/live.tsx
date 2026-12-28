"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { markReadAction } from "@/app/actions";

/** تحديث الصفحة تلقائيًا طول ما هي مفتوحة قدام المستخدم */
export function LiveRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}

export function MarkRead({ id, unread }: { id: string; unread: number }) {
  const router = useRouter();
  useEffect(() => {
    if (unread > 0) markReadAction(id).then(() => router.refresh());
  }, [id, unread, router]);
  return null;
}

export function ScrollToEnd({ count }: { count: number }) {
  useEffect(() => {
    const thread = document.getElementById("thread");
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [count]);
  return null;
}
