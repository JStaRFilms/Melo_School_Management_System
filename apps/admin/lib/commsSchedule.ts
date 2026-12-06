export const COMMON_SCHOOL_TIMEZONES = [
  { value: "Africa/Lagos", label: "Africa/Lagos (WAT, UTC+1)" },
  { value: "Africa/Accra", label: "Africa/Accra (GMT, UTC+0)" },
  { value: "Africa/Nairobi", label: "Africa/Nairobi (EAT, UTC+3)" },
  { value: "Africa/Johannesburg", label: "Africa/Johannesburg (SAST, UTC+2)" },
  { value: "Africa/Cairo", label: "Africa/Cairo (EET)" },
  { value: "Europe/London", label: "Europe/London (GMT/BST)" },
  { value: "UTC", label: "UTC" },
  { value: "America/New_York", label: "America/New_York (ET)" },
  { value: "America/Chicago", label: "America/Chicago (CT)" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (PT)" },
  { value: "Asia/Dubai", label: "Asia/Dubai (GST, UTC+4)" },
] as const;

export function utcDateString(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function formatDateTimeInTimezone(ms: number, timezone = "Africa/Lagos"): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone,
      timeZoneName: "short",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export function formatFullTeaserDateTime(ms: number, timezone = "Africa/Lagos"): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "full",
      timeStyle: "short",
      timeZone: timezone,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

function getZoneParts(ms: number, timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(ms)).map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour === "24" ? "00" : parts.hour),
    minute: Number(parts.minute),
  };
}

/**
 * Converts a YYYY-MM-DDTHH:mm wall-clock string interpreted in `timezone` into a UTC epoch ms.
 */
export function parseWallClockInTimezone(value: string, timezone = "Africa/Lagos"): number | null {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [, y, m, d, hh, mm] = match.map(Number);
  const desiredUtc = Date.UTC(y, m - 1, d, hh, mm, 0, 0);
  try {
    // Two fixed-point iterations handle DST transitions cleanly.
    let guess = desiredUtc;
    for (let i = 0; i < 2; i++) {
      const actual = getZoneParts(guess, timezone);
      const actualUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0, 0);
      guess += desiredUtc - actualUtc;
    }
    if (!Number.isFinite(guess)) return null;
    const verified = getZoneParts(guess, timezone);
    if (
      verified.year !== y ||
      verified.month !== m ||
      verified.day !== d ||
      verified.hour !== hh ||
      verified.minute !== mm
    ) {
      return null;
    }
    return guess;
  } catch {
    const fallback = new Date(value).getTime();
    return Number.isFinite(fallback) ? fallback : null;
  }
}

/**
 * Pre-fills a datetime-local value for the next occurrence of `defaultReleaseTime`
 * (tomorrow if today's slot has already passed) in the school's IANA timezone.
 */
export function suggestNextReleaseInput(
  timezone = "Africa/Lagos",
  defaultReleaseTime = "08:00",
  nowMs = Date.now(),
): string {
  const [rawHour = "08", rawMinute = "00"] = defaultReleaseTime.split(":");
  const hour = rawHour.padStart(2, "0");
  const minute = rawMinute.padStart(2, "0");
  try {
    const today = getZoneParts(nowMs, timezone);
    const todayStr = `${today.year}-${String(today.month).padStart(2, "0")}-${String(today.day).padStart(2, "0")}T${hour}:${minute}`;
    const todayCandidate = parseWallClockInTimezone(todayStr, timezone);
    if (todayCandidate !== null && todayCandidate > nowMs + 5 * 60_000) {
      return todayStr;
    }
    const tomorrow = getZoneParts(nowMs + 24 * 60 * 60_000, timezone);
    return `${tomorrow.year}-${String(tomorrow.month).padStart(2, "0")}-${String(tomorrow.day).padStart(2, "0")}T${hour}:${minute}`;
  } catch {
    const tomorrow = new Date(nowMs + 24 * 60 * 60_000);
    const y = tomorrow.getFullYear();
    const m = String(tomorrow.getMonth() + 1).padStart(2, "0");
    const d = String(tomorrow.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}T${hour}:${minute}`;
  }
}
