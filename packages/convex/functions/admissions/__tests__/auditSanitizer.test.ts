import { describe, expect, it } from "vitest";
import { sanitizeAdmissionsAuditFields } from "../shared";

describe("sanitizeAdmissionsAuditFields (consolidation P1)", () => {

  it("redacts bearer tokens and JWTs carried in reasonCode", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c";
    const { reasonCode } = sanitizeAdmissionsAuditFields({
      entityId: "doc-key-1",
      reasonCode: `retry with Bearer ${jwt} failed`,
    });
    expect(reasonCode).not.toContain(jwt);
    expect(reasonCode).toContain("[REDACTED_SECRET]");
  });

  it("redacts guardian email/phone and NUBAN/NIN inside metadata", () => {
    const { metadataJson } = sanitizeAdmissionsAuditFields({
      entityId: "doc-key-1",
      metadata: {
        guardianEmail: "parent@example.com token=super-secret-value",
        phone: "08031234567",
        account: "0123456789",
        nin: "12345678901",
        ninNumeric: 12345678901,
      },
    });
    expect(metadataJson).toBeDefined();
    expect(metadataJson).not.toContain("super-secret-value");
    expect(metadataJson).not.toContain("parent@example.com");
    expect(metadataJson).not.toContain("08031234567");
    expect(metadataJson).not.toContain("0123456789");
    expect(metadataJson).not.toContain("12345678901");
    const parsed = JSON.parse(metadataJson as string);
    expect(parsed.guardianEmail).toBe("[REDACTED_SECRET]");
    expect(parsed.ninNumeric).toBe("[REDACTED_SECRET]");
    // valid JSON survives redaction
    expect(() => JSON.parse(metadataJson as string)).not.toThrow();
  });

  it("fails closed on *Key/*Reference keys holding bare secrets", () => {
    const { metadataJson } = sanitizeAdmissionsAuditFields({
      entityId: "attempt-1",
      metadata: { accessKey: "AKIAIOSFODNN7EXAMPLE", documentCount: 2 },
    });
    const parsed = JSON.parse(metadataJson as string);
    expect(parsed.accessKey).toBe("[REDACTED_SECRET]");
    expect(parsed.documentCount).toBe(2);
  });

});
