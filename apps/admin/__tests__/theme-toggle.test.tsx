import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StandaloneRoleWorkspace } from "@school/ui";
import { deriveSchoolTheme } from "@school/shared/theme";

const primary = "#173731";
const accent = "#1d4ed8";
const workspace = () => <StandaloneRoleWorkspace name="Gate" theme={mode => ({
  ...deriveSchoolTheme(primary, accent, mode),
  colorScheme: mode,
})}><p>Attendance</p></StandaloneRoleWorkspace>;

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("defaults to Light, then follows the system only when System is selected", () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  const matchMedia = vi.fn(() => media);
  vi.stubGlobal("matchMedia", matchMedia);
  const first = render(workspace());
  const root = document.documentElement;
  const trigger = screen.getByRole("button", { name: "Color theme" });
  const primaryColor = () => screen.getByRole("main").closest<HTMLElement>(".melo-first-bell")?.style.getPropertyValue("--school-primary-surface");
  const light = deriveSchoolTheme(primary, accent, "light")["--school-primary-surface"];
  const dark = deriveSchoolTheme(primary, accent, "dark")["--school-primary-surface"];
  expect(light).not.toBe(dark);
  expect(trigger).toHaveAccessibleDescription("Light");
  expect(root).not.toHaveClass("dark");
  expect(primaryColor()).toBe(light);
  expect(matchMedia).not.toHaveBeenCalled();

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: "System" }));
  expect(matchMedia).toHaveBeenCalledWith("(prefers-color-scheme: dark)");
  expect(root).toHaveClass("dark");
  expect(primaryColor()).toBe(dark);
  act(() => { media.matches = false; media.dispatchEvent(new Event("change")); });
  expect(root).not.toHaveClass("dark");
  expect(primaryColor()).toBe(light);

  first.unmount();
  const second = render(workspace());
  const restored = screen.getByRole("button", { name: "Color theme" });
  expect(restored).toHaveAccessibleDescription("System");
  expect(root).not.toHaveClass("dark");
  fireEvent.click(restored);
  fireEvent.click(screen.getByRole("button", { name: "Dark" }));
  expect(root).toHaveClass("dark");
  expect(localStorage.getItem("melo:admin-theme")).toBe("dark");
  second.unmount();
  expect(root).not.toHaveClass("dark");
});

it("shows labeled choices, marks the current theme and returns focus when dismissed", () => {
  render(workspace());
  const trigger = screen.getByRole("button", { name: "Color theme" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  const options = within(screen.getByRole("group", { name: "Color theme options" }));
  expect(options.getByRole("button", { name: "Light", pressed: true })).toBeVisible();
  expect(options.getByRole("button", { name: "System", pressed: false })).toBeVisible();
  const dark = options.getByRole("button", { name: "Dark", pressed: false });
  dark.focus();
  fireEvent.keyDown(dark, { key: "Escape" });
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(trigger).toHaveAccessibleDescription("Light");

  fireEvent.click(trigger);
  fireEvent.pointerDown(screen.getByRole("main"));
  expect(screen.queryByRole("group", { name: "Color theme options" })).not.toBeInTheDocument();

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: "Dark" }));
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAccessibleDescription("Dark");
});
