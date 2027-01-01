import { describe, expect, test } from "vitest";
import type { Doc } from "../../_generated/dataModel";
import { CHALLENGE_MS, FRESH_MS, normalizeHostname, ready, gatewayAuthorized } from "./domainRules";
const PROJECT = "prj_1234567890123456";
function domain(now: number): Doc<"schoolDomains"> {
  return {status:"active",verificationGeneration:1,verificationTokenHash:"sha",verificationExpiresAt:now+CHALLENGE_MS,
    ownershipObservation:{generation:1,tokenHash:"sha",observedAt:now},providerRoutingObservation:{generation:1,observedAt:now,projectId:PROJECT,projectDomainVerified:true,configuredBy:"CNAME",misconfigured:false},
    tlsObservation:{generation:1,observedAt:now,leafFingerprintSha256:"a".repeat(64),leafNotAfter:now+172_800_000,deploymentProbeMatched:true}} as Doc<"schoolDomains">;
}
describe("site hostname gates", () => {
  test("normalizes case and trailing dot, rejects unsafe names and reserved domains", () => {
    expect(normalizeHostname("School.Synthetic.EDU.")).toBe("school.synthetic.edu");
    for (const name of ["school.example.org","localhost","school.local","http://school.edu","school.edu:443","user@school.edu","*.school.edu","127.0.0.1","school.vercel.app"]) expect(() => normalizeHostname(name)).toThrow();
  });
  test("denies stale, rotated, expired and unsupported readiness", () => {
    const now = Date.now(), d = domain(now);
    expect(ready(d,now,PROJECT)).toBe(true);
    expect(ready(d,now+FRESH_MS,PROJECT)).toBe(false);
    expect(ready({...d,verificationGeneration:2},now,PROJECT)).toBe(false);
    expect(ready({...d,verificationExpiresAt:now},now,PROJECT)).toBe(false);
    expect(ready({...d,providerRoutingObservation:{...d.providerRoutingObservation!,projectId:"prj_other"}},now,PROJECT)).toBe(false);
    expect(ready({...d,status:"suspended"},now,PROJECT)).toBe(false);
    expect(ready({...d,providerOperation:{operation:"attach",state:"in_flight",generation:1,tokenHash:"sha",startedAt:now,reconcileAfter:now+30_000}},now,PROJECT)).toBe(false);
    expect(ready({...d,providerRoutingObservation:{...d.providerRoutingObservation!,configuredBy:"http"}},now,PROJECT)).toBe(false);
    expect(gatewayAuthorized("bad")).toBe(false);
  });
});
