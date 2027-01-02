import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseSpreadsheetContent, parseWorkbookBinary } from "../spreadsheetParser";

describe("spreadsheetParser", () => {

  it("preserves explicit columns regardless of full-name column order", () => {
    for (const matrix of [
      [["Full Name", "First Name", "Middle Name", "Last Name"], ["Reference Name", "Mary Anne", "Grace", "Van Dyke"]],
      [["First Name", "Last Name", "Full Name"], ["Mary Anne", "Van Dyke", "Reference Name"]],
    ]) {
      const row = parseSpreadsheetContent(matrix).rows[0].parsedData;
      expect(row.name).toBe("Reference Name");
      expect(row.lastName).toBe("Van Dyke");
      expect(row.firstName).toBe(matrix[0].includes("Middle Name") ? "Mary Anne" : "Mary");
      expect(row.middleName).toBe(matrix[0].includes("Middle Name") ? "Grace" : "Anne");
    }
  });

  it("handles empty and malformed CSV data gracefully", () => {
    const emptyResult = parseSpreadsheetContent("");
    expect(emptyResult.totalRows).toBe(0);
    expect(emptyResult.headers).toEqual([]);
    expect(emptyResult.rows).toEqual([]);

    const whitespaceResult = parseSpreadsheetContent("   \n\n  \n");
    expect(whitespaceResult.totalRows).toBe(0);
  });

  it("handles malformed or empty binary when parsing workbook gracefully", () => {
    const emptyBuffer = new Uint8Array([]);
    const emptyResult = parseWorkbookBinary(emptyBuffer);
    expect(emptyResult.totalRows).toBe(0);
    expect(emptyResult.rows).toEqual([]);
  });
});
