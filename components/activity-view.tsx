"use client";
import * as React from "react";
import { useApp } from "@/components/app-context";
import { useActivity } from "@/hooks/use-beads";
import { ViewHeader } from "@/components/view-header";
import { ActivityRow } from "@/components/activity/activity-row";

/**
 * Mission Control — live activity feed. A newest-first stream of what humans and
 * agents did (created / claimed / closed / re-prioritized / commented), each
 * stamped 👤/🤖 and linking to the bead. Data comes from /activity, refreshed
 * live by the SSE change stream (see useBeadsStream).
 */
export function ActivityView() {
  const { projectId, openDetail, selectedBeadId, selectBead, meta } = useApp();
  const timeFormat = meta?.timeFormat ?? "relative";
  const { data, isLoading } = useActivity(projectId);
  const items = data?.items ?? [];

  return (
    <div className="flex h-full flex-col">
      <ViewHeader
        title="Activity"
        subtitle="what humans and agents did, newest first"
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
        {isLoading && items.length === 0 ? (
          <div className="p-8 text-center text-[13px] text-[var(--text-3)]">Loading activity…</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-[13px] text-[var(--text-3)]">No activity yet.</div>
        ) : (
          <ol className="mx-auto flex max-w-3xl flex-col">
            {items.map((it) => (
              <li key={it.id}>
                <ActivityRow
                  item={it}
                  timeFormat={timeFormat}
                  selected={selectedBeadId === it.issueId}
                  onFocus={() => selectBead(it.issueId)}
                  onOpen={() => {
                    selectBead(it.issueId);
                    openDetail(it.issueId);
                  }}
                />
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
