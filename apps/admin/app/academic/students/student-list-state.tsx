"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useAuth } from "@/AuthProvider";

type ListState = Record<string, string>;
const StudentListState = createContext<{
  values: ListState;
  setValue: (key: string, value: string) => void;
} | null>(null);

export function StudentListStateProvider({ children }: { children: ReactNode }) {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId : undefined;
  return <BranchListState key={schoolId}>{children}</BranchListState>;
}

function BranchListState({ children }: { children: ReactNode }) {
  const [values, setValues] = useState<ListState>({});
  return <StudentListState.Provider value={{ values, setValue: (key, value) => setValues(previous => ({ ...previous, [key]: value })) }}>
    {children}
  </StudentListState.Provider>;
}

// Keep names and admission numbers out of URLs and browser storage.
export function useStudentListValue(key: string) {
  const state = useContext(StudentListState);
  const [local, setLocal] = useState("");
  return state
    ? [state.values[key] ?? "", (value: string) => state.setValue(key, value)] as const
    : [local, setLocal] as const;
}
