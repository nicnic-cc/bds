"use client";
import { ActivityRow } from "@/components/activity/activity-row";
import type { HomeActivityItem } from "@/lib/api-client";

const DAY = 86_400_000;

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dayLabel(at: string, now: number): string {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return "Unknown date";
  const diff = Math.round((startOfDay(now) - startOfDay(t)) / DAY);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return new Date(t).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function groupByDay(items: HomeActivityItem[], now: number) {
  const groups: { label: string; items: HomeActivityItem[] }[] = [];
  for (const item of items) {
    const label = dayLabel(item.at, now);
    const last = groups[groups.length - 1];
    if (!last || last.label !== label) groups.push({ label, items: [item] });
    else last.items.push(item);
  }
  return groups;
}

export function ActivityFeed({
  activity,
  projectCount,
  now,
}: {
  activity: HomeActivityItem[];
  projectCount: number;
  /** Snapshot time from the API, so render stays pure. */
  now: number;
}) {
  const groups = groupByDay(activity, now);

  return (
    <section aria-labelledby="activity-heading">
      <div className="mb-3">
        <h2
          id="activity-heading"
          className="text-[12px] font-[650] uppercase tracking-[.05em] text-[var(--text-3)]"
        >
          Activity
        </h2>
        <p className="mt-0.5 text-[12px] text-[var(--text-3)]">
          Newest first across {projectCount} {projectCount === 1 ? "project" : "projects"}
        </p>
      </div>

      {activity.length === 0 ? (
        <div className="rounded-[14px] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
          <p className="text-[13px] font-[600] text-[var(--text-2)]">No activity yet</p>
          <p className="mt-1 text-[12px] text-[var(--text-3)]">
            Open a project and make a change to start the feed.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map((group) => (
            <div key={group.label}>
              <div className="mb-1 px-3 text-[10.5px] font-[650] uppercase tracking-[.05em] text-[var(--text-3)]">
                {group.label}
              </div>
              <ol className="flex flex-col">
                {group.items.map((item) => (
                  <li key={`${item.projectId}-${item.id}`}>
                    <ActivityRow
                      item={item}
                      projectName={item.projectName}
                      href={`/p/${encodeURIComponent(item.projectId)}?bead=${encodeURIComponent(item.issueId)}`}
                    />
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
