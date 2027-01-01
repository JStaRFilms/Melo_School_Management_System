import { describe, expect, it } from "vitest";
import { hostname } from "./public";
import type { PublicSiteV1 } from "@school/shared/site-manifests";
import { approvedIngressHost } from "./ingress";
const site: PublicSiteV1 = {version:"1",schoolSlug:"synthetic-school",rendererKey:"school-core-synthetic-v1",rendererSchemaVersion:"1",revisionId:"revision",publishedAt:1700000000000,canonicalOrigin:"https://school.example.edu",activeHostname:"school.example.edu",redirectToCanonical:false,routeIds:["home","about","contact"],fields:[{fieldId:"school_name",value:{kind:"text",value:"Synthetic School"}},{fieldId:"intro",value:{kind:"text",value:"A fictional school."}}],routeSeo:[],applicationLink:{version:"1",schoolSlug:"synthetic-school",href:"https://apply.example.edu/s/synthetic-school",availability:"open",intakeSlug:null,opensAt:null,closesAt:null},portal:{availability:"unavailable"}};
describe("public gate",() => {
  it("uses Host alone and rejects ambiguous host values",() => {
    expect(hostname(new Headers({host:"school.example.edu","x-forwarded-host":"other.example.edu","x-forwarded-proto":"http"}))).toBe("school.example.edu");
    expect(hostname(new Headers({"x-forwarded-host":"school.example.edu"}))).toBeNull();
    expect(hostname(new Headers({host:"school.example.edu,other.example.edu"}))).toBeNull();
  });
  it("requires deployment-configured custom-host ingress, never preview hosts or forwarded overrides",() => {
    const old = process.env.SITES_PRODUCTION_CUSTOM_HOSTS;
    process.env.SITES_PRODUCTION_CUSTOM_HOSTS = "school.example.edu,alias.example.edu";
    try {
      expect(approvedIngressHost("school.example.edu")).toBe(true);
      for (const host of ["other.example.edu","preview.vercel.app","alias.vercel.app","localhost"]) expect(approvedIngressHost(host)).toBe(false);
      expect(hostname(new Headers({host:"preview.vercel.app","x-forwarded-host":"school.example.edu"}))).toBe("preview.vercel.app");
      process.env.SITES_PRODUCTION_CUSTOM_HOSTS = "school.example.edu,preview.vercel.app";
      expect(approvedIngressHost("school.example.edu")).toBe(false);
    } finally {if (old === undefined) delete process.env.SITES_PRODUCTION_CUSTOM_HOSTS; else process.env.SITES_PRODUCTION_CUSTOM_HOSTS = old;}
  });
});
