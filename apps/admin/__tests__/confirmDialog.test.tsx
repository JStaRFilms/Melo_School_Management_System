import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog, ConfirmModal } from "@school/shared";
import { ConfirmDialog as AdminAlias } from "@/components/ui/ConfirmDialog";

describe("shared ConfirmModal (consolidation P17)", () => {
  it("renders nothing when closed", () => {
    const { container } = render(
      <ConfirmModal open={false} title="T" description="D" onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(container.textContent).toBe("");
  });

  it("confirms and cancels through buttons and Escape", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ConfirmModal open title="T" description="D" onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByRole("dialog", { name: "T", description: "D" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("keeps the admin alias identical to the shared modal", () => {
    expect(AdminAlias).toBe(ConfirmModal);
    expect(ConfirmDialog).toBe(ConfirmModal);
  });
});
