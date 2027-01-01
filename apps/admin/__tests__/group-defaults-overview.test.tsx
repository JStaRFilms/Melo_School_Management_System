import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { Id } from "../../../packages/convex/_generated/dataModel";
import GroupBranding, { BranchBrandingEditor } from "../app/admin/group/GroupBranding";
import GroupDomainDefaults from "../app/admin/group/GroupDomainDefaults";
import OperationalOverview from "../app/admin/group/OperationalOverview";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  preview: vi.fn(),
  save: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: mocks.query,
  useConvex: () => ({ query: mocks.preview }),
  useMutation: () => mocks.save,
}));
const groupId = "group" as Id<"schoolGroups">;
const schoolId = "school" as Id<"schools">;
const branches = [{ schoolId, name: "Headquarters", slug: "headquarters" }];
const defaults = { groupId, slug: "group", version: 0, defaults: null };

beforeEach(() => {
  vi.clearAllMocks();
});


it("retains draft against a remote version and requires explicit discard/reload", async () => {
  mocks.query.mockImplementation((ref) =>
    getFunctionName(ref).endsWith(":getGroupBranding") ? defaults : [],
  );
  const view = render(<GroupBranding groupId={groupId} branches={[]} />);
  fireEvent.change(screen.getByLabelText("Primary hex"), {
    target: { value: "#abcdef" },
  });
  mocks.query.mockImplementation((ref) =>
    getFunctionName(ref).endsWith(":getGroupBranding")
      ? {
          ...defaults,
          version: 1,
          defaults: {
            version: 1,
            theme: { primaryColor: "#000000", accentColor: "#ffffff" },
            allowBranchOverride: false,
          },
        }
      : [],
  );
  view.rerender(<GroupBranding groupId={groupId} branches={[]} />);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Your edits are retained",
  );
  expect(screen.getByLabelText("Primary hex")).toHaveValue("#abcdef");
  fireEvent.click(
    screen.getByRole("button", { name: "Discard edits and load latest" }),
  );
  expect(screen.getByLabelText("Primary hex")).toHaveValue("#000000");
  expect(mocks.save).not.toHaveBeenCalled();
});

it("reviews a versioned branch reset before saving and does not activate a workspace", async () => {
  mocks.query.mockImplementation((ref) => {
    const name = getFunctionName(ref);
    if (name.endsWith(":getGroupBranding")) return defaults;
    if (name.endsWith(":listUserBranches")) return [{ schoolId }];
    return {
      theme: { primaryColor: "#112233", accentColor: "#445566" },
      defaultTheme: { primaryColor: "#abcdef", accentColor: "#123456" },
      source: "branch_legacy",
      mode: "legacy",
      groupVersion: 2,
      revision: 3,
      allowBranchOverride: true,
      slug: "hq",
    };
  });
  mocks.save.mockResolvedValue(4);
  const direct = render(<BranchBrandingEditor groupId={groupId} schoolId={schoolId} />);
  const branchRead = mocks.query.mock.calls.find(([ref]) => getFunctionName(ref).endsWith(":getBranchBranding"));
  expect(branchRead?.[1]).toEqual({ groupId, schoolId });
  direct.unmount();
  render(<GroupBranding groupId={groupId} branches={branches} />);
  const selector = screen.getByRole("combobox", {
    name: "Branch branding (explicit membership required)",
  });
  selector.focus();
  expect(selector).toHaveFocus();
  fireEvent.change(selector, { target: { value: schoolId } });
  expect(screen.getByText(/Use group version 2: #abcdef/)).toBeInTheDocument();
  const confirm = screen.getByRole("button", { name: "Confirm branch change" });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Confirm branch slug: hq"), {
    target: { value: "hq" },
  });
  fireEvent.click(confirm);
  await screen.findByText("Branch branding saved");
  expect(mocks.save).toHaveBeenCalledWith({
    groupId,
    schoolId,
    expectedVersion: 2,
    expectedRevision: 3,
    confirmation: "hq",
    change: { mode: "inherit" },
  });
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});

it("uses one typed defaults editor with review, origin and explicit branch reset controls", async () => {
  mocks.query.mockImplementation((ref) => {
    const name = getFunctionName(ref);
    if (name.endsWith(":listUserBranches")) return [{ schoolId }];
    if (name.endsWith(":getGroupDomainSetting")) return {
      groupId,
      slug: "group",
      domain: "notification_preferences",
      version: 2,
      defaults: {
        domain: "notification_preferences",
        version: 2,
        allowBranchOverride: true,
        value: {
          showReportUpdates: true,
          showTeacherComments: true,
          showUpcomingEvents: false,
        },
      },
      roleCandidates: [],
    };
    if (name.endsWith(":getBranchDomainSetting")) return {
      domain: "notification_preferences",
      value: {
        showReportUpdates: true,
        showTeacherComments: true,
        showUpcomingEvents: false,
      },
      source: "group",
      mode: "inherit",
      groupId,
      groupVersion: 2,
      revision: 3,
      allowBranchOverride: true,
      slug: "hq",
      roleCandidates: [],
    };
    return undefined;
  });
  mocks.preview.mockResolvedValue({
    warning: "Existing assignments, counters, dates and issued reports will not be rewritten.",
  });
  mocks.save.mockResolvedValue(3);
  render(<GroupDomainDefaults groupId={groupId} branches={branches} />);
  fireEvent.change(screen.getByLabelText("Setting"), {
    target: { value: "notification_preferences" },
  });
  expect(screen.getByText(/academic updates appear in the Family Portal/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Review default" }));
  expect(await screen.findByText(/will not be rewritten/)).toBeInTheDocument();
  const confirm = screen.getByRole("button", { name: "Confirm default" });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Confirm group slug: group"), {
    target: { value: "group" },
  });
  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    expectedVersion: 2,
    setting: expect.objectContaining({ domain: "notification_preferences" }),
  })));
  fireEvent.change(screen.getByLabelText("Branch for override"), {
    target: { value: schoolId },
  });
  expect(await screen.findByText("Group default")).toBeInTheDocument();
  expect(screen.getByLabelText("Follow group default")).toBeChecked();
  expect(screen.getByText(/Each branch keeps its own counters and assigned numbers/)).toBeInTheDocument();
});


it("renders genuine bounded values and opens only an authorized scoped audit", async () => {
  const openAudit = vi.fn().mockResolvedValue(undefined);
  const metric = {
    key: "enrollment",
    label: "Enrollment",
    unit: "active students",
    value: 42,
    state: "available",
    reason: "Current active, unique student records.",
    basis: "Current snapshot with archived and departed records excluded.",
    details: [{ label: "Excluded roster rows", value: 3, unit: "rows" }],
  };
  mocks.query.mockReturnValue({
    note: "Bounded reviewed sources.",
    period: { startDate: 0, endDate: 86400000 },
    limits: {
      branchesPerAggregate: 3,
      sourceRowsPerTable: 500,
      termsPerBranch: 100,
    },
    totals: [metric],
    branches: [
      {
        schoolId,
        name: "Headquarters",
        status: "active",
        access: "scoped",
        metrics: [metric],
        drilldown: { auditPath: "/admin/audit" },
      },
    ],
  });
  render(
    <OperationalOverview
      groupId={groupId}
      branches={branches}
      onOpenBranchAudit={openAudit}
    />,
  );
  expect(screen.getAllByText("42")[0]).toBeInTheDocument();
  expect(
    screen.getAllByText(/Excluded roster rows: 3 rows/)[0],
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Open this branch’s scoped audit" }),
  );
  await waitFor(() => expect(openAudit).toHaveBeenCalledWith(schoolId));
});
