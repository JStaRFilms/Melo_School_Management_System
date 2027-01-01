import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react/pure";
import { afterEach } from "vitest";

// Register for each file, even when Vitest reuses a single fork.
afterEach(cleanup);
