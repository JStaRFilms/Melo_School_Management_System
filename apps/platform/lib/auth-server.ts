import { cookies } from "next/headers";
import { hasConvexAuthEnv } from "@school/auth";
import { createAppAuthServer } from "@school/auth/server";

const authServer = hasConvexAuthEnv() ? createAppAuthServer(process.env, { cookies }) : null;

export const handler = authServer?.handler ?? {
  GET: async () => new Response("Convex auth is not configured.", { status: 503 }),
  POST: async () => new Response("Convex auth is not configured.", { status: 503 }),
};

export const getToken = authServer?.getToken ?? (async () => undefined);
export const isAuthenticated =
  authServer?.isAuthenticated ?? (async () => false);
