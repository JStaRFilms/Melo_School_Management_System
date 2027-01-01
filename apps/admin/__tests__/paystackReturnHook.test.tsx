import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type PaystackReturnSummary } from "@school/shared/paystackReturn";
import { usePaystackReturnVerification } from "@school/shared/paystackReturn/client";

function summary(overrides: Partial<PaystackReturnSummary> = {}): PaystackReturnSummary {
  return {
    reference: "ref-1",
    verificationStatus: "verified",
    invoiceNumber: "INV-1",
    paymentRecorded: true,
    message: "ok",
    ...overrides,
  };
}

describe("usePaystackReturnVerification (consolidation P15)", () => {

  it("marks rejected verifications as failed", async () => {
    const verify = vi.fn(async () => summary({ verificationStatus: "rejected", paymentRecorded: false, message: "Mismatch" }));
    const { result } = renderHook(() =>
      usePaystackReturnVerification({ reference: "ref-2", verify, mapResult: (raw) => raw }),
    );
    await waitFor(() => expect(result.current.state).toBe("failed"));
    expect(result.current.errorMessage).toBeNull();
    expect(result.current.result?.message).toBe("Mismatch");
  });

  it("surfaces verify rejections, falling back for empty throws", async () => {
    const verify = vi.fn(async () => {
      throw new Error("Paystack timeout");
    });
    const { result } = renderHook(() =>
      usePaystackReturnVerification({ reference: "ref-3", verify, mapResult: (raw) => raw }),
    );
    await waitFor(() => expect(result.current.state).toBe("failed"));
    expect(result.current.errorMessage).toBe("Paystack timeout");

    const blankVerify = vi.fn(async (): Promise<PaystackReturnSummary> => {
      throw "";
    });
    const fallback = renderHook(() =>
      usePaystackReturnVerification({ reference: "ref-3b", verify: blankVerify, mapResult: (raw) => raw }),
    );
    await waitFor(() => expect(fallback.result.current.state).toBe("failed"));
    expect(fallback.result.current.errorMessage).toBe("We could not confirm this payment yet.");
  });

});
