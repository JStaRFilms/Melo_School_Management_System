import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Id, Doc } from "../../_generated/dataModel";
import { requireSchoolCapabilityV1, resolveSchoolMembershipV1 } from "../foundation/auth";
import type { AdmissionsPermissionV1 } from "@school/shared/admissions-foundation";
import { canonicalSiteContent, canonicalSiteFieldValue, siteManifest, validateSiteContent } from "@school/shared/site-manifests";
import type { SiteContentV1 } from "@school/shared/site-manifests";

export type SiteCtx = MutationCtx | QueryCtx;
export function deny(): never { throw new ConvexError("Not found or access denied"); }
export async function schoolActor(ctx: SiteCtx, schoolId: Id<"schools">, capability: AdmissionsPermissionV1, now: number) {
  const school = await ctx.db.get(schoolId);
  const membership = await resolveSchoolMembershipV1(ctx, schoolId);
  if (!school || school.status !== "active" || !membership) return deny();
  await requireSchoolCapabilityV1(ctx, membership, capability, {}, now);
  return membership.userId;
}
export async function ownedProfile(ctx: SiteCtx, schoolId: Id<"schools">) {
  const profile = await ctx.db.query("schoolSiteProfiles").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique();
  if (!profile || profile.mode !== "managed" || !profile.rendererKey || !profile.rendererSchemaVersion || !siteManifest(profile.rendererKey, profile.rendererSchemaVersion)) return deny();
  return profile;
}
export function checkedContent(profile: Doc<"schoolSiteProfiles">, content: SiteContentV1) {
  const manifest = siteManifest(profile.rendererKey ?? "", profile.rendererSchemaVersion ?? "");
  if (!manifest) return deny();
  validateSiteContent(content, manifest);
  return manifest;
}
export async function sha256(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
}
export function fieldValueDigest(value: SiteContentV1["fields"][number]["value"]) { return canonicalSiteFieldValue(value); }
export function contentCanonical(content: SiteContentV1) { return canonicalSiteContent(content); }
// Site asset keys and persisted checksums use hex. Convex storage has returned
// both base64 and hex SHA-256 metadata across supported test/runtime versions.
export function storageDigest(value: string): string | null {
  if (/^[a-fA-F0-9]{64}$/.test(value)) return value.toLowerCase();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) return null;
  const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  if (bytes.length !== 32 || btoa(String.fromCharCode(...bytes)) !== value) return null;
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
export function assetSubject(asset: Doc<"schoolSiteAssets">) { return `v1:${asset._id}:${asset.checksum}`; }
export function evidenceValid(row: Doc<"schoolApprovalEvidence">, now: number): boolean {
  if (row.revokedAt !== undefined || !row.approvedByUserId || !Number.isFinite(row.approvedAt) || row.approvedAt > now) return false;
  if (row.validity === "until_revoked") return row.expiresAt === undefined && (row.sourceKind === "owner_attestation" || row.sourceKind === "document_review");
  return row.expiresAt !== undefined && Number.isFinite(row.expiresAt) && row.expiresAt > now;
}
export async function currentEvidence(ctx: SiteCtx, schoolId: Id<"schools">, subjectType: string, subjectKey: string, approvalClass: Doc<"schoolApprovalEvidence">["approvalClass"], now: number, publisher?: Id<"users">, evidenceId?: Id<"schoolApprovalEvidence">) {
  const rows = await ctx.db.query("schoolApprovalEvidence").withIndex("by_school_and_subject_type_and_subject_key", q => q.eq("schoolId", schoolId).eq("subjectType", subjectType).eq("subjectKey", subjectKey)).order("desc").take(101);
  if (rows.length > 100) return null;
  // Select before checking validity or publisher independence. A later withdrawal,
  // expiry or self-approval must not revive an older approval for the same value.
  const row = rows.find(row => row.approvalClass === approvalClass);
  return row && (!evidenceId || row._id === evidenceId) && row.approvedByUserId !== publisher && evidenceValid(row, now) ? row : null;
}
export async function approvedAsset(ctx: SiteCtx, schoolId: Id<"schools">, assetId: Id<"schoolSiteAssets">, kind: string, now: number, publisher: Id<"users">) {
  const asset = await ctx.db.get(assetId);
  if (!asset || asset.schoolId !== schoolId || asset.kind !== kind || asset.uploadProvenance !== "website_direct_upload_v1" || asset.rightsStatus !== "approved" || asset.status === "retired" || !asset.approvalEvidenceId || asset.childApplicability === "unknown" || !asset.childApplicability) return deny();
  if (asset.childApplicability === "contains_children" && !asset.childConsentEvidenceId) return deny();
  const subject = assetSubject(asset);
  const [metadata, rights, assertions, consent] = await Promise.all([
    ctx.db.system.get("_storage", asset.storageId),
    currentEvidence(ctx, schoolId, "site_asset_rights", subject, "privacy", now, publisher, asset.approvalEvidenceId),
    ctx.db.query("schoolApprovalEvidence").withIndex("by_school_and_subject_type_and_subject_key", q => q.eq("schoolId", schoolId).eq("subjectType", "site_asset_child_applicability").eq("subjectKey", subject)).order("desc").take(101),
    asset.childApplicability === "contains_children"
      ? currentEvidence(ctx, schoolId, "site_asset_child_consent", subject, "privacy", now, publisher, asset.childConsentEvidenceId)
      : Promise.resolve(null),
  ]);
  if (!metadata || storageDigest(metadata.sha256) !== asset.checksum || metadata.size !== asset.byteSize || (metadata.contentType !== undefined && metadata.contentType !== asset.mediaType)) return deny();
  if (!rights || (rights.validity === "until_revoked"
    ? asset.rightsExpiresAt !== undefined
    : asset.rightsExpiresAt === undefined || !Number.isFinite(asset.rightsExpiresAt) || asset.rightsExpiresAt <= now)) return deny();
  if (assertions.length > 100) return deny();
  // Latest explicit assertion for this classification wins. An older assertion
  // cannot silently revive after a changed classification or a revocation.
  const assertion = assertions.find(row => row.approvalClass === "privacy");
  if (!assertion || !assertion.evidenceReference.startsWith(`${asset.childApplicability}: `) || assertion.approvedByUserId === publisher || !evidenceValid(assertion, now)) return deny();
  if (asset.childApplicability === "contains_children" && !consent) return deny();
  return asset;
}
export async function validatePublication(ctx: SiteCtx, profile: Doc<"schoolSiteProfiles">, content: SiteContentV1, publisher: Id<"users">, now: number) {
  const manifest = checkedContent(profile, content);
  const school = await ctx.db.get(profile.schoolId);
  if (!school || school.status !== "active") return deny();
  const manifestFieldsById = new Map(manifest.fields.map(f => [f.fieldId, f]));
  const contentFieldsById = new Map(content.fields.map(f => [f.fieldId, f.value]));
  for (const {fieldId, value} of content.fields) {
    // The synthetic name must also agree with the school's persisted identity.
    // A reviewer cannot authorize an unrelated name by attaching a note alone.
    if (fieldId === "school_name" && (value.kind !== "text" || value.value !== school.name)) return deny();
  }
  const [fieldResults, seoAssets, digest] = await Promise.all([
    Promise.all(
      content.fields.map(async ({fieldId, value}) => {
        const def = manifestFieldsById.get(fieldId)!;
        const [evidence, asset] = await Promise.all([
          def.evidence
            ? (async () => {
                const valueDigest = await sha256(fieldValueDigest(value));
                const subject = `v1:${manifest.rendererKey}:${manifest.schemaVersion}:${fieldId}:${valueDigest}`;
                const row = await currentEvidence(ctx, profile.schoolId, "site_content", subject, def.evidence!, now, publisher);
                if (!row) return deny();
                return row;
              })()
            : Promise.resolve(null),
          value.kind === "asset_ref"
            ? approvedAsset(ctx, profile.schoolId, value.assetId as Id<"schoolSiteAssets">, def.assetKind ?? "", now, publisher)
            : Promise.resolve(null),
        ]);
        if (asset && def.altFieldId) {
          const reviewedAlt = contentFieldsById.get(def.altFieldId);
          // This text field has its own exact digest approval. Neither upload nor
          // image rights approval authorizes editor-supplied child names or copy.
          if (reviewedAlt?.kind !== "text" || asset.decorative || !asset.altText || asset.altText !== reviewedAlt.value) return deny();
        }
        return {
          evidenceId: evidence?._id ?? null,
          asset,
          sensitive: def.evidence === "sensitive_public" || value.kind === "asset_ref",
        };
      }),
    ),
    Promise.all(
      content.routeSeo.map(seo =>
        seo.shareAssetId
          ? approvedAsset(ctx, profile.schoolId, seo.shareAssetId as Id<"schoolSiteAssets">, "social_share", now, publisher)
          : Promise.resolve(null),
      ),
    ),
    sha256(contentCanonical(content)),
  ]);
  const evidenceIds: Id<"schoolApprovalEvidence">[] = [];
  const assets: Doc<"schoolSiteAssets">[] = [];
  let sensitive = false;
  for (const item of fieldResults) {
    if (item.evidenceId) evidenceIds.push(item.evidenceId);
    if (item.asset) assets.push(item.asset);
    if (item.sensitive) sensitive = true;
  }
  for (const asset of seoAssets) {
    if (asset) {
      assets.push(asset);
      sensitive = true;
    }
  }
  // These documents are valid only in this transaction's snapshot, never across requests.
  return { evidenceIds, sensitive, digest, assets, school };
}
