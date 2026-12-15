import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { appToast } from "@school/shared/toast";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { StaffArrivals } from "../app/academic/timetable/StaffArrivals";
import { RangeAbsence } from "../app/academic/timetable/RangeAbsence";
import { CoverSuggestions } from "../app/academic/timetable/CoverSuggestions";
import { WeeklyTimetable } from "../app/academic/timetable/WeeklyTimetable";
import { todayInSchool, type Lesson, type TimetableOptions } from "../app/academic/timetable/schedule";

const mock = vi.hoisted(() => ({ preview: vi.fn(), commit: vi.fn(), query: vi.fn() }));
const nameOf = (ref: FunctionReference<"query"> | FunctionReference<"mutation">) => getFunctionName(ref).split(":").at(-1);
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: (ref: FunctionReference<"query">, args: unknown) => mock.preview(nameOf(ref), args) }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => mock.query(nameOf(ref), args),
  useMutation: (ref: FunctionReference<"mutation">) => (args: unknown) => mock.commit(nameOf(ref), args),
}));
vi.mock("@school/shared/toast", () => ({ appToast: { success: vi.fn() } }));

afterEach(cleanup);
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mock.query.mockReset(); mock.preview.mockReset(); mock.commit.mockReset();
});

const scope = { schoolId: "school" as Id<"schools"> };
const teacherId = "teacher" as Id<"users">;
const classId = "class" as Id<"classes">;
const options: TimetableOptions = { timezone: "Africa/Lagos", classes: [{ id: classId, label: "Primary 4" }],
  teachers: [{ id: teacherId, label: "Ada Example" }], limits: { classes: false } };
const day = "2026-12-07";
const request = { idempotencyKey: expect.any(String) };
function click(name: string) { fireEvent.click(screen.getByRole("button", { name })); }
function change(label: string, value: string) { fireEvent.change(screen.getByLabelText(label), { target: { value } }); }

it("distinguishes no clock-in, records only the signed-in user’s clocks, and edits with the displayed version", async () => {
  mock.query.mockImplementation(name => name === "getStaffArrivalRules"
    ? { timezone: options.timezone, expectedArrivalMinute: 480, lateGraceMinutes: 5, version: 3 }
    : { page: [{ name: "Ada Example", staffUserId: teacherId, status: "no_clock_in", version: 7 }],
      counts: { present: 0, late: 0, absent: 0, noClockIn: 1 }, isDone: true });
  mock.commit.mockResolvedValue({ attendanceId: "entry" });
  const today = todayInSchool(options.timezone);
  render(<StaffArrivals scope={scope} day={today} onDay={vi.fn()} canEdit />);
  expect(mock.query).toHaveBeenCalledWith("listStaffDailyArrivals", { ...scope, day: today, paginationOpts: { cursor: null, numItems: 30 } });
  expect(screen.getByText("No clock-in")).toBeTruthy();
  click("Clock me in");
  await waitFor(() => expect(appToast.success).toHaveBeenCalledWith("Your clock-in was recorded."));
  click("Clock me out");
  await waitFor(() => expect(appToast.success).toHaveBeenCalledWith("Your clock-out was recorded."));
  expect(mock.commit).toHaveBeenNthCalledWith(1, "recordStaffClockIn", { ...scope, ...request });
  expect(mock.commit).toHaveBeenNthCalledWith(2, "recordStaffClockOut", { ...scope, ...request });
  click("Edit attendance");
  change("Attendance", "late"); change("Reason", "official_duty");
  click("Save attendance");
  await waitFor(() => expect(appToast.success).toHaveBeenCalledWith("Attendance saved."));
  expect(mock.commit).toHaveBeenLastCalledWith("annotateStaffAttendanceDay", expect.objectContaining({ ...scope, ...request,
    day: today, staffUserId: teacherId, status: "late", reasonCategory: "official_duty", expectedVersion: 7 }));
  click("Arrival rules");
  change("Grace period in minutes", "15");
  click("Save rules");
  await waitFor(() => expect(appToast.success).toHaveBeenCalledWith("Arrival rules saved."));
  expect(mock.commit).toHaveBeenLastCalledWith("updateStaffArrivalRules", expect.objectContaining({ ...scope, ...request,
    expectedArrivalMinute: 480, lateGraceMinutes: 15, expectedVersion: 3 }));
});

it("previews a repeated partial-day absence before committing the exact range", async () => {
  mock.preview.mockResolvedValue({ days: [{ day, existing: null, conflicts: [], affectedSlots: [{ slotId: "lesson", classId,
    startMinute: 540, endMinute: 600, coverage: "uncovered" }] }] });
  mock.commit.mockResolvedValue({ absenceId: "absence" });
  const saved = vi.fn();
  render(<RangeAbsence scope={scope} day={day} options={options} onClose={vi.fn()} onSaved={saved} />);
  change("Teacher", teacherId); change("Last day", "2026-12-08"); change("Reason", "training");
  fireEvent.click(screen.getByRole("checkbox"));
  change("From", "09:00"); change("Until (24:00 for midnight)", "11:30");
  click("Preview absence");
  const args = { ...scope, teacherId, startDay: day, endDay: "2026-12-08", startMinute: 540, endMinute: 690, reasonCategory: "training" };
  expect(await screen.findByText(/Primary 4 · Needs cover/)).toBeTruthy();
  expect(mock.preview).toHaveBeenCalledWith("previewTeacherAbsenceRange", expect.objectContaining(args));
  expect(mock.commit).not.toHaveBeenCalled();
  click("Save absence");
  await waitFor(() => expect(saved).toHaveBeenCalledWith(day));
  expect(mock.commit).toHaveBeenCalledWith("recordTeacherAbsenceRange", expect.objectContaining({ ...args, ...request }));
});

it("confirms only the suggested assignments returned for the requested dated lessons", async () => {
  const lesson = { _id: "lesson", startMinute: 540, endMinute: 600, classLabel: "Primary 4", subjectLabel: "Maths" } as Lesson;
  const assignment = { slotId: lesson._id, coverTeacherId: "substitute", expectedVersion: 3 };
  mock.preview.mockResolvedValue({ suggestions: [{ ...assignment, teacherName: "Bola Adeyemi" }], unassignableSlots: [], limitReached: false });
  mock.commit.mockResolvedValue({ slotIds: [lesson._id] });
  render(<CoverSuggestions scope={scope} day={day} lessons={[lesson]} onClose={vi.fn()} />);
  click("Check available teachers");
  expect(await screen.findByText("Proposed substitute: Bola Adeyemi")).toBeTruthy();
  expect(mock.preview).toHaveBeenCalledWith("previewAutoCoverSuggestions", { ...scope, day, slotIds: [lesson._id] });
  expect(mock.commit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: /Select cover for/ }));
  click("Assign selected cover");
  await waitFor(() => expect(mock.commit).toHaveBeenCalledWith("applyAutoCoverSuggestions", { ...scope, day, ...request, approved: true, assignments: [assignment] }));
});

it("offers template creation before dated lessons are available", () => {
  mock.query.mockReturnValue({ pattern: null, offerings: [{ classSubjectId: "offering", subjectId: "subject", name: "Maths", teachers: [] }] });
  render(<WeeklyTimetable scope={scope} options={options} selected={options.classes[0]?.id} day={day} onSelect={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Create template" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Add dated lessons" })).toBeNull();
});

it("reviews a template save separately from adding selected, conflict-free dated lessons", async () => {
  const offering = { classSubjectId: "offering", subjectId: "subject", name: "Maths", teachers: [{ teacherId, name: "Ada Example" }] };
  const allocation = { classSubjectId: offering.classSubjectId, teacherId, weeklyMinutes: 60, slots: [{ weekday: 1, startMinute: 480, endMinute: 540 }] };
  mock.query.mockReturnValue({ pattern: { version: 2, allocations: [allocation] }, offerings: [offering] });
  mock.preview.mockResolvedValueOnce({ weekly: [{ ...allocation, placedMinutes: 60, unfilledMinutes: 0 }] })
    .mockResolvedValueOnce({ reviewToken: "review-token", proposals: [
      { ...allocation, key: "free", day, startMinute: 480, endMinute: 540, conflicts: [] },
      { ...allocation, key: "clash", day, startMinute: 540, endMinute: 600, conflicts: [{ slotId: "other" }] },
    ] });
  mock.commit.mockResolvedValueOnce({ patternId: "pattern" }).mockResolvedValueOnce({ slotIds: ["dated"] });
  render(<WeeklyTimetable scope={scope} options={options} selected={options.classes[0]?.id} day={day} onSelect={vi.fn()} />);
  expect(mock.query).toHaveBeenCalledWith("getClassSetup", { ...scope, classId });
  click("Edit template");
  click("Preview template");
  expect(await screen.findByText(/60 of 60 minutes scheduled/)).toBeTruthy();
  expect(mock.preview).toHaveBeenCalledWith("previewSavePattern", { ...scope, classId, expectedVersion: 2, allocations: [allocation] });
  expect(mock.commit).not.toHaveBeenCalled();
  click("Save template");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(mock.commit).toHaveBeenCalledWith("savePattern", { ...scope, classId, expectedVersion: 2, allocations: [allocation], ...request });
  click("Add dated lessons");
  click("Preview dated lessons");
  expect(await screen.findByText("Timetable clash")).toBeTruthy();
  expect(mock.preview).toHaveBeenCalledWith("previewGenerateLessons", { ...scope, classId, startDay: day, endDay: day, expectedVersion: 2 });
  const [available, clash] = screen.getAllByRole("checkbox");
  expect(clash).toBeDisabled();
  fireEvent.click(available);
  click("Add 1 lesson");
  await waitFor(() => expect(mock.commit).toHaveBeenLastCalledWith("generateLessons", { ...scope, classId, startDay: day, endDay: day,
    expectedVersion: 2, reviewToken: "review-token", confirmed: true, selectedKeys: ["free"], ...request }));
});
