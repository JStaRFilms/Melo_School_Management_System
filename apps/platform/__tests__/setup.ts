import "@testing-library/jest-dom";
import { cleanup } from "@testing-library/react/pure";
import { afterEach } from "vitest";

// Register for each file, even when Vitest reuses a single fork.
afterEach(cleanup);

// JSDOM cannot open a native modal. The browser owns focus trapping and Escape.
Object.defineProperties(HTMLDialogElement.prototype, {
  showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
  close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
});
