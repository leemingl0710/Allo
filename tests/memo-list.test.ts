import { describe, expect, it } from "vitest";
import { afterMemoCursor, parseMemoFilter, previewText, splitMemoPage } from "@/lib/memo-list";

describe("previewText", () => {
  it("짧은 본문은 그대로 둔다", () => {
    expect(previewText("짧은 메모", 10)).toBe("짧은 메모");
    expect(previewText("1234567890", 10)).toBe("1234567890");
  });
  it("길면 앞부분만 남기고 …을 붙인다", () => {
    expect(previewText("12345678901", 10)).toBe("1234567890…");
    expect(previewText("12345678  1", 10)).toBe("12345678…");
  });
  it("이모지의 가운데를 자르지 않는다", () => {
    expect(previewText("abc😀def", 4)).toBe("abc…");
    expect(previewText("abc😀def", 5)).toBe("abc😀…");
  });
});

describe("splitMemoPage", () => {
  const at = new Date("2026-12-30T01:02:03.456Z");
  const rows = ["a", "b", "c"].map((id) => ({ id, pinned: false, updatedAt: at }));
  it("하나 더 읽혔으면 마지막으로 보낸 메모를 커서로 준다", () => {
    expect(splitMemoPage(rows, 2)).toEqual({ rows: rows.slice(0, 2), next: { pinned: false, updatedAt: "2026-12-30T01:02:03.456Z", id: "b" } });
  });
  it("딱 맞거나 모자라면 끝이다", () => {
    expect(splitMemoPage(rows, 3).next).toBeNull();
    expect(splitMemoPage([], 3)).toEqual({ rows: [], next: null });
  });
});

describe("afterMemoCursor", () => {
  const updatedAt = "2026-12-30T00:00:00.000Z";
  const at = new Date(updatedAt);
  it("고정 메모 다음에는 고정하지 않은 메모 전체가 온다", () => {
    expect(afterMemoCursor({ pinned: true, updatedAt, id: "m" }).OR).toEqual([
      { pinned: false },
      { pinned: true, updatedAt: { lt: at } },
      { pinned: true, updatedAt: at, id: { lt: "m" } },
    ]);
  });
  it("고정하지 않은 메모 다음에 고정 메모가 다시 나오지 않는다", () => {
    expect(afterMemoCursor({ pinned: false, updatedAt, id: "m" }).OR).toEqual([
      { pinned: false, updatedAt: { lt: at } },
      { pinned: false, updatedAt: at, id: { lt: "m" } },
    ]);
  });
});

describe("parseMemoFilter", () => {
  it("검색어 앞뒤 공백을 지우고 모르는 값은 무시한다", () => {
    expect(parseMemoFilter({ q: " 회의 ", kind: "RETRO", project: "p1", link: "linked" })).toEqual({ q: "회의", kind: "RETRO", projectId: "p1", link: "linked" });
    expect(parseMemoFilter({ q: "  ", kind: "NOPE", project: "", link: "x" })).toEqual({ q: undefined, kind: undefined, projectId: undefined, link: undefined });
    expect(parseMemoFilter({ q: ["a", "b"] }).q).toBeUndefined();
  });
});
