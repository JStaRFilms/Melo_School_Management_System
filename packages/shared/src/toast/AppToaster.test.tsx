// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppToaster, appToast } from ".";

const root = document.documentElement;

afterEach(() => {
  cleanup();
  appToast.dismiss();
  root.classList.remove("dark");
});

it("uses the root theme at mount and follows changes without replacing an active toast", async () => {
  root.classList.add("dark");
  const { container } = render(<AppToaster />);
  appToast.success("Results saved", {
    description: "The draft is ready to review.",
    action: { label: "Review", onClick: vi.fn() },
  });
  const title = await screen.findByText("Results saved");
  const toaster = container.querySelector(".app-toaster");
  expect(toaster?.getAttribute("data-sonner-theme")).toBe("dark");
  const toast = title.closest('.app-toast[data-type="success"]');
  expect(toast).not.toBeNull();
  expect(title.classList.contains("app-toast-title")).toBe(true);
  expect(toast?.querySelector(".app-toast-icon")).not.toBeNull();
  expect(screen.getByText("The draft is ready to review.").classList.contains("app-toast-description")).toBe(true);
  expect(screen.getByRole("button", { name: "Review" }).classList.contains("app-toast-action")).toBe(true);
  expect(screen.getByRole("button", { name: "Close toast" }).classList.contains("app-toast-close")).toBe(true);

  root.classList.remove("dark");
  await waitFor(() => expect(toaster?.getAttribute("data-sonner-theme")).toBe("light"));
  root.classList.add("dark");
  await waitFor(() => expect(toaster?.getAttribute("data-sonner-theme")).toBe("dark"));
  expect(screen.getByText("Results saved")).toBe(title);
});
