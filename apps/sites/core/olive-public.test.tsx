import { describe, expect, it, vi } from "vitest";
import { publishedSiteIcon, seo } from "./seo";
import manifest from "../app/manifest";
const gateway = vi.hoisted(() => vi.fn());
vi.mock("./gateway", () => ({resolvePath:gateway}));
vi.mock("next/headers", () => ({headers:async () => new Headers({host:"fictional.example.edu"})}));
import { renderToStaticMarkup } from "react-dom/server";
import { siteManifest, type PublicSiteV1 } from "@school/shared/site-manifests";
import { admitSite } from "./public";
import { hasRenderer, renderSite } from "./registry";

const descriptor = siteManifest("obhis-v1", "1")!;
const base: PublicSiteV1 = {
  version:"1",schoolSlug:"fictional-school",rendererKey:"obhis-v1",rendererSchemaVersion:"1",revisionId:"revision-1",publishedAt:1700000000000,
  canonicalOrigin:"https://fictional.example.edu",activeHostname:"fictional.example.edu",redirectToCanonical:false,routeIds:["home"],routeSeo:[],
  fields: descriptor.fields.filter(def => def.required).map((def,i) => ({fieldId:def.fieldId,value:def.kind === "asset_ref" ? {kind:"asset_ref" as const,asset:{id:`asset_${String(i).padStart(8,"0")}`,src:`/api/site-assets/asset_${String(i).padStart(8,"0")}`,kind:def.assetKind as "logo" | "hero" | "gallery",decorative:false,altText:`Published ${def.fieldId} alt`}} : {kind:"text" as const,value:def.fieldId === "phone" ? "+2348057755997" : def.fieldId === "email" ? "fictional@example.edu" : def.fieldId === "primary_color" ? "#176c49" : def.fieldId === "accent_color" ? "#39bcd3" : def.fieldId.endsWith("_alt") ? `Published ${def.fieldId.slice(0, -4)} alt` : `Published ${def.fieldId}`}})),
  applicationLink:{version:"1",schoolSlug:"fictional-school",href:"",availability:"unavailable",intakeSlug:null,opensAt:null,closesAt:null},portal:{availability:"unavailable"},
};
function output(site: PublicSiteV1) {
  const result = admitSite({status:"available",site},"home",site.activeHostname);
  if (result.status !== "available") return null;
  expect(hasRenderer(result.site)).toBe(true);
  const page = renderSite(result.site,"home");
  return page ? renderToStaticMarkup(page) : null;
}
describe("Olive public renderer", () => {
  it("uses the published logo by default, supports a host-bound favicon override and keeps old configs valid", async () => {
    const admitted = admitSite({status:"available",site:base},"home",base.activeHostname);
    expect(admitted.status).toBe("available");
    if (admitted.status !== "available") throw Error("Old config rejected");
    const logo = base.fields.find(f => f.fieldId === "school_logo")?.value;
    if (logo?.kind !== "asset_ref") throw Error("Missing logo");
    const originalIcon = `${logo.asset.src}?v=${base.publishedAt}`;
    expect(publishedSiteIcon(admitted.site)).toBe(originalIcon);
    expect(seo(admitted.site,"home").icons).toEqual({icon:originalIcon,apple:originalIcon});
    gateway.mockResolvedValue(admitted);
    expect((await manifest()).icons).toEqual([{src:originalIcon,purpose:"any"}]);
    const republished = admitSite({status:"available",site:{...base,publishedAt:base.publishedAt + 1}},"home",base.activeHostname);
    if (republished.status !== "available") throw Error("Republished config rejected");
    expect(publishedSiteIcon(republished.site)).toBe(`${logo.asset.src}?v=${base.publishedAt + 1}`);
    const override = {fieldId:"site_favicon",value:{kind:"asset_ref" as const,asset:{id:"favicon_00000001",src:"/api/site-assets/favicon_00000001",kind:"favicon" as const,decorative:true}}};
    const newer = {...base,fields:[...base.fields,override]};
    const withIcon = admitSite({status:"available",site:newer},"home",base.activeHostname);
    expect(withIcon.status).toBe("available");
    if (withIcon.status !== "available") throw Error("Favicon rejected");
    const customIcon = `${override.value.asset.src}?v=${newer.publishedAt}`;
    expect(seo(withIcon.site,"home").icons).toEqual({icon:customIcon,apple:customIcon});
    gateway.mockResolvedValue(withIcon);
    expect((await manifest()).icons).toEqual([{src:customIcon,purpose:"any"}]);
    expect(publishedSiteIcon(admitted.site)).toBe(originalIcon); // No live draft/Admin mutation.
    expect(admitSite({status:"available",site:newer},"home","other.example.edu").status).toBe("unavailable");
    const bad = {...override,value:{...override.value,asset:{...override.value.asset,src:"https://private-storage.test/logo"}}};
    expect(admitSite({status:"available",site:{...base,fields:[...base.fields,bad]}},"home",base.activeHostname).status).toBe("unavailable");
    gateway.mockResolvedValue({status:"unavailable"});
    expect((await manifest()).icons).toBeUndefined();
    gateway.mockResolvedValue({status:"available",site:{...withIcon.site,redirectToCanonical:true}});
    expect((await manifest()).icons).toBeUndefined();
    const withoutAssets = admitSite({
      status: "available",
      site: {
        ...base,
        rendererKey: "school-core-synthetic-v1",
        routeIds: ["home", "about", "contact"],
        fields: [
          { fieldId: "school_name", value: { kind: "text", value: "Synthetic School" } },
          { fieldId: "intro", value: { kind: "text", value: "Published intro" } },
        ],
      },
    }, "home", base.activeHostname);
    expect(withoutAssets.status).toBe("available");
    if (withoutAssets.status !== "available") throw Error("Assetless site rejected");
    expect(publishedSiteIcon(withoutAssets.site)).toBeUndefined();
    expect(seo(withoutAssets.site, "home").icons).toEqual({ icon: "/melo-favicon.png" });
  });
  it("renders published copy, contact, captions and first-party assets, never private routes", () => {
    const html = output(base)!;
    expect(html).toContain("Published intro");
    expect(html).toContain("Published campus_abuja");
    expect(html).toContain("Published caption_friends");
    expect(html).toContain("fictional@example.edu");
    expect(html).toContain("/api/site-assets/asset_");
    expect(html).not.toContain("/review/obhis/assets");
    expect(html).not.toContain("docs/mockups");
    expect(html).not.toContain("facebook.com");
    expect(html).not.toContain("Apply online");
    expect(html).not.toContain("donation-qr-space");
    expect(html).toContain("Published donations_intro");
    const changed = {...base,fields:base.fields.map(f => f.fieldId === "intro" ? {fieldId:f.fieldId,value:{kind:"text" as const,value:"Changed approved introduction"}} : f)};
    expect(output(changed)).toContain("Changed approved introduction");
    expect(output(changed)).not.toContain("Published intro");
    const open = {...base,applicationLink:{...base.applicationLink,href:"https://apply.example.edu/s/fictional-school",availability:"open" as const}};
    expect(output(open)).toContain('href="https://apply.example.edu/s/fictional-school"');
    expect(output({...open,applicationLink:{...open.applicationLink,availability:"paused"}})).not.toContain("Apply online");
  });
  it("defers inactive welcome artwork and photographs while keeping the initial hero eager", () => {
    const html = output(base)!;
    const artwork = html.match(/<img\b[^>]*data-scene-src="[^"]+"[^>]*>/)?.[0];
    expect(artwork).toBeDefined();
    expect(artwork).not.toMatch(/\ssrc=/);
    expect(artwork).toContain('width="1402" height="700"');
    expect(artwork).toContain('alt="Published you_hero alt"');
    expect(html).toContain('fetchPriority="high"');
    const images = html.match(/<img\b[^>]*data-hero-photo="\d"[^>]*>/g)!;
    expect(images).toHaveLength(5);
    expect(images[0]).toContain('loading="eager"');
    expect(images[0]).not.toContain('hidden=""');
    for (const image of images.slice(1)) {
      expect(image).toContain('loading="lazy"');
      expect(image).toContain('hidden=""');
    }
  });
  it("keeps public donations neutral when the approved notice closes donations", () => {
    const closed = {...base,fields:base.fields.map(f => f.fieldId === "donations_intro" ? {fieldId:f.fieldId,value:{kind:"text" as const,value:"Donations are closed and are not accepted"}} : f)};
    const section = output(closed)!.split('id="donations"')[1].split("</section>")[0];
    expect(section).toContain('id="donations-heading">Donations</h2>');
    expect(section).toContain("Donations are closed and are not accepted");
    expect(section).not.toContain("Support ");
    expect(section).not.toContain("<a ");
    expect(section).not.toContain("<img ");
    expect(section).not.toContain("donation-qr-space");
  });
  it("does not append operational advice to approved visit or closed-application copy", () => {
    const closed = {...base,fields:base.fields.map(f => f.fieldId === "application_notice" ? {fieldId:f.fieldId,value:{kind:"text" as const,value:"Applications are closed; do not contact us"}} : f)};
    const html = output(closed)!;
    const application = html.split('id="application-guide"')[1].split("</details>")[0];
    expect(application).toContain("Applications are closed; do not contact us");
    expect(application).not.toContain("contact information below");
    expect(application).not.toContain('href="#contact"');
    const visit = html.split('id="visit-guide"')[1].split("</details>")[0];
    expect(visit).toContain("Published visit_address");
    expect(visit).not.toContain("Find us at");
    expect(visit).not.toContain("Have a question");
    expect(visit).not.toContain('href="#contact"');
  });
  it("keeps the values accent readable on the fixed ink chapter", () => {
    expect(output(base)).toContain("--values-accent:#39bcd3");
    const dark = {...base,fields:base.fields.map(f => f.fieldId === "accent_color" ? {fieldId:f.fieldId,value:{kind:"text" as const,value:"#142c38"}} : f)};
    expect(output(dark)).toContain("--values-accent:#ffffff");
  });
  it("allows metadata only from approved visible copy", () => {
    const approved = {...base,routeSeo:[{routeId:"home",title:"Published school_name",description:"Published intro"}]};
    expect(output(approved)).not.toBeNull();
    expect(output({...base,routeSeo:[{routeId:"home",title:"Unreviewed award claim"}]})).toBeNull();
    expect(output({...base,routeSeo:[{routeId:"home",description:"Unreviewed medical claim"}]})).toBeNull();
    expect(output({...base,routeSeo:[{routeId:"home",shareAsset:{id:"asset_00000001",src:"/api/site-assets/asset_00000001",kind:"social_share",decorative:false,altText:"Unreviewed child name"}}]})).toBeNull();
  });
  it("denies unknown versions, missing fields, malformed contacts, theme and image metadata", () => {
    expect(output({...base,rendererSchemaVersion:"2"})).toBeNull();
    expect(output({...base,fields:base.fields.filter(f => f.fieldId !== "intro")})).toBeNull();
    for (const [fieldId,value] of [["phone","tel:evil"],["email","bad address"],["email","test?subject=leak@example.edu"],["email","a..b@example.edu"],["email",".a@example.edu"],["email","a.@example.edu"],["email","a%0D%0ABcc%3Aother@example.edu"],["email","a%25other@example.edu"],["primary_color","url(evil)"],["accent_color","#00000000"]]) {
      expect(output({...base,fields:base.fields.map(f => f.fieldId === fieldId ? {fieldId,value:{kind:"text" as const,value}} : f)})).toBeNull();
    }
    const firstImage = base.fields.find(f => f.value.kind === "asset_ref")!;
    expect(output({...base,fields:base.fields.map(f => f === firstImage ? {...f,value:{...f.value,asset:{...('asset' in f.value ? f.value.asset : {}),id:"asset_00000001",src:"/review/obhis/assets/school-logo",kind:"logo" as const,decorative:false,altText:"Alt"}}} : f)})).toBeNull();
    expect(output({...base,fields:base.fields.map(f => f === firstImage ? {...f,value:{kind:"asset_ref" as const,asset:{id:"asset_00000001",src:"/api/site-assets/asset_00000001",kind:"logo" as const,decorative:true}}} : f)})).toBeNull();
    expect(output({...base,fields:base.fields.map(f => f === firstImage ? {...f,value:{kind:"asset_ref" as const,asset:{id:"asset_00000001",src:"/api/site-assets/asset_00000001",kind:"logo" as const,decorative:false}}} : f)})).toBeNull();
    expect(output({...base,rendererKey:"private-local-review"})).toBeNull();
    expect(output({...base, fields:base.fields.map(f => f.fieldId === "school_logo_alt" ? {fieldId:f.fieldId,value:{kind:"text" as const,value:"Unreviewed identifying text"}} : f)})).toBeNull();
  });
});
