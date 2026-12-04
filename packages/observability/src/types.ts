export const observabilityApps = [
  "admin", "teacher", "portal", "apply", "platform", "sites", "www", "convex",
] as const;
export type ObservabilityApp = typeof observabilityApps[number];

export const observabilityEnvironments = ["development", "qa", "preview", "production"] as const;
export type ObservabilityEnvironment = typeof observabilityEnvironments[number];

export const observabilityRoles = [
  "admin", "teacher", "student", "parent", "guardian", "staff", "platform_admin", "anonymous", "system",
] as const;
export type ObservabilityRole = typeof observabilityRoles[number];

export const observabilityRuntimes = ["browser", "nodejs", "edge", "convex"] as const;
type ObservabilityRuntime = typeof observabilityRuntimes[number];

export interface ErrorReportContext {
  app: ObservabilityApp;
  environment?: ObservabilityEnvironment;
  release?: string;
  runtime?: ObservabilityRuntime;
  // Labels describe code, never users or tenant-specific data. Prefer framework route templates.
  surface?: string;
  routeTemplate?: string;
  functionName?: string;
  requestId?: string;
  digest?: string;
  method?: string;
  statusCode?: number;
  role?: ObservabilityRole;
  schoolId?: string;
  tenantHashSecret?: string;
  provider?: string;
  operation?: string;
  errorCode?: string;
  boundary?: string;
  // Reviewed, static message safe to emit in telemetry; untrusted Error.message text is never sent.
  safeMessage?: string;
  handled?: boolean;
  operational?: boolean;
  forceReport?: boolean;
}

export interface ErrorClassification {
  shouldReport: boolean;
  reason: string;
  operational: boolean;
}

export interface ExceptionFrame {
  platform: "node:javascript" | "web:javascript";
  filename: string;
  function?: string;
  lineno?: number;
  colno?: number;
  chunk_id?: string;
}

export interface SanitizedException {
  type: string;
  value: string;
  mechanism?: { handled: boolean };
  stacktrace?: { type: "raw"; frames: ExceptionFrame[] };
}

export interface SanitizedExceptionPayload {
  app: ObservabilityApp;
  environment: ObservabilityEnvironment;
  release?: string;
  runtime?: ObservabilityRuntime;
  surface?: string;
  route_template?: string;
  function_name?: string;
  request_id?: string;
  digest?: string;
  method?: string;
  status_code?: number;
  role?: ObservabilityRole;
  school_id_hash?: string;
  provider?: string;
  operation?: string;
  error_code?: string;
  boundary?: string;
  handled?: boolean;
  $exception_type: string;
  $exception_message: string;
  $exception_list: SanitizedException[];
  $exception_stacktrace?: string;
}

export type ObservabilityTransport = (event: SanitizedExceptionPayload) => void | Promise<void>;
