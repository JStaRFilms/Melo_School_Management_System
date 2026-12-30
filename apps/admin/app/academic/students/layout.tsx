import type { ReactNode } from "react";
import { StudentListStateProvider } from "./student-list-state";

export default function StudentsLayout({ children }: { children: ReactNode }) {
  return <StudentListStateProvider>{children}</StudentListStateProvider>;
}
