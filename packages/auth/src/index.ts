// Auth Package - Better Auth + Convex Integration for School Management System

export { createAppAuthClient } from "./client";
export type { AppAuthClient, AuthClient, AuthSession } from "./client";

export { getConvexAuthEnv, hasConvexAuthEnv } from "./config";
export type { ConvexAuthEnv } from "./config";

export {
  AUTH_ERROR_MESSAGES,
  getSignInErrorMessage,
  isValidEmailAddress,
} from "./sign-in-errors";

export { createAppAuthServer } from "./server";

export {
  BetterAuthConvexProvider,
  useWarmQueryCache,
  WarmQueryCacheContext,
} from "./provider";

export {
  attachWarmQueryCache,
  clearWarmQueryCache,
  DEFAULT_WARM_QUERY_CACHE_OPTIONS,
  defaultShouldCacheQuery,
  getWarmQueryCache,
} from "./warm-query-cache";
export type {
  WarmableConvexClient,
  WarmQueryCacheController,
  WarmQueryCacheOptions,
} from "./warm-query-cache";
