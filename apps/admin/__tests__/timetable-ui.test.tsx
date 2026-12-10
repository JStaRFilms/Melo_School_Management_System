// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { isScheduleDay, scheduleLocation, timetableHref, todayInSchool, weekDays, type TimetableOptions } from "../app/academic/timetable/schedule";
import { useTimetableReview } from "../app/academic/timetable/useTimetableReview";

afterEach(cleanup);

const classId = "class" as Id<"classes">;
const teacherId = "teacher" as Id<"users">;
const options: TimetableOptions = { timezone: "Africa/Lagos", classes: [{ id: classId, label: "Primary 1" }], teachers: [{ id: teacherId, label: "Ada Example" }], limits: { classes: false, teachers: false } };

describe("timetable date and return context", () => {
  it("uses the school’s local day and a dated Sunday–Saturday week", () => {
    expect(todayInSchool("Africa/Lagos", new Date("2026-12-06T23:30:00Z"))).toBe("2026-12-07");
    expect(weekDays("2026-12-07")).toEqual(["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"]);
    expect(isScheduleDay("2026-02-29")).toBe(false);
  });

  it("keeps the original date, view, class and teacher when inspecting another date’s cover", () => {
    const calendar = { day: "2026-12-07", classId, teacherId, view: "teacher" } as const;
    const desk = new URL(timetableHref(calendar, { day: "2026-12-08", slotId: "lesson" }), "https://admin.example");
    expect(desk.pathname).toBe("/academic/timetable/cover");
    expect(desk.searchParams.get("coverDay")).toBe("2026-12-08");
    expect(desk.searchParams.get("slot")).toBe("lesson");
    const returnLocation = scheduleLocation(desk.searchParams, options);
    expect(returnLocation).toEqual(calendar);
    expect(timetableHref(returnLocation)).toBe("/academic/timetable?day=2026-12-07&view=teacher&class=class&teacher=teacher");
  });
});

describe("reviewing a timetable change", () => {
  const draft = { expectedVersion: 1 };
  it("does not write when a new clash appears between review and confirmation", async () => {
    const preview = vi.fn().mockResolvedValueOnce({ conflicts: [], version: 1 }).mockResolvedValueOnce({ conflicts: ["overlap"], version: 1 });
    const save = vi.fn();
    const { result } = renderHook(() => useTimetableReview({ preview, save, sameImpact: () => true, onSaved: vi.fn() }));
    await act(async () => { await result.current.prepare(draft); });
    expect(save).not.toHaveBeenCalled();
    await act(async () => { await result.current.confirm(); });
    expect(save).not.toHaveBeenCalled();
    expect(result.current.issue).toMatch(/timetable changed/i);
    expect(result.current.review).toBeUndefined();
  });

  it("keeps the reviewed request key if the same save needs retrying", async () => {
    const preview = vi.fn().mockResolvedValue({ conflicts: [], version: 1 });
    const save = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({});
    const onSaved = vi.fn();
    const { result } = renderHook(() => useTimetableReview({ preview, save, sameImpact: () => true, onSaved }));
    await act(async () => { await result.current.prepare(draft); });
    await act(async () => { await result.current.confirm(); });
    expect(onSaved).not.toHaveBeenCalled();
    expect(result.current.issue).toMatch(/wasn’t confirmed/i);
    await act(async () => { await result.current.confirm(); });
    expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);
    expect(onSaved).toHaveBeenCalledWith(draft);
  });
});
