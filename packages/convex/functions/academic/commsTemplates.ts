import { ConvexError, v, type Infer } from "convex/values";
import type { Doc } from "../../_generated/dataModel";
import { cleanEmailDisplayName, resolveConfiguredEmailSender, schoolSender } from "./emailSender";
import type { BillingNoticeKind } from "../billingNoticeEligibility";

export const billingNoticeCopy = {
  new_bill: { title: "A new school bill is ready", body: "Sign in to the Family Portal to view the bill, its due date and payment options." },
  bill_cancelled: { title: "A school bill was cancelled", body: "Sign in to the Family Portal to review the cancelled bill. You do not need to pay it." },
  fee_reminder: { title: "Reminder: school fees are outstanding", body: "Sign in to the Family Portal to check your current balance and payment options." },
  required_contribution: { title: "A school contribution is available", body: "Sign in to the Family Portal to view the required contribution on your school bill." },
  optional_contribution: { title: "A school contribution is available", body: "Giving is optional. Sign in to the Family Portal to view the invitation." },
} satisfies Record<BillingNoticeKind, { title: string; body: string }>;

export const commsTemplateKey = v.union(
  v.literal("result_release"),
  v.literal("result_amendment"),
  v.literal("result_reminder"),
  v.literal("calendar_event"),
  v.literal("test"),
);
export type CommsTemplateKey = Infer<typeof commsTemplateKey>;

export type ResultReminderContext = {
  sessionId: string;
  termId: string;
  classId: string;
  studentIds: string[];
};

export function prepareCommsTemplate(
  school: Doc<"schools">,
  key: CommsTemplateKey | BillingNoticeKind,
  isTest: boolean,
  eventStartsAt?: number,
  reminderContext?: ResultReminderContext,
) {
  const schoolName = cleanEmailDisplayName(school.name) || "Your school";
  let eventDateTime: string | undefined;
  if (key === "calendar_event") {
    if (eventStartsAt === undefined || !Number.isFinite(new Date(eventStartsAt).getTime())) {
      throw new ConvexError("An event date and time are required for this email.");
    }
    let formatter: Intl.DateTimeFormat;
    try {
      formatter = new Intl.DateTimeFormat("en-GB", {
        dateStyle: "full", timeStyle: "short", timeZone: school.timezone || "Africa/Lagos",
      });
    } catch {
      throw new ConvexError("Set a valid school timezone before sending a calendar email.");
    }
    eventDateTime = formatter.format(eventStartsAt);
  }
  const titles = {
    result_release: "Results are available in the Family Portal",
    result_amendment: "An updated report card is available",
    result_reminder: "Quick reminder: report card is available in the Family Portal",
    calendar_event: "New event on the school calendar",
    test: "Family Portal email preview",
    new_bill: billingNoticeCopy.new_bill.title,
    bill_cancelled: billingNoticeCopy.bill_cancelled.title,
    fee_reminder: billingNoticeCopy.fee_reminder.title,
    required_contribution: billingNoticeCopy.required_contribution.title,
    optional_contribution: billingNoticeCopy.optional_contribution.title,
  };
  return {
    subject: `${isTest || key === "test" ? "[TEST] " : ""}${schoolName}: ${titles[key]}`,
    templateKey: key,
    templateDataJson: JSON.stringify(
      key === "calendar_event"
        ? { schoolName, eventDateTime, eventStartsAt }
        : key === "result_reminder" && reminderContext
          ? {
              schoolName,
              sessionId: reminderContext.sessionId,
              termId: reminderContext.termId,
              classId: reminderContext.classId,
              studentIds: reminderContext.studentIds,
            }
          : { schoolName, eventDateTime },
    ),
  };
}

export function extractResultReminderContext(templateDataJson: string): ResultReminderContext | null {
  try {
    const data: unknown = JSON.parse(templateDataJson);
    if (
      data &&
      typeof data === "object" &&
      "sessionId" in data &&
      typeof data.sessionId === "string" &&
      "termId" in data &&
      typeof data.termId === "string" &&
      "classId" in data &&
      typeof data.classId === "string" &&
      "studentIds" in data &&
      Array.isArray(data.studentIds) &&
      data.studentIds.every((id) => typeof id === "string")
    ) {
      return {
        sessionId: data.sessionId,
        termId: data.termId,
        classId: data.classId,
        studentIds: data.studentIds,
      };
    }
  } catch {
    // Malformed template JSON falls back to null.
  }
  return null;
}

export function extractCalendarEventStartsAt(templateDataJson: string): number | null {
  try {
    const data: unknown = JSON.parse(templateDataJson);
    if (
      data &&
      typeof data === "object" &&
      "eventStartsAt" in data &&
      typeof data.eventStartsAt === "number" &&
      Number.isFinite(data.eventStartsAt)
    ) {
      return data.eventStartsAt;
    }
  } catch {
    // Malformed template JSON falls back to null.
  }
  return null;
}

function escapeHtml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function billingNoticeMessage(school: Doc<"schools">, kind: BillingNoticeKind) {
  const { address, portalBaseUrl } = resolveConfiguredEmailSender();
  if (!address || !portalBaseUrl) return null;
  const template = prepareCommsTemplate(school, kind, false);
  return { ...schoolSender(school), subject: template.subject, ...renderCommsTemplate(template, portalBaseUrl),
    fromAddress: address, portalOrigin: portalBaseUrl };
}

export function matchesBillingNoticeMessage(campaign: Doc<"commsCampaigns">, school: Doc<"schools">, kind: BillingNoticeKind) {
  const reviewed = campaign.billingNoticeSnapshot?.message;
  const current = billingNoticeMessage(school, kind);
  return Boolean(reviewed && current && campaign.templateKey === kind && campaign.subject === reviewed.subject &&
    campaign.fromDisplayName === reviewed.fromDisplayName && campaign.replyToEmail === reviewed.replyToEmail &&
    reviewed.subject === current.subject && reviewed.text === current.text && reviewed.html === current.html &&
    reviewed.fromAddress === current.fromAddress && reviewed.fromDisplayName === current.fromDisplayName &&
    reviewed.replyToEmail === current.replyToEmail && reviewed.portalOrigin === current.portalOrigin);
}

export function renderCommsTemplate(campaign: Pick<Doc<"commsCampaigns">, "templateDataJson" | "templateKey">, portalBaseUrl: string) {
  const data: unknown = JSON.parse(campaign.templateDataJson);
  let body: string;
  let path = "/results";
  let linkLabel = "Open the Family Portal";
  switch (campaign.templateKey) {
    case "result_release":
      body = "Results are now available. Sign in to the Family Portal to view them.";
      break;
    case "result_amendment":
      body = "An updated report card is now available in the Family Portal. Sign in to view it.";
      break;
    case "result_reminder":
      body = "Just a quick reminder that your child's report card is available in the Family Portal. Sign in to view it.";
      path = "/report-cards";
      break;
    case "calendar_event":
      if (!data || typeof data !== "object" || !("schoolName" in data) || typeof data.schoolName !== "string" ||
          !("eventDateTime" in data) || typeof data.eventDateTime !== "string") {
        throw new Error("Invalid calendar email template data");
      }
      body = `There is a new event on the ${data.schoolName} school calendar scheduled for ${data.eventDateTime}. Sign in to the Family Portal to view full details.`;
      path = "/notifications";
      break;
    case "new_bill":
    case "bill_cancelled":
    case "fee_reminder":
    case "required_contribution":
    case "optional_contribution":
      body = billingNoticeCopy[campaign.templateKey].body;
      path = "/billing";
      linkLabel = "View Billing";
      break;
    case "test":
      body = "This is a test of your school's Family Portal email notifications.";
      path = "/notifications";
      break;
    default:
      throw new Error("Unsupported email template");
  }
  const url = new URL(path, portalBaseUrl).href;
  return {
    text: `${body}\n\n${linkLabel}: ${url}`,
    html: `<p>${escapeHtml(body)}</p><p><a href="${escapeHtml(url)}">${linkLabel}</a></p>`,
  };
}
