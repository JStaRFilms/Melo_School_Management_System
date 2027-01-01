import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AuditExplorerView } from "../../../packages/shared/src/components/AuditExplorerView";
import { type AuditRow } from "../../../packages/shared/src/audit-export";

const row: AuditRow = {
  id: "event",
  eventId: "event",
  timestamp: 0,
  schoolId: "school",
  groupId: null,
  actor: "person",
  actorKind: "user",
  module: "academic",
  action: "result_review",
  targetType: "result",
  targetId: "result",
  outcome: "success",
  summary: "=SUM(A1:A2)",
  before: "Masked ***-****-6789",
  after: "<script>private()</script>",
  correlationId: "correlation",
  retentionClass: "permanent_statutory",
};
const props = {
  rows: [],
  loading: false,
  canLoadMore: true,
  loadingMore: false,
  onLoadMore: vi.fn(),
  modules: ["academic"],
  onApply: vi.fn(),
  onExport: vi.fn(),
  canCsv: true,
  canPdf: true,
  scopeConfigured: true,
  scopeNote: "Department scope is enforced server-side",
};

it("does not call a filtered page an empty history, applies labelled filters and shows safe details", () => {
  const view = render(<AuditExplorerView {...props} />);
  expect(screen.getByText("No matches in scanned pages")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Search next page" }));
  expect(props.onLoadMore).toHaveBeenCalled();
  const search = screen.getByLabelText("Search safe summaries");
  search.focus();
  expect(search).toHaveFocus();
  fireEvent.change(search, { target: { value: "review" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  expect(props.onApply).toHaveBeenCalledWith(
    expect.objectContaining({ search: "review" }),
  );
  view.rerender(<AuditExplorerView {...props} rows={[row]} />);
  fireEvent.click(screen.getByText("Inspect context and before / after"));
  expect(screen.getByText("<script>private()</script>")).toBeInTheDocument();
  expect(document.querySelector("script")).toBeNull();
});
