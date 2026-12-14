import { useCallback, useEffect, useRef } from "react";
import { useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { api } from "@school/convex/_generated/api";

const recordResultView = api.functions.portalResultViews.recordResultView;
type View = FunctionArgs<typeof recordResultView>;

export function useResultView(view: Omit<View, "trigger"> | null) {
  const mutate = useMutation(recordResultView);
  const { schoolId, studentId, sessionId, termId, reportKind } = view ?? {};
  const record = useCallback(async (trigger: View["trigger"]) => {
    if (!schoolId || !studentId || !sessionId || !termId || !reportKind) return;
    try {
      await mutate({ schoolId, studentId, sessionId, termId, reportKind, trigger });
    } catch {
      // Receipt delivery is best effort. It must not interrupt report access or export.
    }
  }, [mutate, reportKind, schoolId, sessionId, studentId, termId]);
  const recordedDwell = useRef(new Set<string>());

  useEffect(() => {
    if (!schoolId || !studentId || !sessionId || !termId || !reportKind) return;
    const key = JSON.stringify([schoolId, studentId, sessionId, termId, reportKind]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    function update() {
      clearTimeout(timer);
      if (document.visibilityState !== "visible" || recordedDwell.current.has(key)) return;
      timer = setTimeout(() => {
        if (document.visibilityState !== "visible") return;
        recordedDwell.current.add(key);
        void record("dwell");
      }, 5001);
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [record, reportKind, schoolId, sessionId, studentId, termId]);

  return useCallback(() => { void record("print"); }, [record]);
}
