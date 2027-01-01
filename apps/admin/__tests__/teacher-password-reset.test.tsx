import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TeacherEditForm } from "../app/academic/teachers/components/TeacherEditForm";
import type { TeacherRecord } from "../lib/types";

vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => vi.fn() }));

const mockTeacher: TeacherRecord = {
  _id: "teacher-123",
  name: "Dr. Tariq Adeleke",
  email: "t.adeleke@meridiancrest.org",
  archiveBlockers: [],
  createdAt: 1725890000000,
};

describe("TeacherEditForm Identity & Password Reset Controls", () => {

  it("hides password reset and archive sections when capabilities are explicitly withheld", () => {
    render(
      <TeacherEditForm
        teacher={mockTeacher}
        onUpdate={vi.fn()}
        onResetPassword={vi.fn()}
        onArchive={vi.fn()}
        onClose={vi.fn()}
        isSaving={false}
        isResetting={false}
        canEditProfile={true}
        canResetPassword={false}
        canArchive={false}
      />
    );

    expect(screen.queryByText(/Reset Password/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/Enter new temporary password/i)).toBeNull();
    expect(screen.queryByText(/Danger Zone/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Archive/i })).toBeNull();
  });
});
