"use client";

import { useEffect } from "react";
import {
  detachPushSubscription,
  isPushSubscriptionMine,
  removePushSubscription,
  savePushSubscription,
} from "@/server/actions/notifications";

function pushSupported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/sw.js");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** 이 브라우저에서 푸시를 직접 켠 사용자 id. 그 사용자에게만 구독을 다시 연결한다. */
const OWNER_KEY = "allo:push-owner";

export function getPushOwner() {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

export function setPushOwner(userId: string | null) {
  try {
    if (userId) localStorage.setItem(OWNER_KEY, userId);
    else localStorage.removeItem(OWNER_KEY);
  } catch {}
}

/**
 * 이 브라우저에서 푸시를 켠 사용자 id를 돌려준다. 켠 사람을 알 수 없으면 null, 서버 확인에 실패하면 예외.
 * 기록이 없으면(이 기능 이전에 켠 구독) 서버에서 이미 지금 사용자에게 연결된 구독일 때만 그 사용자를 켠 사람으로 기록한다.
 */
export async function resolvePushOwner(sub: PushSubscription, userId: string) {
  const owner = getPushOwner();
  if (owner) return owner;
  const r = await isPushSubscriptionMine(sub.toJSON());
  if (!r.ok) throw new Error(r.error);
  if (!r.data) return null;
  setPushOwner(userId);
  return userId;
}

/**
 * 앱에 들어오면 이 브라우저의 푸시 구독을 정리한다.
 * - 이 브라우저에서 푸시를 켠 사람이 지금 사용자면 계정에 다시 연결한다(로그아웃 후 다시 로그인한 경우).
 * - 다른 사람이 켠 브라우저면 서버에 남은 이전 계정 연결만 끊고, 지금 사용자에게는 연결하지 않는다.
 */
export function PushSync({ userId }: { userId: string }) {
  useEffect(() => void syncPush(userId), [userId]);
  return null;
}

/** 이 브라우저의 구독을 지금 사용자에게 다시 연결하거나(켠 사람일 때) 끊는다. 실패해도 알리지 않는다 */
export async function syncPush(userId: string) {
  try {
    if (!pushSupported() || Notification.permission !== "granted") return;
    const sub = await currentSubscription();
    if (!sub) return;
    // 켠 사람이 다른 사용자이거나 알 수 없으면(이전 기능으로 다른 계정에 연결된 구독) 연결을 끊는다
    const owner = await resolvePushOwner(sub, userId);
    await (owner === userId ? savePushSubscription(sub.toJSON()) : detachPushSubscription(sub.toJSON()));
  } catch {}
}

/**
 * 로그인 화면용: 세션 만료 등 로그아웃 버튼을 거치지 않고 세션이 끝났을 때 서버에 남은 연결을 끊는다.
 * 브라우저 구독과 켠 사람 기록은 남겨 두어, 같은 사람이 다시 로그인하면 PushSync가 다시 연결한다.
 * 켠 사람 기록이 없는 구독(이 기능 이전에 켠 구독)은 끊으면 다시 연결할 근거가 없어지므로 건드리지 않는다.
 */
export function PushDetach() {
  useEffect(() => {
    if (!getPushOwner()) return;
    currentSubscription()
      .then((sub) => sub && detachPushSubscription(sub.toJSON()))
      .catch(() => {});
  }, []);
  return null;
}

/**
 * 로그아웃 전에 호출: 서버에서 이 브라우저와 계정의 연결만 지운다. 실패해도 로그아웃은 막지 않는다.
 * 브라우저 구독은 남겨 두어, 같은 사람이 다시 로그인하면 PushSync가 그 계정에 곧바로 다시 연결한다.
 */
export async function unlinkPushOnLogout() {
  try {
    const sub = await currentSubscription();
    if (sub) await removePushSubscription(sub.endpoint);
  } catch {}
}
