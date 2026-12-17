import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { groupInvoiceBankInstructions, InvoicePaymentInstructions } from "../components/InvoicePaymentInstructions";
const instructions = {
  bankName: "Synthetic Bank",
  accountName: "School",
  accountNumber: "1234567890",
  currency: "NGN",
  iban: "SYNTHETIC-IBAN",
  swift: "SYNTHBIC",
  transferNote: "Use invoice reference",
};
it("prints full authorized snapshot and international fields, with an explicit legacy missing state", () => {
  const html = renderToStaticMarkup(
    createElement(InvoicePaymentInstructions, {
      instructions,
      payable: true,
      reference: "INV-1",
    }),
  );
  expect(html).toContain(instructions.accountNumber);
  expect(html).toContain(instructions.iban);
  expect(html).toContain("INV-1");
  const legacy = renderToStaticMarkup(
    createElement(InvoicePaymentInstructions, {
      instructions: null,
      payable: true,
      reference: "OLD-1",
    }),
  );
  expect(legacy).toContain("unavailable");
  expect(legacy).not.toContain(instructions.accountNumber);
});
it("groups only identical issued details and keeps exact references, including missing snapshots", () => {
  const groups = groupInvoiceBankInstructions([
    { reference: "INV-1", currency: "NGN", instructions },
    { reference: "INV-2", currency: "NGN", instructions: { ...instructions } },
    { reference: "INV-3", currency: "NGN", instructions: { ...instructions, accountNumber: "9999999999" } },
    { reference: "INV-4", currency: "NGN", instructions: { ...instructions, transferNote: "Contact accounts first" } },
    { reference: "INV-5", currency: "USD", instructions },
    { reference: "INV-6", currency: "USD" },
  ]);
  expect(groups.map(group => group.references)).toEqual([["INV-1", "INV-2"], ["INV-3"], ["INV-4"], ["INV-5", "INV-6"]]);
  expect(groups[3]?.instructions).toBeNull();
  const html = renderToStaticMarkup(createElement(InvoicePaymentInstructions, { payable: true,
    instructions: groups[0]?.instructions, reference: groups[0]?.references ?? [] }));
  expect(html).toContain("INV-1, INV-2");
  expect(html).not.toContain("INV-3");
});

it("omits instructions entirely for receipts and settled views", () => {
  expect(
    renderToStaticMarkup(
      createElement(InvoicePaymentInstructions, {
        instructions,
        payable: false,
        reference: "INV-1",
      }),
    ),
  ).toBe("");
});
