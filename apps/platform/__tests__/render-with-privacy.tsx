import { render as renderView } from "@testing-library/react";
import type { ReactElement } from "react";
import { StreamPrivacyProvider } from "../lib/StreamPrivacy";

export function render(view: ReactElement) {
  return renderView(view, { wrapper: StreamPrivacyProvider });
}
