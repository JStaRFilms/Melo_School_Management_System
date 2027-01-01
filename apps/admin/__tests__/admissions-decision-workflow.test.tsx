import { createElement } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionWorkflow } from "@school/convex/functions/admissions/refs";
import { DecisionWorkflowSection } from "../app/admin/admissions/[publicId]/DecisionWorkflowSection";

const mocks = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock("convex/react", () => ({ useMutation: () => mocks.mutate }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: vi.fn(), error: vi.fn() } }));

const inEvaluation: DecisionWorkflow = {
  decision: { decisionId: "decision-internal" as never, snapshotId: "snapshot-internal" as never, version: 3, state: "in_evaluation", reasonCode: null, guardianMessage: null, decidedAt: 1 },
  evaluations: [],
  readiness: { ready: false, acceptanceReady: false, blockers: ["DOCUMENT_REVIEW_PENDING:birth-certificate", "EVALUATION_PENDING"] },
};

function renderWorkflow(workflow: DecisionWorkflow, props: Partial<Parameters<typeof DecisionWorkflowSection>[0]> = {}) {
  return render(createElement(DecisionWorkflowSection, {
    schoolId: "school-internal" as never,
    applicationId: "application-internal" as never,
    applicationState: "under_review",
    workflow,
    canReviewDocuments: true,
    canDecide: true,
    canReopenFinalDecision: false,
    onFeedback: vi.fn(),
    ...props,
  }));
}

describe("admissions decision workflow", () => {
  beforeEach(() => mocks.mutate.mockReset().mockResolvedValue({ version: 4 }));

  it("wires bounded scheduled evaluation input and disables controls while busy", async () => {
    let finish: (() => void) | undefined;
    mocks.mutate.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    renderWorkflow(inEvaluation);
    fireEvent.change(screen.getByLabelText("Scheduled date and time"), { target: { value: "2027-02-03T09:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule evaluation" }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "school-internal", applicationId: "application-internal", type: "entrance_assessment", state: "scheduled", scheduledAt: expect.any(Number) })));
    expect(screen.getByRole("button", { name: "Schedule evaluation" })).toBeDisabled();
    finish?.();
    await waitFor(() => expect(screen.getByRole("button", { name: "Schedule evaluation" })).not.toBeDisabled());
  });

  it("shows only legal outcomes and confirms before recording an immutable decision", async () => {
    renderWorkflow({ ...inEvaluation, decision: { ...inEvaluation.decision!, state: "ready_for_decision" }, readiness: { ready: true, acceptanceReady: false, blockers: [] } });
    const outcome = screen.getByLabelText("Outcome");
    expect(outcome).toHaveTextContent(/waitlisted/i);
    expect(outcome).toHaveTextContent(/rejected/i);
    expect(outcome).not.toHaveTextContent(/accepted/i);
    fireEvent.change(screen.getByLabelText("Reason code"), { target: { value: "CAPACITY" } });
    fireEvent.change(screen.getByLabelText("Guardian-safe message"), { target: { value: "The application is on the waitlist. This is not an offer." } });
    fireEvent.click(screen.getByRole("button", { name: "Review and record decision" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(/immutable decision version/i);
    expect(screen.getByRole("dialog")).toHaveTextContent(/does not reserve a place/i);
    fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ state: "waitlisted", reasonCode: "CAPACITY", guardianMessage: expect.stringContaining("not an offer") })));
  });

});
