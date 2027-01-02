import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DraftStatusIndicator } from "../DraftStatusIndicator";
import { isLatestDraftSaveRequest } from "../useFormDraft";

describe("DraftRecoveryModal and Draft Status Components", () => {

  describe("Autosave request sequencing", () => {
    it("rejects a stale completion after a newer save request starts", () => {
      const firstRequest = 1;
      const secondRequest = 2;

      expect(isLatestDraftSaveRequest(secondRequest, secondRequest)).toBe(true);
      expect(isLatestDraftSaveRequest(firstRequest, secondRequest)).toBe(false);
    });
  });

  describe("Truthful Connectivity and Offline Claim Invariant", () => {

    it("renders save_failed with retry button even when silentOnSuccess is true", () => {
      const html = renderToStaticMarkup(
        createElement(DraftStatusIndicator, {
          status: "save_failed",
          silentOnSuccess: true,
          onRetry: vi.fn(),
        })
      );

      expect(html).toContain("Save failed \u2022 Retry");
      expect(html).toContain("Retry");
    });
  });
});
