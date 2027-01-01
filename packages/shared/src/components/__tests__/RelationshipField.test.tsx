// @vitest-environment jsdom
import React, { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { RelationshipField } from "../RelationshipField";

it("uses the same semantic controls for the native select and custom relationship", () => {
  function ContactRelationship() {
    const [value, setValue] = useState("Mother");
    return <RelationshipField value={value} onChange={setValue} />;
  }

  render(<ContactRelationship />);
  const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Relationship" });
  expect(select.value).toBe("Mother");
  expect(select.classList.contains("melo-field-control")).toBe(true);
  expect(select.labels?.[0]?.classList.contains("melo-field-label")).toBe(true);

  fireEvent.change(select, { target: { value: "custom" } });
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Custom relationship" });
  expect(input.value).toBe("");
  expect(input.classList.contains("melo-field-control")).toBe(true);
  expect(input.labels?.[0]?.classList.contains("melo-field-label")).toBe(true);

  fireEvent.change(input, { target: { value: "Family friend" } });
  expect(input.value).toBe("Family friend");
  expect(select.value).toBe("custom");
  fireEvent.change(select, { target: { value: "Guardian" } });
  expect(select.value).toBe("Guardian");
  expect(screen.queryByRole("textbox", { name: "Custom relationship" })).toBeNull();
});
