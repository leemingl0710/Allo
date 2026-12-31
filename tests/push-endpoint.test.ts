import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
const { isPushEndpoint } = await import("@/lib/push-endpoint");

describe("푸시 구독 주소 검증", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc:def",
    "https://jmt17.google.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://db5p.notify.windows.com/w/?token=abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("알려진 푸시 서비스는 받는다: %s", (url) => expect(isPushEndpoint(url)).toBe(true));

  it.each([
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://localhost/abc",
    "https://example.com/fcm.googleapis.com/",
    "https://fcm.googleapis.com.example.com/abc",
    "https://fcm-googleapis.com/abc",
    "https://fcmxgoogleapis.com/abc",
    "https://fcm.googleapis.com:8443/abc",
    "https://user@fcm.googleapis.com/abc",
    "https://fcm.googleapis.com@example.com/abc",
    "https://examplepush.apple.com/abc",
    "https://push.apple.com/abc",
    " https://web.push.apple.com/abc",
    "https://example.com/\nhttps://web.push.apple.com/abc",
    "",
  ])("그 밖의 주소는 받지 않는다: %j", (url) => expect(isPushEndpoint(url)).toBe(false));
});
