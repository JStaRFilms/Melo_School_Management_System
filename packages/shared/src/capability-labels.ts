import { CAPABILITY_CATALOG, normalizeCapability, SENSITIVE_CAPABILITIES, type PermissionCapability } from "./capability-contract";

export const CAPABILITY_AREAS = [
  "Finance", "Academics", "Admissions", "People & Staff", "Operations & Gate",
  "Communications", "School Settings & Files", "Audit & System",
] as const;

type Area = (typeof CAPABILITY_AREAS)[number];
type Alias = "audit.view" | "staff.manage" | "permissions.manage" | "bank.manage" | "finance.bank.manage" | "academic.grading.manage" | "export.financial";
type CanonicalCapability = Exclude<PermissionCapability, Alias>;

const [finance, academics, admissions, people, operations, communications, settings, audit] = CAPABILITY_AREAS;
const labels = {
  "academic.curriculum.manage": [academics, "Manage the curriculum", "Set what is taught across subjects and classes."],
  "academic.planning.use": [academics, "Plan lessons", "Create lesson plans and use teaching resources."],
  "academic.classes.manage": [academics, "Manage classes", "Set up classes and their sections."],
  "academic.subjects.manage": [academics, "Manage subjects", "Set up the subjects the school offers."],
  "academic.timetables.manage": [academics, "Manage timetables", "Set class schedules and arrange staff cover."],
  "academic.grading_bands.manage": [academics, "Set grade boundaries", "Choose the score ranges for each grade."],
  "academic.assessments.enter": [academics, "Enter assessment scores", "Record students’ assessment and exam marks."],
  "academic.assessments.adjust": [academics, "Correct assessment scores", "Review and change marks that were already entered."],
  "academic.report_cards.preview": [academics, "Preview report cards", "Review report cards before they are released."],
  "academic.report_cards.publish_final": [academics, "Publish final report cards", "Release final results to students and families."],
  "academic.report_cards.revoke_release": [academics, "Withdraw published report cards", "Take released results out of the family portal."],
  "comms.parents.send": [communications, "Message families", "Send school updates to parents and guardians."],
  "comms.outbox.view": [communications, "View sent messages", "Check past messages and their delivery status."],
  "comms.staff.send": [communications, "Message staff", "Send school updates to staff members."],
  "enrollment.intakes.manage": [admissions, "Manage admissions intakes", "Set up when families can apply and for which programmes."],
  "enrollment.applications.list": [admissions, "Browse applications", "See the list of applications and their progress."],
  "enrollment.applications.view_basic": [admissions, "View application details", "Read basic information submitted with an application."],
  "enrollment.applications.view_sensitive": [admissions, "View private application details", "Read restricted information submitted by applicants and families."],
  "enrollment.documents.review": [admissions, "Review admission documents", "Check supporting files submitted with applications."],
  "enrollment.decisions.record": [admissions, "Record admission decisions", "Record whether an application is accepted, declined or waitlisted."],
  "enrollment.admissions.override_number": [admissions, "Override an admission number", "Use a different number from the one the school assigned."],
  "enrollment.capacity.override": [admissions, "Override seat limits", "Make an exception when an intake has no places left."],
  "finance.fee_plans.manage": [finance, "Manage fee plans", "Set the fees that can be billed."],
  "finance.invoices.issue": [finance, "Issue invoices", "Create fee bills for families."],
  "finance.payments.record_manual": [finance, "Record payments received", "Record money the school already received."],
  "finance.waivers.request": [finance, "Request a fee waiver", "Ask for approval to reduce what a family owes."],
  "finance.waivers.approve": [finance, "Approve fee waivers", "Decide whether a requested fee reduction can go ahead."],
  "finance.waivers.apply_direct": [finance, "Apply discounts directly", "Reduce fees within the school’s rules without a second approval."],
  "finance.waivers.configure": [finance, "Set fee waiver rules", "Set who qualifies for fee reductions and when approval is needed."],
  "finance.reports.view": [finance, "View finance reports", "Review school collections, fee balances and finance reports."],
  "finance.settlements.view": [finance, "View payment payouts", "Check payouts from online payments to the school."],
  "finance.bank_details.manage": [finance, "Change bank details", "Manage the accounts used to receive school fees."],
  "finance.operating_expenses.manage": [finance, "Manage operating expenses", "Record and maintain the school’s running costs."],
  "finance.procurement.review": [finance, "Review purchase requests", "Review and decide on requests to buy supplies or services."],
  "finance.payroll.manage": [finance, "Prepare payroll", "Maintain payroll records and prepare staff pay runs."],
  "finance.payroll.approve": [finance, "Review and approve payroll", "Decide whether a prepared pay run can go ahead."],
  "ops.inventory.manage": [operations, "Manage inventory", "Track school supplies and stock movements."],
  "ops.maintenance.manage": [operations, "Manage maintenance", "Track repair requests and work orders."],
  "gate.scan": [operations, "Record gate check-ins", "Check clearance and record arrivals or departures at the gate."],
  "gate.reveal_contact": [operations, "Reveal emergency contact at the gate", "View restricted contact details when needed at the gate."],
  "staff.list.view": [people, "View staff lists", "Find staff and see their school roles."],
  "staff.onboard": [people, "Onboard staff", "Set up staff records and invite people to join the school."],
  "staff.profiles.edit": [people, "Edit staff profiles", "Update staff information and employment records."],
  "staff.assignments.manage": [people, "Manage staff assignments", "Assign teachers to classes and subjects."],
  "staff.permissions.manage": [people, "Manage staff permissions", "Review and change what staff can access within the limits the proprietor sets."],
  "staff.account.suspend": [people, "Suspend staff accounts", "Block a staff member from signing in to the school workspace."],
  "staff.password.reset": [people, "Reset staff passwords", "Help a staff member regain access to their account."],
  "settings.general.view": [settings, "View school settings", "Read the school’s general settings and details."],
  "settings.general.edit": [settings, "Edit school settings", "Update the school’s general settings and details."],
  "settings.branding.manage": [settings, "Manage school branding", "Update the school’s logo, colours and branding."],
  "settings.domains.request": [settings, "Request a school domain", "Ask to connect a school web or email address."],
  "settings.domains.manage": [settings, "Manage school domains", "Configure and maintain connected school web or email addresses."],
  "assets.library.view": [settings, "View the file library", "Browse the school’s saved files."],
  "assets.metadata.edit": [settings, "Edit file details", "Change file names, labels and descriptions."],
  "assets.archive.manage": [settings, "Archive files", "Move files out of the active library without deleting them."],
  "assets.restore": [settings, "Restore files", "Return eligible archived or trashed files to the library."],
  "assets.holds.apply": [settings, "Protect files from deletion", "Place a hold on files the school needs to keep."],
  "assets.holds.remove": [settings, "Remove file deletion holds", "Lift a hold that prevents a file from being deleted."],
  "assets.upload": [settings, "Upload files", "Add files to the school’s library."],
  "assets.download.standard": [settings, "Download standard files", "Download files that aren’t marked as restricted."],
  "assets.download.sensitive": [settings, "Download restricted files", "Download files the school has marked as sensitive."],
  "assets.trash.manage": [settings, "Move files to trash", "Remove files from the library without permanently deleting them."],
  "assets.permanent_delete": [settings, "Permanently delete files", "Delete eligible files so they cannot be restored."],
  "assets.group_share.manage": [settings, "Share files with the school group", "Control which files are shared with other branches."],
  "audit.branch.view": [audit, "View branch activity log", "Review recorded actions in this branch."],
  "audit.group.view": [audit, "View school group activity log", "Review recorded actions across branches in the group."],
  "audit.export.csv": [audit, "Download activity log as a spreadsheet", "Export activity records for review in a spreadsheet."],
  "audit.export.pdf": [audit, "Download activity log as a PDF", "Export a printable copy of activity records."],
  "system.migration.execute": [audit, "Run school data migrations", "Apply a reviewed move or update to school records."],
  "system.bulk_purge": [audit, "Delete school records in bulk", "Permanently remove eligible records in a batch."],
  "system.tenant.recover": [audit, "Recover school access", "Carry out a reviewed recovery of access to the school."],
} satisfies Record<CanonicalCapability, readonly [Area, string, string]>;

export interface CapabilityMetadata {
  label: string;
  description: string;
  area: Area;
  sensitive: boolean;
}

export const CAPABILITY_METADATA: ReadonlyMap<string, CapabilityMetadata> = new Map(
  CAPABILITY_CATALOG.map((cap) => {
    const [area, label, description] = labels[normalizeCapability(cap) as CanonicalCapability];
    return [cap, { area, label, description, sensitive: SENSITIVE_CAPABILITIES.has(cap) }];
  }),
);

export function canonicalPermissionKeys(keys: readonly string[]): string[] {
  return [...new Set(keys.map(normalizeCapability))];
}

export function capabilityLabel(key: string): string {
  return CAPABILITY_METADATA.get(normalizeCapability(key))?.label ?? "Unrecognised permission";
}

// Older website and admissions grants can have a narrower scope than staff role permissions.
const scopedLabels: Record<string, string> = {
  "settings.view": "View website settings",
  "settings.manage": "Edit website settings",
  "site.preview": "Preview the school website",
  "site.publish.standard": "Publish school website updates",
  "site.publish.sensitive": "Publish sensitive website updates",
  "site.revert": "Restore an earlier website version",
  "site.domain.request": "Request a website domain",
  "admissions.catalogue.manage": "Manage admissions listings",
  "admissions.publish": "Publish admissions listings",
  "admissions.sensitive.configure": "Change sensitive admissions settings",
  "privacy.approve": "Approve privacy-sensitive changes",
  "retention.manage": "Manage how long applicant records are kept",
  "grants.manage": "Manage admissions permissions",
  "applications.list": "Browse applications",
  "applications.view_basic": "View application details",
  "applications.view_sensitive": "View private application details",
  "documents.review": "Review admission documents",
  "documents.download": "Download admission documents",
  "reviews.assign": "Assign application reviewers",
  "reviews.record": "Record application reviews",
  "decisions.record": "Record admission decisions",
  "conversions.execute": "Enrol accepted applicants",
  "audit.view": "View the admissions and website activity log",
};

export function scopedPermissionLabel(key: string): string {
  return scopedLabels[key] ?? capabilityLabel(key);
}
