export const capacityPath = "/admin/admissions/capacity";
export const admissionsPath = "/admin/admissions";

export const waitlistStatuses = {
  waiting: "Waiting", offered: "Seat reserved", enrolled: "Enrolled", declined: "Declined", expired: "Expired",
} as const;
export type WaitlistStatus = keyof typeof waitlistStatuses;

export function waitlistStatusFrom(value: string | null): WaitlistStatus {
  switch (value) {
    case "offered": case "enrolled": case "declined": case "expired": return value;
    default: return "waiting";
  }
}

type WaitlistLocation = { school: string; session: string; classId: string; status: WaitlistStatus; entry?: string };

export function capacityHref({ school, session, classId, status, entry }: WaitlistLocation) {
  const params = new URLSearchParams({ school, session, class: classId, status });
  if (entry) params.set("entry", entry);
  return `${capacityPath}?${params}`;
}

export function validatedWaitlistReturn(value?: string) {
  if (!value?.startsWith(`${capacityPath}?`) || value.length > 512 || value.includes("#")) return null;
  const params = new URLSearchParams(value.slice(capacityPath.length + 1));
  const school = params.get("school"), session = params.get("session"), classId = params.get("class");
  const status = params.get("status"), entry = params.get("entry");
  const isId = (id: string | null): id is string => id !== null && /^[a-z0-9]{1,64}$/.test(id);
  if (params.size !== 5 || !isId(school) || !isId(session) || !isId(classId) || !isId(entry) || !status ||
      (status !== "waiting" && waitlistStatusFrom(status) !== status)) return null;
  return { school, href: capacityHref({ school, session, classId, status: waitlistStatusFrom(status), entry }) };
}
