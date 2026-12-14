import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  const select = screen.getByRole("combobox", { name: "Color theme" });
  const primaryColor = () => screen.getByRole("main").closest<HTMLElement>(".melo-first-bell")?.style.getPropertyValue("--school-primary-surface");
  const light = deriveSchoolTheme(primary, accent, "light")["--school-primary-surface"];
  const dark = deriveSchoolTheme(primary, accent, "dark")["--school-primary-surface"];
  expect(light).not.toBe(dark);
  expect(select).toHaveValue("light");
  expect(root).not.toHaveClass("dark");
  expect(primaryColor()).toBe(light);
  expect(matchMedia).not.toHaveBeenCalled();

  fireEvent.change(select, { target: { value: "system" } });
  expect(matchMedia).toHaveBeenCalledWith("(prefers-color-scheme: dark)");
  expect(root).toHaveClass("dark");
  expect(primaryColor()).toBe(dark);
  act(() => { media.matches = false; media.dispatchEvent(new Event("change")); });
  expect(root).not.toHaveClass("dark");
  expect(primaryColor()).toBe(light);

  first.unmount();
  const second = render(workspace());
  const restored = screen.getByRole("combobox", { name: "Color theme" });
  expect(restored).toHaveValue("system");
  expect(root).not.toHaveClass("dark");
  fireEvent.change(restored, { target: { value: "dark" } });
  expect(root).toHaveClass("dark");
  expect(localStorage.getItem("melo:admin-theme")).toBe("dark");
  second.unmount();
  expect(root).not.toHaveClass("dark");
});
