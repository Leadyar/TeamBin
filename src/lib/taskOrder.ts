import type { ImportanceLevel, TaskInstance } from "./tauri";

const IMPORTANCE_ORDER: Record<ImportanceLevel, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

/** Compare tasks by persisted priority order first, then importance, planned date, and id. */
export function compareTasksByPriority(a: TaskInstance, b: TaskInstance): number {
  return (
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
    IMPORTANCE_ORDER[b.importance] - IMPORTANCE_ORDER[a.importance] ||
    a.dueAt.localeCompare(b.dueAt) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Compute the new task ID ordering when dropping `draggedId` before or after `overId`.
 * Returns `null` when the drop produces no change.
 */
export function computeReorderedIds(
  currentIds: string[],
  draggedId: string,
  overId: string | null,
  position: "before" | "after",
): string[] | null {
  if (!currentIds.includes(draggedId) || overId === draggedId) return null;
  const withoutDragged = currentIds.filter((id) => id !== draggedId);
  let insertIndex = withoutDragged.length;

  if (overId) {
    const idx = withoutDragged.indexOf(overId);
    if (idx !== -1) {
      insertIndex = position === "before" ? idx : idx + 1;
    }
  }

  withoutDragged.splice(insertIndex, 0, draggedId);
  const changed = withoutDragged.some((id, idx) => id !== currentIds[idx]);
  return changed ? withoutDragged : null;
}

/**
 * Merge a reordered filtered subset back into the full day's task IDs while keeping
 * non-visible (filtered-out) items in their relative slots.
 */
export function mergeReorderedSubset(allIds: string[], reorderedSubsetIds: string[]): string[] {
  const subsetSet = new Set(reorderedSubsetIds);
  let cursor = 0;
  return allIds.map((id) => {
    if (!subsetSet.has(id)) return id;
    const replacement = reorderedSubsetIds[cursor];
    cursor += 1;
    return replacement ?? id;
  });
}
