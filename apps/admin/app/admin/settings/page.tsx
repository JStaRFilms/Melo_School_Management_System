"use client";

import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useAction, useMutation, useQuery } from "convex/react";
import { isConvexConfigured } from "@/convex-runtime";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { DEFAULT_REPORT_AUTHORITY_TITLE, REPORT_AUTHORITY_TITLE_MAX_LENGTH, REPORT_AUTHORITY_TITLE_MIN_LENGTH } from "@school/shared/report-authority";
import { deriveSchoolTheme, normalizeThemeColor } from "@school/shared/theme";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { BranchBrandingEditor } from "../group/GroupBranding";
import { SettingsNavigationTabs } from "./components/SettingsNavigationTabs";
import { CommunicationsSettingsCard } from "./components/CommunicationsSettingsCard";
import { MAX_SCHOOL_IMAGE_BYTES, SCHOOL_IMAGE_TYPES, SchoolReportAssets } from "./components/SchoolReportAssets";
import { SchoolReportTemplatePicker } from "./components/SchoolReportTemplatePicker";
import { useAuth } from "@/AuthProvider";
import { useSchoolBranding } from "@/StaffWorkspace";
import { hasEffectiveCapability } from "@school/shared";
import type { ReportCardTemplateId } from "@school/shared/report-card-pdf";
import {
  Upload,
  Trash2,
  Save,
  Palette,
  Mail,
  Phone,
  MapPin,
  Sparkles,
  Lock,
  Copy,
  Check,
  Loader2,
} from "lucide-react";

const schoolBranding = api.functions.academic.schoolBranding;

const AUTHORITY_TITLE_SUGGESTIONS = [DEFAULT_REPORT_AUTHORITY_TITLE, "Principal", "Head of School", "Proprietress", "Director"];

const PRESET_PALETTES = [
  { name: "Slate Navy & Amber Gold", primary: "#0f172a", accent: "#d97706" },
  { name: "Royal Blue & Gold", primary: "#1e3a8a", accent: "#f59e0b" },
  { name: "Emerald & Gold", primary: "#064e3b", accent: "#eab308" },
  { name: "Burgundy & Rose", primary: "#881337", accent: "#f43f5e" },
  { name: "Classic Obsidian & Sky", primary: "#020617", accent: "#0284c7" },
  { name: "Deep Indigo & Violet", primary: "#312e81", accent: "#8b5cf6" },
];

export default function SchoolSettingsPage() {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : null;
  if (!schoolId) return <p role="status" className="p-6 text-sm text-ui-fg-muted">Loading school settings...</p>;
  const canViewCommsSettings =
    hasEffectiveCapability(workspaceAccess, "settings.general.view") ||
    hasEffectiveCapability(workspaceAccess, "settings.general.edit") ||
    hasEffectiveCapability(workspaceAccess, "comms.parents.send") ||
    hasEffectiveCapability(workspaceAccess, "comms.outbox.view") ||
    hasEffectiveCapability(workspaceAccess, "academic.report_cards.publish_final");
  return <SchoolSettings key={schoolId} schoolId={schoolId}
    canEditProfile={hasEffectiveCapability(workspaceAccess, "settings.general.edit")}
    canManageBranding={hasEffectiveCapability(workspaceAccess, "settings.branding.manage")}
    canViewCommsSettings={canViewCommsSettings} />;
}

function SchoolSettings({ schoolId, canEditProfile, canManageBranding, canViewCommsSettings }: {
  schoolId: Id<"schools">;
  canEditProfile: boolean;
  canManageBranding: boolean;
  canViewCommsSettings: boolean;
}) {
  const { provided: hasShellBranding, schoolBranding: shellBranding } = useSchoolBranding();
  const useShellBranding = hasShellBranding && shellBranding?.schoolId === schoolId;
  const queriedBranding = useQuery(
    schoolBranding.getCurrentSchoolBranding,
    !useShellBranding && isConvexConfigured() ? { schoolId } : "skip",
  );
  const branding = useShellBranding ? shellBranding : queriedBranding;
  const updateProfile = useMutation(schoolBranding.updateSchoolProfile);
  const saveSchoolLogo = useAction(schoolBranding.saveSchoolLogo);
  const removeSchoolLogo = useMutation(schoolBranding.removeSchoolLogo);
  const canEditHeadTeacherName = canEditProfile || canManageBranding;

  // Form states
  const [name, setName] = useState("");
  const [motto, setMotto] = useState("");
  const [headTeacherName, setHeadTeacherName] = useState<string>();
  const [reportAuthorityTitle, setReportAuthorityTitle] = useState<string>();
  const [authorityTitleError, setAuthorityTitleError] = useState(false);
  const savedAuthorityTitle = branding?.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE;
  const authorityTitle = reportAuthorityTitle ?? savedAuthorityTitle;
  const updateAuthorityTitle = (title: string) => {
    setReportAuthorityTitle(title);
    setAuthorityTitleError(false);
  };
  const [reportCardTemplateId, setReportCardTemplateId] = useState<ReportCardTemplateId>();
  const [primaryColor, setPrimaryColor] = useState("#0f172a");
  const [accentColor, setAccentColor] = useState("#d97706");
  const [contactEmail, setContactEmail] = useState("");
  const [contactEmailDirty, setContactEmailDirty] = useState(false);
  const [contactPhone, setContactPhone] = useState("");
  const [address, setAddress] = useState("");

  // Logo upload state
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [isLogoRemovalOpen, setIsLogoRemovalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);

  const brandingInitialized = useRef(false);

  useEffect(() => {
    if (brandingInitialized.current) return;
    if (branding) {
      setName(branding.name || "");
      setMotto(branding.motto || "");
      setPrimaryColor(branding.theme?.primaryColor || "#0f172a");
      setAccentColor(branding.theme?.accentColor || "#d97706");
      setContactEmail(branding.contactEmail || "");
      setContactPhone(branding.contactPhone || "");
      setAddress(branding.address || "");
      brandingInitialized.current = true;
    }
  }, [branding]);

  useEffect(() => {
    if (!branding || contactEmailDirty) return;
    setContactEmail(branding.contactEmail || "");
  }, [branding, contactEmailDirty]);

  const normalizedPrimary = normalizeThemeColor(primaryColor);
  const normalizedAccent = normalizeThemeColor(accentColor);
  const previewTokens = useMemo(
    () => deriveSchoolTheme(normalizedPrimary, normalizedAccent),
    [normalizedPrimary, normalizedAccent],
  );
  const themeCanSave = Boolean(normalizedPrimary && normalizedAccent);

  const logoPreviewUrl = useMemo(() => {
    if (logoFile) {
      return URL.createObjectURL(logoFile);
    }
    return branding?.logoUrl ?? null;
  }, [logoFile, branding?.logoUrl]);

  useEffect(() => {
    return () => {
      if (logoFile && logoPreviewUrl && logoPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(logoPreviewUrl);
      }
    };
  }, [logoFile, logoPreviewUrl]);

  const handleCopySlug = () => {
    if (branding?.slug) {
      navigator.clipboard.writeText(branding.slug);
      setCopiedSlug(true);
      setTimeout(() => setCopiedSlug(false), 2000);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branding || !canEditHeadTeacherName || isSaving) return;
    const title = canManageBranding ? reportAuthorityTitle?.trim() : undefined;
    if (title && (title.length < REPORT_AUTHORITY_TITLE_MIN_LENGTH || title.length > REPORT_AUTHORITY_TITLE_MAX_LENGTH || /[\r\n]/.test(title))) {
      setAuthorityTitleError(true);
      return;
    }
    if (canEditProfile && !name.trim()) {
      appToast.warning("School name required", {
        description: "Please enter your official school name.",
      });
      return;
    }
    if (!normalizedPrimary || !normalizedAccent) {
      appToast.warning("Use a valid brand colour", {
        description: "Enter a 3- or 6-digit hex colour for both Primary and Accent so a safe theme can be derived.",
      });
      return;
    }

    setIsSaving(true);
    try {
      // 1. Upload logo if new file chosen
      if (logoFile && canManageBranding) {
        if (!SCHOOL_IMAGE_TYPES.includes(logoFile.type)) {
          throw new Error("Use a valid PNG, JPEG, or WebP school crest.");
        }
        if (logoFile.size > MAX_SCHOOL_IMAGE_BYTES) {
          throw new Error("School crests must be smaller than 768 KB.");
        }

        await saveSchoolLogo({
          schoolId,
          bytes: await logoFile.arrayBuffer(),
          logoFileName: logoFile.name,
          logoContentType: logoFile.type,
        });
        setLogoFile(null);
      }

      // 2. Update profile details
      await updateProfile({
        schoolId,
        name: canEditProfile ? name.trim() : branding.name,
        motto: canEditProfile ? motto.trim() || undefined : branding.motto,
        headTeacherName,
        ...(title === undefined ? {} : { reportAuthorityTitle: title }),
        reportCardTemplateId: canManageBranding ? reportCardTemplateId : undefined,
        theme: canManageBranding
          ? {
              primaryColor: normalizedPrimary,
              accentColor: normalizedAccent,
            }
          : undefined,
        ...(canEditProfile && contactEmailDirty
          ? { contactEmail: contactEmail.trim() }
          : {}),
        contactPhone: canEditProfile ? contactPhone.trim() || undefined : branding.contactPhone,
        address: canEditProfile ? address.trim() || undefined : branding.address,
      });
      setHeadTeacherName(undefined);
      setReportAuthorityTitle(undefined);
      setReportCardTemplateId(undefined);
      setContactEmailDirty(false);

      appToast.success("Settings saved");
    } catch (err) {
      appToast.error("Failed to save settings", {
        description: getErrorMessage(err, "Could not update school profile."),
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveCurrentLogo = async () => {
    setIsSaving(true);
    try {
      await removeSchoolLogo({ schoolId });
      setIsLogoRemovalOpen(false);
      appToast.success("Logo removed");
    } catch (err) {
      appToast.error("Failed to remove logo", {
        description: getErrorMessage(err, "Could not delete logo."),
      });
    } finally {
      setIsSaving(false);
    }
  };

  if (!branding) {
    return (
      <div className={workspaceContentClass}>
        <div className="rounded-2xl border border-ui-border bg-ui-surface p-12 text-center shadow-xs">
          <p className="text-sm text-ui-fg-muted font-medium">Loading school settings...</p>
        </div>
      </div>
    );
  }

  const saveButton = (
    <button type="submit" form="school-settings-form" className={workspacePrimaryClass}
      disabled={isSaving || (!canEditProfile && !canManageBranding) || (canManageBranding && !themeCanSave)}>
      {isSaving ? <><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Saving…</>
        : <><Save aria-hidden="true" className="h-4 w-4" /> Save settings</>}
    </button>
  );
  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Operations / School settings" title="School profile and branding"
        description="Manage school details, colours and the assets used on reports."
        actions={<div className="hidden sm:block">{saveButton}</div>} />
      <SettingsNavigationTabs />

      <form id="school-settings-form" aria-label="School profile and branding" onSubmit={handleSaveProfile} className="grid items-start gap-3.5 xl:grid-cols-[minmax(0,4fr)_minmax(0,6fr)]">
        <div className="min-w-0 space-y-3.5">
        {/* Section 1: Official Identity */}
        <div className="rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-2xs space-y-5">
          <h2 className="text-[17px] font-extrabold tracking-tight">School details</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted">
                Official School Name *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!canEditProfile}
                placeholder="e.g. Meridian Crest Academy"
                className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2.5 text-sm font-semibold text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none"
              />
              <p className="text-[11px] text-ui-fg-muted">
                Displayed on official transcripts, student portal navigation, and invoice letterheads.
              </p>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted">
                School Motto / Tagline
              </label>
              <input
                type="text"
                value={motto}
                onChange={(e) => setMotto(e.target.value)}
                disabled={!canEditProfile}
                placeholder="e.g. Nurturing Intellectual Depth, Character, and Global Leadership."
                className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2.5 text-sm text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none"
              />
              <p className="text-[11px] text-ui-fg-muted">
                Printed beneath the school crest on official report cards, fee receipts, and portal headers.
              </p>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted">
                School URL identifier
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={branding.slug}
                    readOnly
                    className="w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 py-2 text-xs font-mono text-ui-fg-muted cursor-not-allowed pr-8"
                  />
                  <Lock className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ui-fg-muted" />
                </div>
                <button
                  type="button"
                  onClick={handleCopySlug}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-ui-border bg-ui-surface text-xs font-bold text-ui-fg hover:bg-ui-surface-subtle transition-colors"
                >
                  {copiedSlug ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-status-success-fg" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-ui-fg-muted" />
                      Copy Slug
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] text-ui-fg-muted">
                This identifier is part of your school’s URL. Contact Melo support to change it.
              </p>
            </div>
          </div>
        </div>

        {/* Section 4: Contact & Letterhead Details */}
        <div className="rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-2xs space-y-5">
          <h2 className="text-[17px] font-extrabold tracking-tight">Contact details</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-ui-fg-muted" />
                Official School Email
              </label>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => {
                  setContactEmail(e.target.value);
                  setContactEmailDirty(true);
                }}
                disabled={!canEditProfile}
                placeholder="e.g. info@meridiancrest.org"
                className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2.5 text-xs text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-ui-fg-muted" />
                Official Contact Phone
              </label>
              <input
                type="text"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                disabled={!canEditProfile}
                placeholder="e.g. +234 803 123 4567"
                className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2.5 text-xs text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-ui-fg-muted" />
                Physical Campus Address
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                disabled={!canEditProfile}
                placeholder="e.g. Plot 12, Heritage Way, Victoria Island, Lagos"
                className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2.5 text-xs text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none"
              />
              <p className="text-[11px] text-ui-fg-muted">
                Printed in the header of invoice fee statements and the footer of term report cards.
              </p>
            </div>
          </div>
        </div>
        </div>
        <div className="min-w-0 space-y-3.5">
        {/* Section 2: Crest & Logo */}
        <div className="rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-2xs space-y-5">
          <div className="flex items-center gap-2.5 text-[17px] font-extrabold tracking-tight text-ui-fg">
            <Sparkles className="h-4 w-4 text-status-warning-fg" />
            <span>School Crest & Logo</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
            {/* Preview Box */}
            <div className="relative aspect-[4/3] rounded-2xl bg-ui-surface-subtle border border-ui-border overflow-hidden flex items-center justify-center p-4">
              {logoPreviewUrl ? (
                <Image
                  src={logoPreviewUrl}
                  alt={name || "School Crest"}
                  fill
                  unoptimized
                  className="object-contain p-4"
                />
              ) : (
                <div className="text-center p-4">
                  <div
                    className="w-16 h-16 mx-auto rounded-2xl flex items-center justify-center font-bold text-lg shadow-sm mb-2"
                    style={{ backgroundColor: previewTokens["--school-primary"], color: previewTokens["--school-primary-contrast"] }}
                  >
                    {name
                      .split(" ")
                      .map((w) => w[0])
                      .slice(0, 3)
                      .join("")
                      .toUpperCase() || "SCH"}
                  </div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
                    No Crest Uploaded
                  </p>
                </div>
              )}
            </div>

            {/* Controls */}
            <div className="md:col-span-2 space-y-3">
              <div>
                <h4 className="text-xs font-bold text-ui-fg">Choose a school logo</h4>
                <p className="text-xs text-ui-fg-muted mt-0.5 leading-relaxed">
                  PNG, JPEG, or WebP up to 768 KB. The selected logo uploads when you choose Save settings.
                </p>
              </div>

              <div className="flex flex-col items-stretch gap-2 pt-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                <label
                  className={`inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold shadow-xs sm:w-auto transition-colors ${
                    canManageBranding && !isSaving
                      ? "cursor-pointer bg-ui-accent text-ui-accent-contrast hover:brightness-95"
                      : "cursor-not-allowed bg-ui-accent text-ui-accent-contrast opacity-50"
                  }`}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Choose Image</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={!canManageBranding || isSaving}
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      e.target.value = "";
                      if (!file) return;

                      if (!SCHOOL_IMAGE_TYPES.includes(file.type)) {
                        appToast.warning("Invalid image format", {
                          description: "Please select a PNG, JPEG, or WebP image.",
                        });
                        return;
                      }

                      if (file.size > MAX_SCHOOL_IMAGE_BYTES) {
                        appToast.warning("File too large", {
                          description: "School crest image must be smaller than 768 KB.",
                        });
                        return;
                      }

                      setLogoFile(file);
                    }}
                  />
                </label>

                {logoFile && (
                  <button
                    type="button"
                    onClick={() => setLogoFile(null)}
                    disabled={isSaving}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-ui-border bg-ui-surface px-3 py-2.5 text-xs font-bold text-ui-fg transition-colors hover:bg-ui-surface-subtle disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Discard selected image
                  </button>
                )}

                {branding.logoUrl && (
                  <button
                    type="button"
                    onClick={() => setIsLogoRemovalOpen(true)}
                    disabled={isSaving || !canManageBranding}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-status-error-border bg-status-error-bg px-3 py-2.5 text-xs font-bold text-status-error-fg transition-colors hover:bg-status-error-bg disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove current logo
                  </button>
                )}
              </div>

              {logoFile && (
                <p className="text-xs text-status-success-fg font-semibold flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5" />
                  Ready to upload: {logoFile.name} (Click &quot;Save settings&quot; to confirm)
                </p>
              )}
            </div>
          </div>
        </div>

        <WorkspacePanel compact title="Report card sign-off & stamp">
          <div className="space-y-4 border-t border-ui-border p-3.5 min-[721px]:p-5">
          <p className="text-sm text-ui-fg-muted">Changes do not affect already certified reports.</p>
          <div className="grid gap-2">
            <label htmlFor="report-authority-title" className="text-sm font-bold">School head title on reports</label>
            <input id="report-authority-title" type="text" value={authorityTitle}
              placeholder={DEFAULT_REPORT_AUTHORITY_TITLE} maxLength={REPORT_AUTHORITY_TITLE_MAX_LENGTH}
              aria-invalid={authorityTitleError} aria-describedby={authorityTitleError ? "authority-title-help authority-title-error" : "authority-title-help"}
              disabled={!canManageBranding || isSaving} onChange={(event) => updateAuthorityTitle(event.target.value)}
              className={`${workspaceInputClass} max-w-md`} />
            <p id="authority-title-help" className="text-xs text-ui-fg-muted">Use the title your school prints on reports. Clear the field to use {DEFAULT_REPORT_AUTHORITY_TITLE}.</p>
            {authorityTitleError && <p id="authority-title-error" role="alert" className="text-sm text-status-error-fg">Use {REPORT_AUTHORITY_TITLE_MIN_LENGTH} to {REPORT_AUTHORITY_TITLE_MAX_LENGTH} characters on one line.</p>}
            {canManageBranding && <div className="flex flex-wrap gap-2">
              {AUTHORITY_TITLE_SUGGESTIONS.map(title => <button key={title} type="button" className={workspaceControlClass}
                aria-pressed={(authorityTitle.trim() || DEFAULT_REPORT_AUTHORITY_TITLE) === title}
                disabled={isSaving} onClick={() => updateAuthorityTitle(title === DEFAULT_REPORT_AUTHORITY_TITLE ? "" : title)}>{title}</button>)}
            </div>}
          </div>
          <label className="block max-w-md space-y-1 text-sm font-medium text-ui-fg">
            {savedAuthorityTitle} name
            <input type="text" value={headTeacherName ?? branding.headTeacherName ?? ""}
              onChange={(event) => setHeadTeacherName(event.target.value)}
              disabled={!canEditHeadTeacherName || isSaving}
              className="block w-full rounded-lg border border-ui-border px-3 py-2 disabled:bg-ui-surface-subtle" />
          </label>
          <p className="text-xs text-ui-fg-muted">Use Save settings for the title, name and template. Image uploads save immediately.</p>
          <SchoolReportAssets schoolId={schoolId} images={branding} canManageBranding={canManageBranding} />
          <div className="border-t border-ui-border pt-4">
            <SchoolReportTemplatePicker
              value={reportCardTemplateId ?? branding.reportCardTemplateId ?? "classic"}
              onChange={setReportCardTemplateId}
              primaryColor={previewTokens["--school-primary"]}
              accentColor={previewTokens["--school-accent"]}
              primaryContrast={previewTokens["--school-primary-contrast"]}
              accentContrast={previewTokens["--school-accent-contrast"]}
              disabled={!canManageBranding || isSaving}
            />
          </div>
          </div>
        </WorkspacePanel>

        {/* Section 3: Brand Colors */}
        {branding.groupId ? (
          <div className="rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-2xs">
            <div className="flex items-center gap-2.5 text-[17px] font-extrabold tracking-tight text-ui-fg">
              <Palette className="h-4 w-4 text-ui-accent-fg" />
              <span>Brand Color Palette</span>
            </div>
            <p className="mt-3 text-sm text-ui-fg-muted">
              This branch is linked to an active school group. Save profile and
              contact changes here, then use the branch branding controls below
              for color inheritance or overrides.
            </p>
          </div>
        ) : (
        <div className="rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-2xs space-y-5">
          <div className="flex items-center gap-2.5 text-[17px] font-extrabold tracking-tight text-ui-fg">
            <Palette className="h-4 w-4 text-ui-accent-fg" />
            <span>Brand Color Palette</span>
          </div>

          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted">
                  Primary Brand Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={normalizedPrimary ?? "#0f172a"}
                    disabled={!canManageBranding}
                    onChange={(e) => setPrimaryColor(e.target.value)}
                    className="h-10 w-12 rounded-lg border border-ui-border cursor-pointer p-1 bg-ui-surface"
                  />
                  <input
                    type="text"
                    value={primaryColor}
                    disabled={!canManageBranding}
                    onChange={(e) => setPrimaryColor(e.target.value)}
                    className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2 text-xs font-mono text-ui-fg uppercase"
                  />
                </div>
                <p className="text-[11px] text-ui-fg-muted">Used on report card header banners and navbar branding.</p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-ui-fg-muted">
                  Accent Brand Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={normalizedAccent ?? "#2563eb"}
                    disabled={!canManageBranding}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="h-10 w-12 rounded-lg border border-ui-border cursor-pointer p-1 bg-ui-surface"
                  />
                  <input
                    type="text"
                    value={accentColor}
                    disabled={!canManageBranding}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2 text-xs font-mono text-ui-fg uppercase"
                  />
                </div>
                <p className="text-[11px] text-ui-fg-muted">Used for badges, highlights, and report card distinctions.</p>
              </div>
            </div>

            <div
              className="rounded-xl border border-ui-border p-4"
              style={{
                backgroundColor: previewTokens["--school-primary-surface"],
                borderColor: previewTokens["--school-primary-border"],
              }}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold text-ui-fg">Colour preview</p>
                  <p className="mt-1 text-[11px] text-ui-fg-muted">
                    Preview how these colours look before saving. Status and grade colours stay the same.
                  </p>
                </div>
                <span className={`text-[11px] font-semibold ${themeCanSave ? "text-status-success-fg" : "text-status-error-fg"}`} role="status">
                  {themeCanSave ? "Colours ready to save" : "Enter valid hex colours to save"}
                </span>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <button
                  type="button"
                  className="rounded-lg px-3 py-2 text-xs font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                  style={{
                    backgroundColor: previewTokens["--school-primary"],
                    color: previewTokens["--school-primary-contrast"],
                    outlineColor: previewTokens["--school-focus-ring"],
                  }}
                >
                  Primary action
                </button>
                <span
                  className="rounded-lg px-3 py-2 text-center text-xs font-bold"
                  style={{
                    backgroundColor: previewTokens["--school-accent"],
                    color: previewTokens["--school-accent-contrast"],
                  }}
                >
                  Accent highlight
                </span>
                <span
                  className="rounded-lg px-3 py-2 text-center text-xs font-bold"
                  style={{
                    backgroundColor: previewTokens["--school-progress"],
                    color: previewTokens["--school-progress-contrast"],
                  }}
                >
                  Progress
                </span>
              </div>
            </div>

            {/* Presets */}
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted block mb-2">
                Curated Preset Palettes
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PRESET_PALETTES.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    disabled={!canManageBranding}
                    onClick={() => {
                      setPrimaryColor(preset.primary);
                      setAccentColor(preset.accent);
                    }}
                    className={`flex items-center gap-2.5 p-2 rounded-xl border text-left transition-all ${
                      primaryColor.toLowerCase() === preset.primary.toLowerCase() &&
                      accentColor.toLowerCase() === preset.accent.toLowerCase()
                        ? "border-ui-accent-fg bg-ui-surface-subtle ring-1 ring-ui-accent-fg"
                        : "border-ui-border hover:bg-ui-surface-subtle"
                    }`}
                  >
                    <div className="flex items-center -space-x-1">
                      <span
                        className="h-5 w-5 rounded-full border border-ui-border shadow-xs"
                        style={{ backgroundColor: preset.primary }}
                      />
                      <span
                        className="h-5 w-5 rounded-full border border-ui-border shadow-xs"
                        style={{ backgroundColor: preset.accent }}
                      />
                    </div>
                    <span className="text-xs font-semibold text-ui-fg truncate">{preset.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        )}

        </div>
        <div className="flex justify-end sm:hidden">{saveButton}</div>
      </form>

      {canViewCommsSettings && (
        <CommunicationsSettingsCard schoolId={schoolId} canEdit={canEditProfile} />
      )}

      {branding.groupId && canManageBranding && (
        <BranchBrandingEditor
          groupId={branding.groupId as Id<"schoolGroups">}
          schoolId={schoolId}
        />
      )}

      <ConfirmationModal
        isOpen={isLogoRemovalOpen}
        onClose={() => setIsLogoRemovalOpen(false)}
        onConfirm={handleRemoveCurrentLogo}
        title="Remove current logo?"
        description="This removes the saved school logo. A selected replacement image will remain available until you save or discard it."
        confirmLabel="Remove current logo"
        confirmVariant="danger"
        isLoading={isSaving}
      />
    </div>
  );
}
