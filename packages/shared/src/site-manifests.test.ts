import { describe, expect, test } from "vitest";
import { siteManifest, validateSiteContent } from "./site-manifests";
import type { SiteContentV1 } from "./site-manifests";
const manifest = siteManifest("school-core-synthetic-v1", "1")!;
const content: SiteContentV1 = {fields: [{fieldId:"school_name",value:{kind:"text",value:"Synthetic School"}},{fieldId:"intro",value:{kind:"text",value:"Hello"}}],routeSeo:[{routeId:"home",title:"Synthetic School"}]};
describe("site manifest", () => {
  test("only exact compiled keys and versions exist", () => { expect(manifest).toBeTruthy(); expect(siteManifest("obhis-v1","1")?.routes).toEqual([{routeId:"home",path:"/"}]); expect(siteManifest("obhis-v1","2")).toBeNull(); expect(siteManifest(manifest.rendererKey,"2")).toBeNull(); });
  test("rejects unknown, duplicate and executable content", () => {
    expect(() => validateSiteContent(content,manifest)).not.toThrow();
    for (const changed of [
      {...content,fields:[...content.fields,content.fields[0]]},
      {...content,fields:[...content.fields,{fieldId:"layout",value:{kind:"text",value:"x"}}]},
      {...content,fields:[{fieldId:"school_name",value:{kind:"text",value:"<script>alert(1)</script>"}},content.fields[1]]},
      {...content,routeSeo:[{routeId:"/secret",title:"x"}]},
      {...content,routeSeo:[{routeId:"home",title:"x",html:"<div />"}]},
    ]) expect(() => validateSiteContent(changed as SiteContentV1,manifest)).toThrow();
  });
});
