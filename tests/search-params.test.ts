import { describe, expect, it } from "vitest";
import { parseMemoFilter } from "@/lib/memo-list";
import { parseProjectParams, parseSearchParams } from "@/lib/search-params";

describe("검색 화면 매개변수", () => {
  it.each([
    [{ q: " 회의 " }, "회의"],
    [{}, ""],
    [{ q: ["a", "b"] }, ""],
    [{ q: "a\0b" }, "ab"],
  ])("%j → %j", (sp, q) => expect(parseSearchParams(sp)).toEqual({ q }));
});

describe("프로젝트 화면 매개변수", () => {
  const empty = { tab: "overview", kind: undefined, q: "", done: undefined };
  it.each([
    [{}, {}],
    [{ tab: "memos", kind: "WORKLOG", q: " a ", done: "60" }, { tab: "memos", kind: "WORKLOG", q: "a", done: "60" }],
    [{ tab: "calendar" }, { tab: "gantt" }],
    [{ tab: "BAD", kind: "BAD" }, {}],
    [{ tab: ["memos", "board"], kind: ["WORKLOG", "NOTE"], q: ["a", "b"], done: ["1", "2"] }, {}],
    [{ tab: "toString", kind: "toString" }, {}],
  ])("%j", (sp, expected) => expect(parseProjectParams(sp)).toEqual({ ...empty, ...expected }));
});

it("메모 화면 검색어에서 NUL 문자를 뺀다", () => {
  expect(parseMemoFilter({ q: "a\0b" }).q).toBe("ab");
  expect(parseMemoFilter({ q: "\0" }).q).toBeUndefined();
});
