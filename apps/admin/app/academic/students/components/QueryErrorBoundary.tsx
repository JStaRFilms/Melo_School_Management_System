"use client";

import { Component, type ReactNode } from "react";

export class QueryErrorBoundary extends Component<{ children: ReactNode; message: string; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return this.props.fallback ?? <p role="alert" className="text-xs text-status-error-fg">{this.props.message} Reload to check again.</p>;
    return this.props.children;
  }
}
