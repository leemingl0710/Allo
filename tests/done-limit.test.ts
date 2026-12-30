import { expect, it } from "vitest";
import { DONE_STEP, parseDoneLimit } from "@/lib/done-limit";

it("완료 항목 개수: 이상한 값은 기본 개수로 본다", () => {
  expect(parseDoneLimit(undefined)).toBe(DONE_STEP);
  expect(parseDoneLimit(["60", "90"])).toBe(DONE_STEP);
  for (const v of ["", "-1", "abc", "1.5", "0", "5", "99999999999"]) expect(parseDoneLimit(v)).toBe(DONE_STEP);
  expect(parseDoneLimit("60")).toBe(60);
});
