import { expect, it } from "vitest";
import { CAPABILITY_CATALOG, normalizeCapability, SENSITIVE_CAPABILITIES } from "./capability-contract";
import { CAPABILITY_AREAS, CAPABILITY_METADATA, canonicalPermissionKeys, capabilityLabel } from "./capability-labels";

it("covers every capability and derives sensitivity from the contract", () => {
  for (const key of CAPABILITY_CATALOG) {
    const metadata = CAPABILITY_METADATA.get(key);
    expect(metadata, key).toMatchObject({ label: expect.any(String), description: expect.any(String), sensitive: SENSITIVE_CAPABILITIES.has(key) });
    expect(CAPABILITY_AREAS).toContain(metadata?.area);
    expect(metadata?.label).not.toContain(key);
    expect(capabilityLabel(key)).toBe(capabilityLabel(normalizeCapability(key)));
  }
  expect(canonicalPermissionKeys(CAPABILITY_CATALOG)).toHaveLength(CAPABILITY_CATALOG.length - 7);
});

it("preserves access represented only by an alias and counts it once with its canonical key", () => {
  expect(canonicalPermissionKeys(["bank.manage", "finance.bank_details.manage", "finance.bank.manage", "staff.manage"])).toEqual([
    "finance.bank_details.manage", "staff.onboard",
  ]);
});
