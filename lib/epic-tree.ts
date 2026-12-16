import type { Bead } from "./schema";
import { makeIndex, parentOf } from "./beads-view";

/** One epic on the Epics screen with its direct sub-epics and other children. */
export type EpicNode = {
  epic: Bead;
  subEpics: EpicNode[];
  children: Bead[];
};

/** Open before closed, then priority, then id, so the order never depends on bd export. */
export function epicOrder(a: Bead, b: Bead): number {
  return (
    Number(a.status === "closed") - Number(b.status === "closed") ||
    a.priority - b.priority ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Every epic appears exactly once. An epic whose parent is not an epic, or is
 * missing from the export, is a root. Parent loops have no root above them, so
 * their members are added as roots afterwards instead of vanishing.
 */
export function buildEpicTree(beads: Bead[]): EpicNode[] {
  const index = makeIndex(beads);
  const isEpic = (b: Bead | null | undefined) => b?.issue_type === "epic";
  const childrenByEpic = new Map<string, Bead[]>();
  for (const bead of index.values()) {
    const parent = parentOf(bead, index);
    if (!parent || !isEpic(parent)) continue;
    const list = childrenByEpic.get(parent.id);
    if (list) list.push(bead);
    else childrenByEpic.set(parent.id, [bead]);
  }

  const visited = new Set<string>();
  const build = (epic: Bead): EpicNode => {
    visited.add(epic.id);
    const direct = (childrenByEpic.get(epic.id) ?? []).sort(epicOrder);
    return {
      epic,
      subEpics: direct.filter((c) => isEpic(c) && !visited.has(c.id)).map(build),
      children: direct.filter((c) => !isEpic(c)),
    };
  };

  const epics = [...index.values()].filter(isEpic).sort(epicOrder);
  const tree = epics.filter((e) => !isEpic(parentOf(e, index))).map(build);
  for (const epic of epics) {
    if (!visited.has(epic.id)) tree.push(build(epic));
  }
  return tree;
}

/**
 * Hide closed: a closed epic is dropped, and its open sub-epics move up to the
 * nearest visible parent so open work never disappears with it. Its tasks go
 * with it. `keepId` survives, so a jump to a closed epic can render it.
 */
export function hideClosedEpics(nodes: EpicNode[], keepId?: string): EpicNode[] {
  const visible: EpicNode[] = [];
  for (const node of nodes) {
    const subEpics = hideClosedEpics(node.subEpics, keepId);
    if (node.epic.status === "closed" && node.epic.id !== keepId) {
      visible.push(...subEpics);
    } else {
      visible.push({
        ...node,
        subEpics,
        children: node.children.filter((c) => c.status !== "closed"),
      });
    }
  }
  return visible.sort((a, b) => epicOrder(a.epic, b.epic));
}

export function countEpics(nodes: EpicNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countEpics(node.subEpics), 0);
}

/** The epics above `id`, nearest first. Stops at a non-epic parent and on loops. */
export function epicAncestorIds(beads: Bead[], id: string): string[] {
  const index = makeIndex(beads);
  const ancestors: string[] = [];
  const seen = new Set([id]);
  const start = index.get(id);
  let parent = start ? parentOf(start, index) : null;
  while (parent && parent.issue_type === "epic" && !seen.has(parent.id)) {
    ancestors.push(parent.id);
    seen.add(parent.id);
    parent = parentOf(parent, index);
  }
  return ancestors;
}
