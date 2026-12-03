import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * The header every view uses: the section name on the left, every control
 * pushed to the right edge. Phones stack the toolbar under the title row.
 * `titleHidden` lets the search field take over that phone row.
 */
export function ViewHeader({
  icon,
  title,
  subtitle,
  search,
  actions,
  toolbar,
  titleHidden = false,
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle?: React.ReactNode;
  search?: React.ReactNode;
  actions?: React.ReactNode;
  toolbar?: React.ReactNode;
  /** Hides the title block on phones only. */
  titleHidden?: boolean;
}) {
  return (
    <header className="flex flex-shrink-0 flex-col gap-2.5 border-b border-border bg-[var(--surface)] p-[10px_16px] md:flex-row md:items-center md:gap-3 md:p-[14px_22px]">
      <div className="flex min-w-0 flex-wrap items-center gap-2 md:contents">
        <div
          className={cn(
            "mr-1 flex min-w-0 flex-1 items-center gap-2 md:order-1 md:min-w-[9rem]",
            titleHidden && "max-md:hidden",
          )}
        >
          {icon !== undefined && <span className="flex-shrink-0 text-[var(--text-2)]">{icon}</span>}
          <div className="flex min-w-0 flex-col gap-px">
            <h1 className="m-0 text-base font-[650] tracking-[-.01em]">{title}</h1>
            {subtitle !== undefined && (
              <span className="truncate text-[11.5px] text-[var(--text-3)]">{subtitle}</span>
            )}
          </div>
        </div>

        {search !== undefined && search}

        {actions !== undefined && (
          <div
            className={cn(
              "flex min-w-0 flex-wrap items-center gap-2 md:order-4",
              // With a toolbar present, the toolbar is the part that shrinks and
              // scrolls, so the buttons must keep their natural width.
              toolbar !== undefined && "md:flex-shrink-0",
            )}
          >
            {actions}
          </div>
        )}
      </div>

      {toolbar !== undefined && (
        <div className="w-full min-w-0 overflow-hidden md:order-3 md:w-auto">{toolbar}</div>
      )}
    </header>
  );
}
