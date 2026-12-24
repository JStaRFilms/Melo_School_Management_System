"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { ChevronRight, Search, X } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { PageHeader, WorkspacePanel, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { buildPortalHref } from "../../components/portal-workspace/format";

export default function PortalLearningTopicsPage() {
  const searchParams = useSearchParams();
  const studentId = searchParams.get("studentId");
  const data = useQuery(api.functions.academic.lessonKnowledgePortal.getPortalTopicIndexData, {
    studentId: studentId as Id<"students"> | null,
  });
  const [searchQuery, setSearchQuery] = useState("");

  const filteredTopics = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    if (!normalizedQuery) {
      return data?.topics ?? [];
    }

    return (data?.topics ?? []).filter((topic) => {
      const haystack = [topic.subjectName, topic.title, topic.summary ?? "", topic.level]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [data?.topics, searchQuery]);

  const groupedTopics = useMemo(() => {
    const groups = new Map<string, { subjectName: string; topics: typeof filteredTopics }>();

    for (const topic of filteredTopics) {
      const key = topic.subjectName.trim().toLowerCase();
      const current = groups.get(key);
      if (current) {
        current.topics.push(topic);
      } else {
        groups.set(key, { subjectName: topic.subjectName, topics: [topic] });
      }
    }

    return Array.from(groups.values())
      .map((group) => ({
        ...group,
        topics: [...group.topics].sort((a, b) => a.title.localeCompare(b.title)),
      }))
      .sort((a, b) => a.subjectName.localeCompare(b.subjectName));
  }, [filteredTopics]);

  if (data === undefined) {
    return <p role="status" className="mx-auto max-w-4xl px-4 py-10 text-ui-fg-muted sm:px-6">Loading learning topics…</p>;
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 lg:py-10">
      <PageHeader tone="first-bell" eyebrow="Family portal / Learning" title="Learning topics"
        description={`Approved topics for ${data.className}.`} />

      <div className="max-w-xl space-y-1.5">
        <label htmlFor="portal-topic-search" className="text-sm font-semibold text-ui-fg">Search topics</label>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ui-fg-muted" />
            <input id="portal-topic-search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search by subject or topic" className={`${workspaceInputClass} pl-9`} />
          </div>
          {searchQuery.trim() && (
            <button type="button" className={workspaceControlClass} onClick={() => setSearchQuery("")} aria-label="Clear topic search">
              <X aria-hidden="true" className="size-4" />
            </button>
          )}
        </div>
      </div>

      <WorkspacePanel title="Available topics" compact action={
        <p role="status" className="shrink-0 text-xs tabular-nums text-ui-fg-muted">
          {filteredTopics.length} of {data.topics.length} topic{data.topics.length === 1 ? "" : "s"}
        </p>
      }>
        {groupedTopics.length ? groupedTopics.map((group) => (
          <section key={group.subjectName} className="border-t border-ui-border">
            <h3 className="bg-ui-surface-subtle px-4 py-2 text-sm font-bold text-ui-fg [overflow-wrap:anywhere] sm:px-5">
              {group.subjectName}
            </h3>
            <ul className="divide-y divide-ui-border">
              {group.topics.map((topic) => (
                <li key={topic._id}>
                  <Link href={buildPortalHref(`/learning/topics/${topic._id}`, { studentId })}
                    className="group flex min-h-11 items-center gap-3 px-4 py-3 hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-accent-fg sm:px-5">
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <h4 className="font-bold text-ui-fg group-hover:underline">{topic.title}</h4>
                      <p className="mt-0.5 text-xs font-semibold text-ui-fg-muted">{topic.level}</p>
                      {topic.summary && <p className="mt-1 text-sm text-ui-fg-muted">{topic.summary}</p>}
                    </div>
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-ui-accent-fg" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )) : (
          <div className="space-y-3 border-t border-ui-border px-4 py-5 text-sm text-ui-fg-muted [overflow-wrap:anywhere] sm:px-5">
            <p>{searchQuery.trim() ? `No topics match “${searchQuery.trim()}”.` : "No learning topics are available for this class yet."}</p>
            {searchQuery.trim() && <button type="button" onClick={() => setSearchQuery("")} className={workspaceControlClass}>Clear search</button>}
          </div>
        )}
      </WorkspacePanel>
    </div>
  );
}
