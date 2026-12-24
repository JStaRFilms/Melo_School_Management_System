import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { scoreSheetDraftKey, useScoreSheetDraft } from "@school/shared/drafts";
import type { ExamEntrySheetResponse } from "@/lib/types";
import { ExamEntryWorkspace } from "../components/ExamEntryWorkspace";

vi.mock("../components/SelectionBar", () => ({ SelectionBar: () => null }));

function DraftProbe({ school, session = "s1", score = 57 }: { school: string; session?: string; score?: number }) {
  const key = scoreSheetDraftKey(school, session, "t1", "c1", "sub1");
  const [scores, setScores, baselines, captureBaseline] = useScoreSheetDraft<string, "examRawScore">(key);
  return <><span>{scores.get("student1")?.examRawScore ?? "empty"}</span>
    <span data-testid="baseline">{baselines.has("student1") ? JSON.stringify(baselines.get("student1")) : "missing"}</span>
    <button onClick={() => {
      captureBaseline("student1", { id: "record1", updatedAt: 1, ca1: 10, ca2: 10, ca3: 10, examRawScore: 30 });
      setScores(previous => new Map(previous).set("student1", { examRawScore: score }));
    }}>Edit</button>
    <button onClick={() => setScores(new Map())}>Discard</button></>;
}

beforeEach(() => window.sessionStorage.clear());
describe("score sheet recovery", () => {
  it("saves a partial student draft and its baseline before a query failure unmounts the sheet", () => {
    const view = render(<DraftProbe school="school1" />);
    act(() => screen.getByRole("button", { name: "Edit" }).click());
    expect(screen.getByText("57")).toBeTruthy();
    expect(screen.getByTestId("baseline").textContent).toContain("record1");
    view.unmount();
    const recovered = render(<DraftProbe school="school1" />);
    expect(screen.getByText("57")).toBeTruthy();
    expect(screen.getByTestId("baseline").textContent).toContain("record1");
    recovered.rerender(<DraftProbe school="school2" score={31} />);
    expect(screen.getByText("empty")).toBeTruthy();
    act(() => screen.getByRole("button", { name: "Edit" }).click());
    expect(screen.getByText("31")).toBeTruthy();
    recovered.rerender(<DraftProbe school="school1" />);
    expect(screen.getByText("57")).toBeTruthy();
    recovered.rerender(<DraftProbe school="school2" />);
    recovered.rerender(<DraftProbe school="school1" session="s2" />);
    expect(screen.getByText("empty")).toBeTruthy();
    recovered.rerender(<DraftProbe school="school1" />);
    expect(screen.getByText("57")).toBeTruthy();
    act(() => screen.getByRole("button", { name: "Discard" }).click());
    recovered.unmount();
    render(<DraftProbe school="school1" />);
    expect(screen.getByText("empty")).toBeTruthy();
  });

  it("does not invent a baseline for an old-format draft", () => {
    const key = scoreSheetDraftKey("school1", "s1", "t1", "c1", "sub1")!;
    window.sessionStorage.setItem(key, JSON.stringify([["student1", { examRawScore: 57 }]]));
    render(<DraftProbe school="school1" />);
    expect(screen.getByText("57")).toBeTruthy();
    expect(screen.getByTestId("baseline").textContent).toBe("missing");
    act(() => screen.getByRole("button", { name: "Edit" }).click());
    expect(screen.getByTestId("baseline").textContent).toBe("missing");
  });
});

const selection = { sessionId: "s1", termId: "t1", classId: "c1", subjectId: "sub1" };
const sheet: ExamEntrySheetResponse = {
  roster: [{ studentId: "student1", studentName: "Ada Example", assessmentRecord: {
    ...selection, _id: "record1", _creationTime: 0, schoolId: "school1", studentId: "student1",
    ca1: 0, ca2: 12, ca3: 13, examRawScore: 0, examScoreEntered: false, examScaledScore: 0,
    total: 25, gradeLetter: "F", remark: "Needs practice", examInputModeSnapshot: "raw40",
    examRawMaxSnapshot: 40, status: "draft", enteredBy: "teacher1", updatedBy: "teacher1", createdAt: 0, updatedAt: 1,
  } }],
  settings: null,
  gradingBands: [],
  editingState: { hasPolicy: true, canEdit: true, lockReason: null, message: "Open", isWithinEditingWindow: true, isFinalized: false, evaluatedAt: 0 },
};
const workspaceProps = { selection, schoolId: "school1:teacher1", sessions: [], terms: [], classes: [], subjects: [], isLoadingSheet: false };

function changeScore(label: string, value: string) {
  const field = screen.getByLabelText(label);
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

describe("teacher score recovery actions", () => {
  it("keeps a recovered clear beside Save and restores a saved zero without dropping another edit", async () => {
    const save = vi.fn().mockResolvedValue({ updated: 1, created: 0, errors: [] });
    const first = render(<ExamEntryWorkspace {...workspaceProps} sheetData={sheet} onSaveRecords={save} />);
    changeScore("CA 1 /20", "");
    changeScore("CA 2 /20", "15.25");
    changeScore("CA 2 /20", "15.255");
    first.unmount();
    render(<ExamEntryWorkspace {...workspaceProps} sheetData={sheet} onSaveRecords={save} />);

    const actions = within(screen.getByRole("group", { name: "Score saving" }));
    expect(actions.getByRole("status")).toHaveTextContent("CA 1 cleared for Ada Example. Restore 0");
    expect(actions.getByRole("button", { name: "Save scores" })).toBeDisabled();
    const roster = within(screen.getByRole("group", { name: "Ada Example" }));
    expect(roster.getByLabelText("CA 1 /20")).toBeVisible();
    expect(roster.getByLabelText("CA 1 /20")).toHaveValue("");

    fireEvent.click(actions.getByRole("button", { name: "Restore previous score" }));
    expect(actions.queryByRole("button", { name: "Restore previous score" })).not.toBeInTheDocument();
    expect(roster.getByLabelText("CA 1 /20")).toHaveFocus();
    expect(roster.getByLabelText("CA 1 /20")).toHaveValue("0");
    expect(roster.getByLabelText("CA 2 /20")).toHaveValue("15.25");
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(actions.getByRole("button", { name: "Save scores" }));
    expect(actions.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(roster.getByLabelText("CA 2 /20")).toHaveValue("15.25");
    await waitFor(() => expect(actions.getByRole("button", { name: "Save scores" })).toBeDisabled());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ records: [expect.objectContaining({
      ca1: 0, ca2: 15.25, examRawScore: 0, examScoreEntered: false,
      expectedRow: expect.objectContaining({ id: "record1", ca1: 0, ca2: 12 }),
    })] }));
  });

  it("prevents restoring a locked draft and keeps unrelated field errors after unlocking", () => {
    const save = vi.fn();
    const view = render(<ExamEntryWorkspace {...workspaceProps} sheetData={sheet} onSaveRecords={save} />);
    changeScore("CA 1 /20", "");
    changeScore("CA 2 /20", "99");
    const lockedSheet = { ...sheet, editingState: { ...sheet.editingState, canEdit: false, message: "Locked" } };
    view.rerender(<ExamEntryWorkspace {...workspaceProps} sheetData={lockedSheet} onSaveRecords={save} />);
    expect(screen.getByRole("button", { name: "Restore previous score" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Editing locked" })).toBeDisabled();
    expect(screen.getByLabelText("CA 1 /20")).toHaveValue("");

    view.rerender(<ExamEntryWorkspace {...workspaceProps} sheetData={sheet} onSaveRecords={save} />);
    fireEvent.click(screen.getByRole("button", { name: "Restore previous score" }));
    expect(screen.getByLabelText("CA 2 /20")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Fix 1 error" })).toBeEnabled();
    expect(save).not.toHaveBeenCalled();
  });

  it("allows entering zero instead of restoring, and keeps that edit available for retry", async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue({ updated: 1, created: 0, errors: [] });
    render(<ExamEntryWorkspace {...workspaceProps} sheetData={sheet} onSaveRecords={save} />);
    changeScore("CA 2 /20", "");
    expect(screen.getByRole("button", { name: "Save scores" })).toBeDisabled();
    changeScore("CA 2 /20", "0");
    expect(screen.queryByRole("button", { name: "Restore previous score" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save scores" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save scores" })).toBeEnabled());
    expect(screen.getByLabelText("CA 2 /20")).toHaveValue("0");
    fireEvent.click(screen.getByRole("button", { name: "Save scores" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ records: [expect.objectContaining({ ca2: 0 })] }));
  });
});
