import { fetchQuery } from "convex/nextjs";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getConvexAuthEnv } from "./config";

export async function getWorkspaceFaviconBranding(token: string | undefined, selection:
  | { kind: "staff"; schoolForSession: (sessionId: string | undefined) => string | undefined }
  | { kind: "portal"; studentId: string | null },
) {
  const env = getConvexAuthEnv();
  if (!env || !token) return null;
  const options = { token, url: env.convexUrl };
  let schoolId: Id<"schools">;
  if (selection.kind === "portal") {
    const studentId = selection.studentId;
    if (studentId && !/^[a-z0-9]{1,64}$/.test(studentId)) return undefined;
    const context = await fetchQuery(api.functions.portal.getPortalShellContext, {
      studentId: studentId as Id<"students"> | null,
    }, options);
    schoolId = context.schoolId;
  } else {
    let access = await fetchQuery(api.functions.auth.getViewerAccess, {}, options);
    const selected = selection.schoolForSession(access.authSessionId);
    if (selected && (access.state !== "ready" || selected !== access.branch.schoolId)) {
      access = await fetchQuery(api.functions.auth.getViewerAccess, { schoolId: selected as Id<"schools"> }, options);
      if (access.state !== "ready" || access.branch.schoolId !== selected) return undefined;
    }
    if (access.state !== "ready" || access.branch.status !== "active" || access.compatibility.mode === "platform") return undefined;
    schoolId = access.branch.schoolId as Id<"schools">;
  }
  const branding = await fetchQuery(api.functions.academic.schoolBranding.getCurrentSchoolBranding, { schoolId }, options);
  return branding?.schoolId === schoolId && branding.status === "active" ? branding : undefined;
}
