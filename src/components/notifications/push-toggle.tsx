"use client";

import { useEffect, useState } from "react";
import { removePushSubscription, savePushSubscription, sendTestPush } from "@/server/actions/notifications";
import { Button } from "@/components/ui";
import { handleResult, toast } from "@/components/toast";
import { resolvePushOwner, setPushOwner } from "./push-sync";

function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

type State = "unsupported" | "denied" | "off" | "on" | "loading";

export function PushToggle({ userId }: { userId: string }) {
  const [state, setState] = useState<State>("loading");

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)
        return setState("unsupported");
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      // 이 브라우저에서 직접 켠 사용자에게만 다시 연결한다. 다른 사람이 켠 구독이면 이 사용자에겐 꺼짐으로 보인다
      let mine = !!sub && (await resolvePushOwner(sub, userId).catch(() => null)) === userId;
      if (sub && mine) {
        const r = await savePushSubscription(sub.toJSON()); // 계정 연결 보장
        mine = r.ok && r.data === true;
      }
      setState(mine ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, [userId]);

  async function enable() {
    setState("loading");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "denied" : "off");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const subscribe = () =>
        reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
        });
      let sub = (await reg.pushManager.getSubscription()) ?? (await subscribe());
      let result = await savePushSubscription(sub.toJSON());
      if (result.ok && !result.data) {
        // 같은 주소가 다른 계정에 다른 키로 남아 있으면 연결되지 않으므로, 구독을 새로 받아 한 번 더 시도한다
        await sub.unsubscribe();
        sub = await subscribe();
        result = await savePushSubscription(sub.toJSON());
      }
      if (result.ok && !result.data) {
        toast("이 브라우저의 푸시 구독을 등록하지 못했습니다.", "error");
        setState("off");
      } else if (handleResult(result, "이 브라우저에서 푸시 알림을 받습니다.")) {
        setPushOwner(userId);
        setState("on");
      } else setState("off");
    } catch (e) {
      console.error(e);
      toast("푸시 알림을 켜지 못했습니다.", "error");
      setState("off");
    }
  }

  async function disable() {
    setState("loading");
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await removePushSubscription(sub.endpoint);
      await sub.unsubscribe();
    }
    setPushOwner(null);
    toast("푸시 알림을 껐습니다.");
    setState("off");
  }

  if (state === "unsupported") return <p className="text-sm text-slate-500">이 브라우저는 푸시 알림을 지원하지 않습니다.</p>;
  if (state === "denied")
    return <p className="text-sm text-slate-500">브라우저에서 알림이 차단되어 있습니다. 주소창의 사이트 설정에서 알림을 허용해 주세요.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-slate-600">{state === "on" ? "이 브라우저에서 푸시 알림 사용 중" : "꺼짐"}</span>
      {state === "on" ? (
        <>
          <Button variant="secondary" size="sm" onClick={async () => handleResult(await sendTestPush(), "테스트 알림을 보냈습니다.")}>
            테스트 알림
          </Button>
          <Button variant="ghost" size="sm" onClick={disable}>끄기</Button>
        </>
      ) : (
        <Button size="sm" onClick={enable} disabled={state === "loading"}>
          푸시 알림 켜기
        </Button>
      )}
    </div>
  );
}
