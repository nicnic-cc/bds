"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ChevronsUpDown,
  FolderGit2,
  LayoutGrid,
  Plus,
  Settings2,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { FolderBrowserModal } from "@/components/folder-browser-modal";
import { useProjects } from "@/hooks/use-projects";
import { homeKey } from "@/hooks/use-home";
import { api, type HomeResponse, type ProjectInfo } from "@/lib/api-client";

export function HomeProjectSwitcher({
  dueCounts,
  projectCount,
}: {
  dueCounts: Map<string, number>;
  projectCount: number;
}) {
  const router = useRouter();
  const { data } = useProjects();
  const [addOpen, setAddOpen] = React.useState(false);
  const [manageOpen, setManageOpen] = React.useState(false);
  const projects = data?.projects ?? [];
  const count = projects.length || projectCount;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Projects, ${count} total`}
          className="flex h-[40px] flex-shrink-0 items-center gap-2 rounded-[10px] border border-border bg-[var(--surface-2)] px-[11px] text-[12.5px] font-[600] text-[var(--text-2)] hover:bg-[var(--surface-3)] hover:text-[var(--text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
        >
          <LayoutGrid size={15} className="flex-shrink-0" />
          <span>Projects</span>
          <span className="font-mono text-[11px] font-[500] text-[var(--text-3)]">
            {count}
          </span>
          <ChevronsUpDown size={14} className="flex-shrink-0 text-[var(--text-3)]" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[270px] max-w-[calc(100vw-32px)]">
          <DropdownMenuLabel className="px-2 py-1 text-[10.5px] font-[650] uppercase tracking-[.05em] text-[var(--text-3)]">
            Projects
          </DropdownMenuLabel>
          {projects.map((p) => {
            const due = dueCounts.get(p.id) ?? 0;
            return (
              <DropdownMenuItem
                key={p.id}
                onClick={() => router.push(`/p/${encodeURIComponent(p.id)}`)}
                className="min-h-[38px] gap-2 px-2 text-[13px]"
              >
                <span
                  className="h-[6px] w-[6px] flex-shrink-0 rounded-full"
                  style={{ background: p.hasBeads ? "#22c55e" : "#ef4444" }}
                />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {due > 0 && (
                  <span className="rounded-full bg-[var(--brand-weak)] px-1.5 py-0.5 text-[10.5px] font-[650] text-[var(--brand)]">
                    {due}
                  </span>
                )}
              </DropdownMenuItem>
            );
          })}
          {projects.length === 0 && (
            <div className="px-2 py-3 text-[12px] text-[var(--text-3)]">No projects yet.</div>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => setAddOpen(true)}
            className="min-h-[38px] gap-2 px-2 text-[13px]"
          >
            <Plus size={14} />
            Add project…
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => setManageOpen(true)}
            className="min-h-[38px] gap-2 px-2 text-[13px]"
          >
            <Settings2 size={14} />
            Manage projects…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <FolderBrowserModal open={addOpen} onOpenChange={setAddOpen} />
      <ManageProjectsDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
        onAdd={() => {
          setManageOpen(false);
          setAddOpen(true);
        }}
      />
    </>
  );
}

function ManageProjectsDialog({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: () => void;
}) {
  const qc = useQueryClient();
  const { data } = useProjects();
  const projects = data?.projects ?? [];

  const remove = useMutation({
    mutationFn: (project: ProjectInfo) => api.projects.remove(project.id),
    onSuccess: (_res, project) => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: homeKey });
      // The server snapshot caches for 30s. Drop the removed project from the
      // current view so the dialog and dashboard agree at once.
      qc.setQueryData<HomeResponse>(homeKey, (old) =>
        old
          ? {
              ...old,
              projects: old.projects.filter((p) => p.id !== project.id),
              due: old.due.filter((d) => d.projectId !== project.id),
              activity: old.activity.filter((a) => a.projectId !== project.id),
              errors: old.errors.filter((e) => e.projectId !== project.id),
            }
          : old,
      );
      toast.success(`Removed ${project.name}`);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="w-[560px] max-w-[calc(100vw-2rem)] gap-0 overflow-hidden rounded-2xl border border-border bg-[var(--surface)] p-0 shadow-[var(--shadow-lg)]"
      >
        <div className="flex items-start gap-3 border-b border-border p-[18px_20px]">
          <div className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-[9px] bg-[var(--brand-weak)] text-[var(--brand)]">
            <FolderGit2 size={16} />
          </div>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[15px] font-[650]">Projects</DialogTitle>
            <DialogDescription className="text-[11.5px] text-[var(--text-3)]">
              Remove a project from the list. Files stay on disk.
            </DialogDescription>
          </div>
        </div>

        <div className="bd-scroll max-h-[min(60vh,420px)] overflow-y-auto p-2">
          {projects.length === 0 ? (
            <div className="p-6 text-center text-[12.5px] text-[var(--text-3)]">
              No projects yet.
            </div>
          ) : (
            <ul className="flex flex-col">
              {projects.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center gap-3 rounded-[10px] px-3 py-2.5 hover:bg-[var(--surface-2)]"
                >
                  <span
                    className="h-[6px] w-[6px] flex-shrink-0 rounded-full"
                    style={{ background: p.hasBeads ? "#22c55e" : "#ef4444" }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-[600]">{p.name}</div>
                    <div
                      className="truncate font-mono text-[11px] text-[var(--text-3)]"
                      dir="rtl"
                      title={p.path}
                    >
                      {p.path}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        confirm(
                          `Remove "${p.name}" from the list? This does not delete any files.`,
                        )
                      ) {
                        remove.mutate(p);
                      }
                    }}
                    disabled={remove.isPending}
                    aria-label={`Remove ${p.name}`}
                    className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-[var(--text-3)] hover:bg-[var(--surface-3)] hover:text-[#ef4444] disabled:opacity-40"
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border p-[12px_16px]">
          <button
            type="button"
            onClick={onAdd}
            className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-[600] text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <Plus size={14} />
            Add project
          </button>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="flex h-9 items-center rounded-lg bg-[var(--brand)] px-3.5 text-[12.5px] font-[600] text-brand-ink hover:opacity-90"
          >
            Done
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
