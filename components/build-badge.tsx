"use client";
import { BUILD_SHA, commitUrl } from "@/lib/build-info";

/** Sidebar footer link to the commit the running build was made from. */
export function BuildBadge() {
  if (!BUILD_SHA) return null;
  return (
    <div className="flex items-center gap-1 px-1 text-[10.5px] leading-none text-[var(--text-3)]">
      <a
        href={commitUrl(BUILD_SHA)}
        target="_blank"
        rel="noopener noreferrer"
        title="View this commit on GitHub"
        className="font-mono text-[var(--text-3)] underline-offset-2 hover:text-[var(--text)] hover:underline"
      >
        {BUILD_SHA}
      </a>
    </div>
  );
}
