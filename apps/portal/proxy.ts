import { NextResponse, type NextRequest } from "next/server";
import { faviconStudentHeader } from "@school/shared/tenant-favicon";

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete(faviconStudentHeader);
  const student = request.nextUrl.searchParams.get("studentId");
  if (student) headers.set(faviconStudentHeader, /^[a-z0-9]{1,64}$/.test(student) ? student : "!");
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/((?!api/|_next/|.*\\.[^/]+$).*)"] };
