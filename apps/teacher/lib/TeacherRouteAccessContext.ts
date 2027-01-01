import { createContext } from "react";

// The shell supplies its branch, capability, module, and assignment decisions to Teacher Home.
export const TeacherRouteAccessContext = createContext<(href: string) => boolean>(() => false);
