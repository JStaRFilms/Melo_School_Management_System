import {
  isObservabilityEnabled, reportError, resolveObservabilityEnvironment, type ErrorReportContext,
} from "./core";

interface ConvexReportOptions {
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function reportConvexError(
  error: unknown,
  context: Omit<ErrorReportContext, "app">,
  options: ConvexReportOptions = {},
): Promise<void> {
  try {
    const env = options.env ?? process.env;
    const token = env.POSTHOG_PROJECT_TOKEN?.trim();
    const environment = context.environment ?? resolveObservabilityEnvironment(env, "convex");
    if (!token || !isObservabilityEnabled({ environment, token, explicitEnabled: env.OBSERVABILITY_ENABLED })) return;
    const host = (env.POSTHOG_HOST?.trim() || "https://us.i.posthog.com").replace(/\/+$/, "");

    await reportError(error, {
      ...context,
      app: "convex",
      runtime: "convex",
      environment,
      release: context.release ?? env.OBSERVABILITY_RELEASE,
      tenantHashSecret: env.OBSERVABILITY_TENANT_HASH_SECRET,
    }, async (event) => {
      const controller = new AbortController();
      const timeoutMs = options.timeoutMs ?? 2_000;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve();
          }, timeoutMs);
        });
        await Promise.race([
          (options.fetchImpl ?? fetch)(`${host}/capture/`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            redirect: "error",
            body: JSON.stringify({
              api_key: token,
              event: "$exception",
              properties: {
                ...event,
                distinct_id: `convex:${event.environment}:${event.surface || event.function_name || "backend"}`,
                $process_person_profile: false,
                $geoip_disable: true,
              },
            }),
          }),
          deadline,
        ]);
      } finally {
        clearTimeout(timer);
      }
    });
  } catch {
    // Capture is best-effort, including when a runtime cannot make an outbound request.
  }
}
