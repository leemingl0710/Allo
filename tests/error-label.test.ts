import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { errorLabel } from "@/lib/error-label";

describe("로그에 남길 오류 표시", () => {
  it("이름과 코드만 남기고 메시지는 남기지 않는다", () => {
    const known = new Prisma.PrismaClientKnownRequestError("ownerId: secret", { code: "P2010", clientVersion: "6", meta: { code: "40001", target: "secret" } });
    expect(errorLabel(known)).toBe("PrismaClientKnownRequestError P2010 40001");
    expect(errorLabel(new Prisma.PrismaClientValidationError("ownerId: secret", { clientVersion: "6" }))).toBe("PrismaClientValidationError");
    expect(errorLabel(Object.assign(new Error("to@example.test refused"), { code: "EENVELOPE", responseCode: 550 }))).toBe("Error EENVELOPE 550");
    expect(errorLabel({ name: "validation_error", message: "to@example.test", statusCode: 422 })).toBe("validation_error 422");
  });

  it("코드 자리에 다른 값이 오면 남기지 않는다", () => {
    expect(errorLabel({ name: "to@example.test", code: "to@example.test" })).toBe("Error");
    expect(errorLabel("to@example.test")).toBe("알 수 없는 오류");
    expect(errorLabel(null)).toBe("알 수 없는 오류");
  });
});
