"use client";

import { Component, useEffect, useMemo, type ReactNode } from "react";
import { usePaginatedQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { summarizeCollections } from "@school/shared/collections-totals";

const pageSize = 50;

export type CollectionsScope = {
  schoolId: Id<"schools">;
  sessionId: Id<"academicSessions">;
  termId: Id<"academicTerms">;
  currency: string;
};

export function useCollectionsSummary(scope: CollectionsScope, classId?: Id<"classes">) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.functions.billingCollections.getCollectionsContributionPage,
    { ...scope, classId },
    { initialNumItems: pageSize },
  );
  useEffect(() => {
    if (status === "CanLoadMore") loadMore(pageSize);
  }, [status, loadMore]);
  return useMemo(() => summarizeCollections(results, status, classId), [results, status, classId]);
}

export type CollectionsSummary = NonNullable<ReturnType<typeof useCollectionsSummary>>;
export type CollectionStudent = CollectionsSummary["students"][number];

export class CollectionsReadBoundary extends Component<{ children: ReactNode; fallback: (retry: () => void) => ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback(() => this.setState({ failed: false })) : this.props.children;
  }
}
