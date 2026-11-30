// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SchoolReportTemplatePicker } from "../app/admin/settings/components/SchoolReportTemplatePicker";

afterEach(cleanup);

describe("SchoolReportTemplatePicker", () => {
  it("lists both registered templates, reflects selection, and notifies on change", () => {
    const onChange = vi.fn();
    render(
      <SchoolReportTemplatePicker
        value="classic"
        onChange={onChange}
        primaryColor="#0f172a"
        accentColor="#d97706"
        primaryContrast="#ffffff"
        accentContrast="#0f172a"
      />,
    );

    const classicRadio = screen.getByRole("radio", { name: /Classic Academic/i });
    const modernRadio = screen.getByRole("radio", { name: /Modern Editorial/i });
    expect(classicRadio).toBeChecked();
    expect(modernRadio).not.toBeChecked();

    fireEvent.click(modernRadio);
    expect(onChange).toHaveBeenCalledWith("modern");
  });

  it("disables selection when branding management is unavailable", () => {
    render(
      <SchoolReportTemplatePicker
        value="modern"
        onChange={vi.fn()}
        primaryColor="#0f172a"
        accentColor="#d97706"
        primaryContrast="#ffffff"
        accentContrast="#0f172a"
        disabled
      />,
    );

    expect(screen.getByRole("radio", { name: /Classic Academic/i })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Modern Editorial/i })).toBeDisabled();
  });
});
