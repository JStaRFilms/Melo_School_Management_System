import { ConvexError } from "convex/values";

// Fingerprint of the one preset removed in #270. It prevents a misconfigured
// maintenance run from targeting an arbitrary password; the preset is not shipped.
const RETIRED_DEFAULT_SHA256 = "3174494e09b877946accb22bea3516e73c55ae5235439be881c7a7bd6abc9bec";

export async function readRetiredPortalPassword() {
  const value = process.env.MELO_RETIRED_PORTAL_PASSWORD;
  if (value) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (hex === RETIRED_DEFAULT_SHA256) return value;
  }
  throw new ConvexError("Configure the retired portal preset before running this maintenance tool.");
}
