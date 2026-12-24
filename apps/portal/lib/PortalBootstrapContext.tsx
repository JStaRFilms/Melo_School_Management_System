"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@school/convex/_generated/api";

export type PortalBootstrapShellContext = NonNullable<
  FunctionReturnType<typeof api.functions.portal.getPortalBootstrap>["shellContext"]
>;

const PortalBootstrapContext = createContext<PortalBootstrapShellContext | null>(null);

export function PortalBootstrapProvider({
  shellContext,
  children,
}: {
  shellContext: PortalBootstrapShellContext | null;
  children: ReactNode;
}) {
  return (
    <PortalBootstrapContext.Provider value={shellContext}>
      {children}
    </PortalBootstrapContext.Provider>
  );
}

export function usePortalBootstrap(): PortalBootstrapShellContext | null {
  return useContext(PortalBootstrapContext);
}
