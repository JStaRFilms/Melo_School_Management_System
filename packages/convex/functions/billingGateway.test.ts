import { expect, it, vi } from "vitest";
import { createBillingGatewayAdapter } from "./billingGateway";

it.each([
  { amount: 0 },
  { amount: -1 },
  { amount: 100, grossAmountKobo: 0 },
  { amount: 100, grossAmountKobo: -1 },
  { amount: 100, grossAmountKobo: 1.5 },
])("rejects an invalid checkout amount before contacting Paystack: %j", async (amounts) => {
  const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected Paystack request"));
  try {
    const gateway = createBillingGatewayAdapter({ provider: "paystack", secretKey: "fixture" });
    await expect(gateway.createPaymentLink({
      ...amounts,
      email: "parent@example.test",
      schoolId: "school",
      invoiceId: "invoice",
      description: "School fees",
      reference: "test-payment",
    })).rejects.toMatchObject({ failureKind: "definitive_rejection" });
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {
    fetchMock.mockRestore();
  }
});

it.each([undefined, 1.5, 0])("treats a successful Paystack verification with invalid amount %j as incomplete", async (amount) => {
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
    status: true,
    data: { reference: "test-payment", status: "success", amount },
  })));
  try {
    const gateway = createBillingGatewayAdapter({ provider: "paystack", secretKey: "fixture" });
    await expect(gateway.verifyPayment("test-payment")).rejects.toMatchObject({ failureKind: "transient" });
  } finally {
    fetchMock.mockRestore();
  }
});
