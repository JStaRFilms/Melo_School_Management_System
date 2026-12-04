import type { Instrumentation } from "next";

export async function register() {}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  // Next compiles this entry for both runtimes. Keep the Node SDK out of Edge.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { createNextRequestErrorHandler } = await import("@school/observability/server");
    await createNextRequestErrorHandler({ app: "platform" })(...args);
  }
};
