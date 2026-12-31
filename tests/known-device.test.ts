import { encode } from "next-auth/jwt";
import { describe, expect, it } from "vitest";
import { KNOWN_DEVICE_COOKIE, KNOWN_DEVICE_LIMIT, knownDeviceId, knownDeviceValue, readKnownDevice } from "@/lib/known-device";
import { authSecrets } from "@/lib/signed-out";

const user = (id: string, sessionVersion = 0) => ({ id, sessionVersion });
const token = { did: "d1", accounts: [user("u1")] };

describe("로그인한 적 있는 기기 쿠키", () => {
  it("로그인한 계정에만 기기 id를 돌려준다", async () => {
    const device = await readKnownDevice(await knownDeviceValue(null, user("u1")));
    expect(knownDeviceId(device, user("u1"))).toBe(device!.id);
    expect(knownDeviceId(device, user("u2"))).toBeUndefined();
    expect(knownDeviceId(device, null)).toBeUndefined();
  });

  it("sessionVersion이 올라가면 다시 적을 때까지 기기 id를 돌려주지 않는다", async () => {
    const before = await readKnownDevice(await knownDeviceValue(null, user("u1", 1)));
    expect(knownDeviceId(before, user("u1", 2))).toBeUndefined();
    const after = await readKnownDevice(await knownDeviceValue(before, user("u1", 2)));
    expect(after).toEqual({ id: before!.id, accounts: [user("u1", 2)] });
    expect(knownDeviceId(after, user("u1", 2))).toBe(before!.id);
  });

  it("다른 계정으로 로그인하면 기기 id는 그대로 두고 더하며, 넘치면 오래된 것부터 버린다", async () => {
    const first = await readKnownDevice(await knownDeviceValue(null, user("u0")));
    let device = first;
    for (let i = 1; i <= KNOWN_DEVICE_LIMIT; i++) device = await readKnownDevice(await knownDeviceValue(device, user(`u${i}`)));
    expect(device!.id).toBe(first!.id);
    expect(device!.accounts.map((a) => a.id)).toEqual(["u5", "u4", "u3", "u2", "u1"]);
    expect((await readKnownDevice(await knownDeviceValue(device, user("u2"))))!.accounts.map((a) => a.id)).toEqual(["u2", "u5", "u4", "u3", "u1"]);
  });

  it("서명이 맞지 않거나 기한이 지난 값은 받지 않는다", async () => {
    const salt = KNOWN_DEVICE_COOKIE;
    const value = await encode({ token, secret: authSecrets(), salt });
    expect(await readKnownDevice(value)).toEqual({ id: "d1", accounts: [user("u1")] });
    const middle = Math.floor(value.length / 2);
    const changed = value.slice(0, middle) + (value[middle] === "A" ? "B" : "A") + value.slice(middle + 1);
    for (const bad of [
      undefined,
      "",
      JSON.stringify(token),
      changed,
      await encode({ token, secret: "other-secret", salt }),
      await encode({ token, secret: authSecrets(), salt: "authjs.session-token" }), // 다른 용도로 만든 값
      await encode({ token, secret: authSecrets(), salt, maxAge: -60 }),
      await encode({ token: { sub: "u1" }, secret: authSecrets(), salt }),
    ])
      expect(await readKnownDevice(bad)).toBeNull();
  });
});
