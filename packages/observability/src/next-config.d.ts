import type { NextConfig } from "next";
import type { ObservabilityApp } from "./core";

type NextConfigFunction = (phase: string, context: { defaultConfig: NextConfig }) => NextConfig | Promise<NextConfig>;

export function withObservabilityNextConfig<T extends NextConfig | NextConfigFunction>(
  nextConfig: T,
  options: { app: Exclude<ObservabilityApp, "convex"> },
): T | NextConfigFunction;
