import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SheetBase } from "@school/shared/components/SheetBase";
import { ConfirmationModal } from "../lib/components/ui/ConfirmationModal";

describe("shared SheetBase (consolidation P18)", () => {
  it("renders nothing when closed and portals content when open", () => {
    const { container, rerender } = render(
      <SheetBase open={false} onClose={vi.fn()} title="T">
        <p>Body</p>
      </SheetBase>,
    );
    expect(container.textContent).toBe("");
    rerender(
      <SheetBase open onClose={vi.fn()} title="Sheet title" description="Desc">
        <p>Body</p>
      </SheetBase>,
    );
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByText("Sheet title")).toBeDefined();
    expect(screen.getByText("Desc")).toBeDefined();
    expect(screen.getByText("Body")).toBeDefined();
  });

  it("keeps the scroll lock while another sheet is open and restores prior overflow", () => {
    vi.useFakeTimers();
    const priorOverflow = document.body.style.overflow;
    document.body.style.overflow = "scroll";
    const onClose = vi.fn();
    const sheets = (firstOpen: boolean, secondOpen: boolean) => (
      <>
        <SheetBase open={firstOpen} onClose={onClose} title="First" exitMs={100}>First body</SheetBase>
        <SheetBase open={secondOpen} onClose={onClose} title="Second" exitMs={100}>Second body</SheetBase>
        <SheetBase open={false} onClose={onClose} title="Never opened" exitMs={100}>Unused</SheetBase>
      </>
    );
    try {
      const { rerender, unmount } = render(sheets(true, true));
      expect(document.body.style.overflow).toBe("hidden");
      act(() => vi.advanceTimersByTime(100)); // The never-opened sheet's exit timer fires.
      expect(document.body.style.overflow).toBe("hidden");
      rerender(sheets(false, true));
      act(() => vi.advanceTimersByTime(100));
      expect(screen.queryByText("First body")).toBeNull();
      expect(document.body.style.overflow).toBe("hidden");
      rerender(sheets(false, false));
      act(() => vi.advanceTimersByTime(100));
      expect(document.body.style.overflow).toBe("scroll");
      unmount();
      expect(document.body.style.overflow).toBe("scroll");
    } finally {
      document.body.style.overflow = priorOverflow;
      vi.useRealTimers();
    }
  });

  it("keeps Tab focus inside a sheet with no enabled controls", () => {
    render(
      <>
        <button type="button">Outside</button>
        <SheetBase open dismissDisabled onClose={vi.fn()} title="Processing">
          <p>Working...</p>
        </SheetBase>
      </>,
    );
    const outside = screen.getByRole("button", { name: "Outside" });
    const dialog = screen.getByRole("dialog");
    outside.focus();
    expect(fireEvent.keyDown(window, { key: "Tab", cancelable: true })).toBe(false);
    expect(document.activeElement).toBe(dialog);
    outside.focus();
    expect(fireEvent.keyDown(window, { key: "Tab", shiftKey: true, cancelable: true })).toBe(false);
    expect(document.activeElement).toBe(dialog);
  });

  it("closes on Escape and overlay click unless dismissal is disabled", () => {
    const onClose = vi.fn();
    const { rerender } = render(<SheetBase open onClose={onClose} title="T">x</SheetBase>);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(
      <SheetBase open onClose={onClose} title="T" dismissDisabled>
        x
      </SheetBase>,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders footer and labelledBy contract", () => {
    render(
      <SheetBase open onClose={vi.fn()} title="T" labelledBy="sheet-title" describedBy="sheet-desc" footer={<button>Save</button>}>
        x
      </SheetBase>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-labelledby")).toBe("sheet-title");
    expect(dialog.getAttribute("aria-describedby")).toBe("sheet-desc");
    expect(screen.getByText("Save")).toBeDefined();
  });
});

function FailingConfirmationHarness() {
  const [isLoading, setIsLoading] = useState(false);
  return (
    <>
      <button type="button">Outside control</button>
      <ConfirmationModal
        isOpen
        onClose={() => undefined}
        onConfirm={() => {
          setIsLoading(true);
          window.setTimeout(() => setIsLoading(false), 0);
        }}
        title="Remove current logo?"
        description="This action cannot be undone."
        confirmLabel="Remove logo"
        confirmVariant="danger"
        isLoading={isLoading}
      />
    </>
  );
}

describe("ConfirmationModal", () => {
  it.each([
    ["primary", "bg-ui-accent", "text-ui-accent-contrast"],
    ["danger", "bg-status-error-bg", "text-status-error-fg"],
    ["emerald", "bg-status-success-bg", "text-status-success-fg"],
    ["warning", "bg-status-warning-bg", "text-status-warning-fg"],
  ] as const)("uses the %s semantic colors for an accessible portal action", (variant, background, foreground) => {
    const onConfirm = vi.fn();
    const { container } = render(
      <ConfirmationModal isOpen title="Restore record?" description="This returns it to the active list."
        confirmVariant={variant} confirmLabel="Restore record" onClose={vi.fn()} onConfirm={onConfirm} />,
    );

    const dialog = screen.getByRole("dialog", { name: "Restore record?" });
    const confirmButton = screen.getByRole("button", { name: "Restore record" });
    expect(container).not.toContainElement(dialog);
    expect(dialog).toHaveClass("bg-ui-surface", "border-ui-border", "text-ui-fg", "focus-visible:outline");
    expect(dialog.parentElement).toHaveClass("bg-[color:var(--melo-scrim)]");
    expect(confirmButton).toHaveClass(background, foreground);
    fireEvent.click(confirmButton);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("focuses Cancel initially and contains keyboard navigation after a failed submission", async () => {
    render(<FailingConfirmationHarness />);

    const cancelButton = await screen.findByRole("button", { name: "Cancel" });
    const confirmButton = screen.getByRole("button", { name: "Remove logo" });
    const dialog = screen.getByRole("dialog");
    const outsideControl = screen.getByRole("button", { name: "Outside control" });

    await waitFor(() => expect(cancelButton).toHaveFocus());

    fireEvent.click(confirmButton);
    expect(cancelButton).toBeDisabled();
    await waitFor(() => expect(cancelButton).toBeEnabled());

    dialog.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(cancelButton).toHaveFocus();

    dialog.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(confirmButton).toHaveFocus();

    outsideControl.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(cancelButton).toHaveFocus();
  });
});
