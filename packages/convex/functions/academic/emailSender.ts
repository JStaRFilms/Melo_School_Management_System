import type { Doc } from "../../_generated/dataModel";

export const DEFAULT_SCHOOL_TIMEZONE = "Africa/Lagos";
export const DEFAULT_RELEASE_TIME = "08:00";

const MAILBOX = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;
const HEADER_CONTROLS = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;

export function normalizeDeliverableEmail(value: string | undefined) {
  if (!value || HEADER_CONTROLS.test(value)) return undefined;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && MAILBOX.test(email) && !email.endsWith(".local")
    ? email
    : undefined;
}

export function cleanEmailDisplayName(value: string) {
  return value.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029<>]/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, 120);
}

export function schoolSender(school: Doc<"schools">) {
  return {
    fromDisplayName: cleanEmailDisplayName(school.commsSenderDisplayName ?? "") || cleanEmailDisplayName(school.name) || "Melo",
    replyToEmail: normalizeDeliverableEmail(school.contactEmail),
  };
}

export function formatEmailFrom(address: string, displayName: string) {
  const mailbox = normalizeDeliverableEmail(address);
  if (!mailbox) throw new Error("Invalid email sender address");
  const name = cleanEmailDisplayName(displayName);
  if (!name) return mailbox;
  const phrase = /^[a-z\d ]+$/i.test(name) ? name : `"${name.replace(/["\\]/g, "\\$&")}"`;
  return `${phrase} <${mailbox}>`;
}

export function formatEmailReplyTo(value: string | undefined) {
  const email = normalizeDeliverableEmail(value);
  return email ? [email] : undefined;
}

function quota(value: string | undefined, fallback: number) {
  if (!value || !/^\d+$/.test(value.trim())) return fallback;
  const limit = Number(value);
  return Number.isSafeInteger(limit) ? limit : fallback;
}

export function portalBaseUrl(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol === "https:" || localHttp) && !url.username && !url.password) return url.origin;
  } catch { /* An invalid URL cannot be used for a portal link. */ }
  return undefined;
}

export function resolveConfiguredEmailSender() {
  const apiKey = process.env.RESEND_API_KEY?.trim() || undefined;
  const configured = process.env.MELO_EMAIL_FROM;
  const sender = configured?.trim();
  const named = sender?.match(/^([^<>]+)\s+<([^<>]+)>$/);
  const address = configured && !HEADER_CONTROLS.test(configured)
    ? normalizeDeliverableEmail(named?.[2] ?? sender)
    : undefined;
  return {
    apiKey,
    address,
    from: address ? sender : undefined,
    dailyQuotaLimit: quota(process.env.RESEND_DAILY_QUOTA_LIMIT, 100),
    monthlyQuotaLimit: quota(process.env.RESEND_MONTHLY_QUOTA_LIMIT, 3000),
    portalBaseUrl: portalBaseUrl(process.env.PORTAL_BASE_URL),
  };
}
