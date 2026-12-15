"use client";

import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const DraftHeaderContext = createContext<HTMLElement | null | undefined>(undefined);

/** Keep draft actions in the reserved header, with an inline fallback outside a workspace. */
export function DraftHeaderStatus({ children }: { children: ReactNode }) {
  const target = useContext(DraftHeaderContext);
  return target ? createPortal(children, target) : target === undefined ? <>{children}</> : null;
}
