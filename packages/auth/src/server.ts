import { convexBetterAuthNextJs } from "@convex-dev/better-auth/nextjs";
import { getConvexAuthEnv } from "./config";

export interface CookieStoreLike {
  getAll: () => Array<{ name: string; value: string }>;
}

export interface AppAuthServerOptions {
  /**
   * Pass Next.js `cookies` from `next/headers` so `getToken()` and
   * `isAuthenticated()` can short-circuit immediately with zero network
   * round-trips when the request carries no Better Auth session or JWT cookie.
   */
  cookies?: () => Promise<CookieStoreLike> | CookieStoreLike;
}

export interface AppAuthServer {
  getToken: () => Promise<string | undefined>;
  handler: {
    GET: (request: Request) => Promise<Response>;
    POST: (request: Request) => Promise<Response>;
  };
  isAuthenticated: () => Promise<boolean>;
}

export function isAuthError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (/unauthenticated|unauthorized/i.test(error.message)) return true;
  const data = (error as { data?: unknown }).data;
  if (typeof data === "string" && /unauthenticated|unauthorized/i.test(data)) {
    return true;
  }
  if (
    data &&
    typeof data === "object" &&
    "code" in data &&
    typeof (data as { code?: unknown }).code === "string" &&
    /unauthenticated|unauthorized/i.test((data as { code: string }).code)
  ) {
    return true;
  }
  return false;
}

export function hasAuthSessionCookie(cookieStore: CookieStoreLike): boolean {
  return cookieStore.getAll().some(({ name, value }) => {
    if (!value) return false;
    const normalized = name.replace(/^__(?:Secure|Host)-/i, "").toLowerCase();
    return (
      normalized.startsWith("better-auth.session_token") ||
      normalized.startsWith("better-auth-session_token") ||
      normalized.startsWith("better-auth.convex_jwt") ||
      normalized.startsWith("better-auth-convex_jwt")
    );
  });
}

export function createAppAuthServer(
  env: NodeJS.ProcessEnv = process.env,
  options?: AppAuthServerOptions
): AppAuthServer {
  const convexEnv = getConvexAuthEnv(env);

  if (!convexEnv) {
    throw new Error(
      "Convex auth env is not configured. Set NEXT_PUBLIC_CONVEX_URL first."
    );
  }

  const auth = convexBetterAuthNextJs({
    ...convexEnv,
    jwtCache: {
      enabled: true,
      isAuthError,
    },
  });

  // Forward auth requests with a concrete body instead of passing Next's
  // streaming Request through another Request constructor. This avoids
  // undici's "expected non-null body source" failure on sign-in POSTs.
  const forward = async (request: Request) => {
    const requestUrl = new URL(request.url);
    const siteUrl = new URL(convexEnv.convexSiteUrl);
    const targetUrl = new URL(`${requestUrl.pathname}${requestUrl.search}`, siteUrl);
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    headers.delete("transfer-encoding");
    headers.delete("connection");
    headers.set("accept-encoding", "application/json");
    headers.set("host", siteUrl.host);
    const body = request.method === "GET" || request.method === "HEAD"
      ? undefined
      : Buffer.from(await request.arrayBuffer());

    return fetch(targetUrl, {
      method: request.method,
      headers,
      body: body && body.byteLength > 0 ? body : undefined,
      redirect: "manual",
    });
  };

  const getToken = async (): Promise<string | undefined> => {
    if (options?.cookies) {
      const cookieStore = await options.cookies();
      if (!hasAuthSessionCookie(cookieStore)) {
        return undefined;
      }
    }
    return auth.getToken();
  };

  const isAuthenticated = async (): Promise<boolean> => {
    return Boolean(await getToken());
  };

  return {
    getToken,
    isAuthenticated,
    handler: {
      GET: forward,
      POST: forward,
    },
  };
}
