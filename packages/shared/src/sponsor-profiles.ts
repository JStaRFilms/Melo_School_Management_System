export const SPONSOR_TYPES = ["organization", "individual", "foundation", "government", "alumni", "other"] as const;
export type SponsorType = (typeof SPONSOR_TYPES)[number];

export const SPONSOR_PROFILE_STATUSES = ["active", "archived"] as const;
export type SponsorProfileStatus = (typeof SPONSOR_PROFILE_STATUSES)[number];

export const MAX_SPONSOR_LINKED_STUDENTS = 50;
