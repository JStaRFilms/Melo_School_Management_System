// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SchoolReportTemplatePicker } from "../app/admin/settings/components/SchoolReportTemplatePicker";

afterEach(cleanup);

describe("SchoolReportTemplatePicker", () => {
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
