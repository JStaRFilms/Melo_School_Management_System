// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { CoverDesk } from "../app/academic/timetable/CoverDesk";
import { TeacherPicker } from "../app/academic/timetable/TeacherPicker";
import { isScheduleDay, matchesSchedule, scheduleLocation, timetableHref, todayInSchool, weekDays, type Absence, type Lesson, type TimetableOptions } from "../app/academic/timetable/schedule";
import { useTimetableReview } from "../app/academic/timetable/useTimetableReview";

afterEach(cleanup);

const classId = "class" as Id<"classes">;
const teacherId = "teacher" as Id<"users">;
const options: TimetableOptions = { timezone: "Africa/Lagos", classes: [{ id: classId, label: "Primary 1" }], teachers: [{ id: teacherId, label: "Ada Example" }], limits: { classes: false } };
const schoolId = "school" as Id<"schools">;
const absence: Absence = { _id: "absence" as Id<"teacherAbsenceDays">, _creationTime: 1, schoolId, teacherId,
  day: "2026-12-07", absent: true, version: 1, teacherLabel: "Ada Example" };

vi.mock("convex/react", () => ({
  usePaginatedQuery: (query: FunctionReference<"query">) => ({
    results: getFunctionName(query).endsWith(":listDayAbsences") ? [absence] : [], status: "Exhausted",
  }),
  useQuery: (query: FunctionReference<"query">) => getFunctionName(query).endsWith(":getTeacherDayAbsence") ? absence : undefined,
  useConvex: vi.fn(),
  useMutation: vi.fn(),
}));

it("does not claim a redacted absence lasted a full day, while the record form says what it writes", () => {
  render(<CoverDesk scope={{ schoolId }} day={absence.day} options={options} slotId={null} selectSlot={vi.fn()} selectDay={vi.fn()} heading={null} />);
  expect(screen.getByText("Ada Example")).toBeTruthy();
  expect(screen.queryByText(/full (school )?day/i)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
  expect(screen.getByRole("heading", { name: "Withdraw absence" })).toBeTruthy();
  expect(screen.queryByText(/full (school )?day/i)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Back to cover desk/ }));
  fireEvent.click(screen.getByRole("button", { name: /Record absence/ }));
  expect(screen.getByText(/One full school day/)).toBeTruthy();
});

it("offers another page when no eligible teachers have been loaded yet", () => {
  const loadMore = vi.fn();
  render(<TeacherPicker label="Teacher" teachers={[]} paging={{ loading: false, loadMore }} onSelect={vi.fn()} />);
  expect(screen.getByRole("option", { name: "No matching teachers loaded" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Load more teachers" }));
  expect(loadMore).toHaveBeenCalledOnce();
});

describe("timetable date and return context", () => {
  it("uses the school’s local day and a dated Sunday–Saturday week", () => {
    expect(todayInSchool("Africa/Lagos", new Date("2026-12-06T23:30:00Z"))).toBe("2026-12-07");
    expect(weekDays("2026-12-07")).toEqual(["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"]);
    expect(isScheduleDay("2026-02-29")).toBe(false);
  });

  it("filters teacher results within an active class without narrowing the school-wide teacher view", () => {
    const location = { day: "2026-12-07", view: "teacher", classId, teacherId } as const;
    const period = { schoolId, sessionId: "session" as Id<"academicSessions">, termId: "term" as Id<"academicTerms"> };
    const lesson = { classId, teacherId: "other", coverTeacherId: teacherId } as Lesson;
    const otherClass = { ...lesson, classId: "other-class" as Id<"classes"> };
    expect(matchesSchedule(lesson, { ...location, period })).toBe(true);
    expect(matchesSchedule(otherClass, { ...location, period })).toBe(false);
    expect(matchesSchedule(otherClass, location)).toBe(true);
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
    expect(onSaved).toHaveBeenCalledWith(draft, {});
  });
});
