import { v } from "convex/values";
import { action, internalQuery } from "../../_generated/server";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { PublicSiteV1, PublicAssetV1, SiteFieldValueV1 } from "@school/shared/site-manifests";
import { siteManifest, routeIdAtPath } from "@school/shared/site-manifests";
import { approvedAsset, currentEvidence, fieldValueDigest, sha256, validatePublication } from "./shared";
import { applicationLinkAtTime } from "../foundation/applicationLinks";
import { currentProjectId, gatewayAuthorized, normalizeHostname, ready } from "./domainRules";

const unavailable = {status: "unavailable" as const};
async function state(ctx: Parameters<typeof validatePublication>[0], hostname: string, now: number, route?: { path?: string; routeId?: string }) {
  const project = currentProjectId(); if (!project) return null;
  const host = await ctx.db.query("schoolDomains").withIndex("by_hostname", q => q.eq("hostname",hostname)).take(2);
  if (host.length !== 1 || host[0].status !== "active" || !ready(host[0],now,project)) return null;
  const domain = host[0];
  const profile = await ctx.db.query("schoolSiteProfiles").withIndex("by_school",q => q.eq("schoolId",domain.schoolId)).unique();
  const canonicalId = profile?.canonicalDomainId;
  const canonical = canonicalId === domain._id ? domain : canonicalId ? await ctx.db.get(canonicalId) : null;
  if (!profile || profile.mode !== "managed" || profile.status !== "published" || !profile.publishedRevisionId || !canonical || canonical.schoolId !== domain.schoolId || canonical.status !== "active" || canonical.canonicalIntent !== "canonical" || !ready(canonical,now,project) || (domain.canonicalIntent === "redirect" && domain.canonicalDomainId !== canonical._id) || (domain.canonicalIntent === "canonical" && domain._id !== canonical._id)) return null;
  const revision = await ctx.db.get(profile.publishedRevisionId);
  if (!revision || revision.schoolId !== domain.schoolId || revision.state !== "published" || !revision.publishedByUserId || revision.rendererKey !== profile.rendererKey || revision.rendererSchemaVersion !== profile.rendererSchemaVersion || !revision.publishedAt) return null;
  const manifest = siteManifest(revision.rendererKey,revision.rendererSchemaVersion); if (!manifest) return null;
  if (route && (route.path !== undefined ? !routeIdAtPath(manifest, route.path) : !manifest.routes.some(r => r.routeId === route.routeId))) return null;
  try {
    const validated = await validatePublication(ctx,profile,revision.content,revision.publishedByUserId,now);
    if (validated.digest !== revision.contentDigest) return null;
    return {domain,canonical,school:validated.school,revision,manifest,assets:validated.assets};
  } catch {return null;}
}
const assetDTO = (asset: { _id: Id<"schoolSiteAssets">; kind: PublicAssetV1["kind"]; altText?: string; decorative: boolean }): PublicAssetV1 => ({id: asset._id, src: `/api/site-assets/${asset._id}`,kind:asset.kind,altText:asset.altText,decorative:asset.decorative});
export const publicAtTime = internalQuery({args: {hostname: v.string(), routeId: v.optional(v.string()), path: v.optional(v.string()), now: v.number()}, handler: async (ctx,args): Promise<{status: "unavailable"} | {status: "available"; site: PublicSiteV1}> => {
  const s = await state(ctx,args.hostname,args.now,args);
  if (!s) return unavailable;
  const {school,revision,domain,canonical,manifest,assets} = s;
  const fields: PublicSiteV1["fields"][number][] = [];
  for (const {fieldId,value} of revision.content.fields) {
    if (value.kind === "asset_ref") {
      const asset = assets.find(row => row._id === value.assetId);
      if (!asset || asset.status !== "published") return unavailable;
      fields.push({fieldId,value:{kind:"asset_ref",asset:assetDTO(asset)}});
    } else if (value.kind === "link_intent") {
      const intent = value.value.kind;
      // Intents without a configured reviewed resolver cannot invent a destination.
      fields.push({fieldId,value:{kind:"link_intent",intent,href:null}});
    } else fields.push({fieldId,value: value as Exclude<SiteFieldValueV1,{kind:"asset_ref" | "link_intent"}>});
  }
  const routeSeo: PublicSiteV1["routeSeo"][number][] = [];
  for (const seo of revision.content.routeSeo) {
    let shareAsset: PublicAssetV1 | undefined;
    if (seo.shareAssetId) {
      const asset = assets.find(row => row._id === seo.shareAssetId);
      if (!asset || asset.status !== "published") return unavailable;
      shareAsset = assetDTO(asset);
    }
    routeSeo.push({routeId:seo.routeId,title:seo.title,description:seo.description,shareAsset});
  }
  // This is the same ApplicationLinkV1 resolver as foundation, with trusted server time.
  const applicationLink = await applicationLinkAtTime(ctx,{schoolSlug:school.slug},args.now);
  return {status:"available",site:{version:"1",schoolSlug:school.slug,rendererKey:revision.rendererKey,rendererSchemaVersion:revision.rendererSchemaVersion,revisionId:revision._id,publishedAt:revision.publishedAt!,canonicalOrigin:`https://${canonical.hostname}`,activeHostname:domain.hostname,redirectToCanonical:domain._id !== canonical._id,routeIds:manifest.routes.map(r=>r.routeId),fields,routeSeo,applicationLink,portal:{availability:"unavailable"}}};
}});
export const resolvePublicSite = action({
  args: {hostname: v.string(), routeId: v.string(), gatewaySecret: v.string()},
  handler: async (ctx,args): Promise<{status: "unavailable"} | {status: "available"; site: PublicSiteV1}> => {
    if (!gatewayAuthorized(args.gatewaySecret)) return unavailable;
    let hostname: string; try {hostname = normalizeHostname(args.hostname); if (hostname !== args.hostname.toLowerCase().replace(/\.$/,"")) return unavailable;} catch {return unavailable;}
    try {return await ctx.runQuery(internal.functions.sites.public.publicAtTime,{hostname,routeId:args.routeId,now:Date.now()});} catch {return unavailable;}
  },
});
export const resolvePublicPath = action({
  args: {hostname: v.string(), path: v.string(), gatewaySecret: v.string()},
  handler: async (ctx,args): Promise<{status: "unavailable"} | {status: "available"; site: PublicSiteV1}> => {
    if (!gatewayAuthorized(args.gatewaySecret) || args.path.length > 1024) return unavailable;
    let hostname: string; try {hostname = normalizeHostname(args.hostname); if (hostname !== args.hostname.toLowerCase().replace(/\.$/,"")) return unavailable;} catch {return unavailable;}
    try {return await ctx.runQuery(internal.functions.sites.public.publicAtTime,{hostname,path:args.path,now:Date.now()});} catch {return unavailable;}
  },
});
export const assetAtTime = internalQuery({args: {hostname:v.string(),assetId:v.id("schoolSiteAssets"),now:v.number()},handler: async (ctx,args) => {
  const s = await state(ctx,args.hostname,args.now); if (!s) return null;
  const {revision,manifest,assets} = s;
  const kind = revision.content.fields.flatMap(f => f.value.kind === "asset_ref" && f.value.assetId === args.assetId ? [manifest.fields.find(def => def.fieldId === f.fieldId)?.assetKind ?? ""] : []).concat(revision.content.routeSeo.some(seo => seo.shareAssetId === args.assetId) ? ["social_share"] : [])[0];
  if (!kind) return null;
  const asset = assets.find(row => row._id === args.assetId);
  if (!asset || asset.kind !== kind || asset.status !== "published") return null;
  return {storageId:asset.storageId,mediaType:asset.mediaType};
}});
// Lightweight post-fetch TOCTOU revocation check for streamWebsiteAsset.
// Re-verifies domain/canonical readiness, active school, published profile/revision,
// and target asset evidence without re-validating every unrelated field/asset on the site.
export const verifyAssetStillActive = internalQuery({
  args: {
    hostname: v.string(),
    assetId: v.id("schoolSiteAssets"),
    storageId: v.id("_storage"),
    mediaType: v.string(),
    now: v.number(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const project = currentProjectId();
    if (!project) return false;
    const host = await ctx.db
      .query("schoolDomains")
      .withIndex("by_hostname", q => q.eq("hostname", args.hostname))
      .take(2);
    if (host.length !== 1 || host[0].status !== "active" || !ready(host[0], args.now, project)) return false;
    const domain = host[0];
    const [school, profile] = await Promise.all([
      ctx.db.get(domain.schoolId),
      ctx.db.query("schoolSiteProfiles").withIndex("by_school", q => q.eq("schoolId", domain.schoolId)).unique(),
    ]);
    if (!school || school.status !== "active" || !profile || profile.mode !== "managed" || profile.status !== "published" || !profile.publishedRevisionId) {
      return false;
    }
    const canonicalId = profile.canonicalDomainId;
    const [canonical, revision] = await Promise.all([
      canonicalId === domain._id ? Promise.resolve(domain) : canonicalId ? ctx.db.get(canonicalId) : Promise.resolve(null),
      ctx.db.get(profile.publishedRevisionId),
    ]);
    if (!canonical || canonical.schoolId !== domain.schoolId || canonical.status !== "active" || canonical.canonicalIntent !== "canonical" || !ready(canonical, args.now, project) || (domain.canonicalIntent === "redirect" && domain.canonicalDomainId !== canonical._id) || (domain.canonicalIntent === "canonical" && domain._id !== canonical._id)) {
      return false;
    }
    if (!revision || revision.schoolId !== domain.schoolId || revision.state !== "published" || !revision.publishedByUserId || revision.rendererKey !== profile.rendererKey || revision.rendererSchemaVersion !== profile.rendererSchemaVersion || !revision.publishedAt) {
      return false;
    }
    const manifest = siteManifest(revision.rendererKey, revision.rendererSchemaVersion);
    if (!manifest) return false;
    const fieldRef = revision.content.fields.find(f => f.value.kind === "asset_ref" && f.value.assetId === args.assetId);
    const fieldDef = fieldRef ? manifest.fields.find(def => def.fieldId === fieldRef.fieldId) : undefined;
    const seoRef = revision.content.routeSeo.some(seo => seo.shareAssetId === args.assetId);
    const kind = fieldDef?.assetKind ?? (seoRef ? "social_share" : "");
    if (!kind) return false;
    try {
      const altDef = fieldDef?.altFieldId ? manifest.fields.find(def => def.fieldId === fieldDef.altFieldId) : undefined;
      const altValue = fieldDef?.altFieldId ? revision.content.fields.find(f => f.fieldId === fieldDef.altFieldId)?.value : undefined;
      const [asset, altEvidence] = await Promise.all([
        approvedAsset(ctx, domain.schoolId, args.assetId, kind, args.now, revision.publishedByUserId),
        altDef?.evidence && altValue
          ? (async () => {
              const digest = await sha256(fieldValueDigest(altValue));
              const subject = `v1:${manifest.rendererKey}:${manifest.schemaVersion}:${altDef.fieldId}:${digest}`;
              return currentEvidence(ctx, domain.schoolId, "site_content", subject, altDef.evidence!, args.now, revision.publishedByUserId);
            })()
          : Promise.resolve(true),
      ]);
      if (asset.kind !== kind || asset.status !== "published" || asset.storageId !== args.storageId || asset.mediaType !== args.mediaType) {
        return false;
      }
      if (fieldDef?.altFieldId) {
        if (altValue?.kind !== "text" || asset.decorative || !asset.altText || asset.altText !== altValue.value || !altEvidence) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  },
});
