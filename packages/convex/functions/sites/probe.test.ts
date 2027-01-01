import { expect, test, vi } from "vitest";
vi.mock("node:dns/promises", () => ({
  resolve4: vi.fn(async () => ["169.254.169.254"]),
  resolve6: vi.fn(async () => []),
  resolveNs: vi.fn(async () => ["ns.synthetic.edu"]),
  Resolver: class { setServers(_servers: string[]) { /* not reached for private NS */ } async resolveTxt() {return [["school-site-v1=synthetic"]];} },
}));
import { resolve4 } from "node:dns/promises";
import { ownershipTxt } from "./providerNode";
test("TXT verifier refuses private nameservers even if a fake TXT matches",async () => {
  await expect(ownershipTxt("_school-site-verify.school.synthetic.edu","school-site-v1=synthetic")).rejects.toThrow("Unsafe DNS destination");
});
