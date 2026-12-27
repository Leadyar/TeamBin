import {
  getTaskAssigneeIds,
  getTaskLabels,
  type ImportanceLevel,
  type TaskInstance,
} from "./tauri";
import type { TaskJiraLink } from "./tauri/jira";

export type ReviewFilterTab = "unverified" | "rejected" | "approved" | "all";
/** The stages that need a review, the one closest to release first. */
export const REVIEW_STAGES = ["ready_for_deploy", "ready_for_qa", "in_progress"] as const;
export type ReviewStage = (typeof REVIEW_STAGES)[number];
export type ReviewStageFilter = "all" | ReviewStage;
export type ReviewImportanceFilter = "all" | ImportanceLevel;
export type ReviewSortBy = "smart" | "due_asc" | "importance_desc";

export interface ReviewFilterState {
  tab: ReviewFilterTab;
  stage: ReviewStageFilter;
  importance: ReviewImportanceFilter;
  assigneeId: string | null;
  searchQuery: string;
}

export interface ReviewFilterMetadata {
  templateNamesById?: Map<string, string>;
  personNamesById?: Map<string, string>;
  jiraLinksByTaskId?: Map<string, Pick<TaskJiraLink, "issueKey" | "issueSummary" | "issueStatus">[]>;
}

const IMPORTANCE_WEIGHT: Record<ImportanceLevel, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const VERIFICATION_WEIGHT: Record<TaskInstance["verificationStatus"], number> = {
  unverified: 0,
  rejected: 1,
  approved: 2,
};

/**
 * Only active tasks (see {@link REVIEW_STAGES}) need review.
 * Completed, cancelled, and pending tasks are excluded.
 */
export function isReviewableTask(task: Pick<TaskInstance, "executionStatus">): boolean {
  return stageOrder(task) >= 0;
}

function stageOrder(task: Pick<TaskInstance, "executionStatus">): number {
  return REVIEW_STAGES.indexOf(task.executionStatus as ReviewStage);
}

export function sortReviewableTasks(
  tasks: TaskInstance[],
  sortBy: ReviewSortBy = "smart",
): TaskInstance[] {
  return [...tasks].sort((a, b) => {
    if (sortBy === "due_asc") {
      const aDue = a.dueAt || "9999-12-31";
      const bDue = b.dueAt || "9999-12-31";
      const dueDiff = aDue.localeCompare(bDue);
      if (dueDiff !== 0) return dueDiff;
      const impDiff = (IMPORTANCE_WEIGHT[b.importance] ?? 2) - (IMPORTANCE_WEIGHT[a.importance] ?? 2);
      if (impDiff !== 0) return impDiff;
      return (a.createdAt || "").localeCompare(b.createdAt || "");
    }

    if (sortBy === "importance_desc") {
      const impDiff = (IMPORTANCE_WEIGHT[b.importance] ?? 2) - (IMPORTANCE_WEIGHT[a.importance] ?? 2);
      if (impDiff !== 0) return impDiff;
      if (a.executionStatus !== b.executionStatus) {
        return stageOrder(a) - stageOrder(b);
      }
      return (a.dueAt || a.createdAt).localeCompare(b.dueAt || b.createdAt);
    }

    // 1. The stage closest to release first
    if (a.executionStatus !== b.executionStatus) {
      return stageOrder(a) - stageOrder(b);
    }
    // 2. Unfinished work: the nearest due date first, so that nothing runs late unseen
    if (a.executionStatus === "in_progress") {
      const dueDiff = (a.dueAt || "9999-12-31").localeCompare(b.dueAt || "9999-12-31");
      if (dueDiff !== 0) return dueDiff;
    }
    // 3. unverified -> rejected -> approved
    const vDiff =
      (VERIFICATION_WEIGHT[a.verificationStatus] ?? 9) -
      (VERIFICATION_WEIGHT[b.verificationStatus] ?? 9);
    if (vDiff !== 0) return vDiff;
    // 4. Higher importance first
    const iDiff = (IMPORTANCE_WEIGHT[b.importance] ?? 2) - (IMPORTANCE_WEIGHT[a.importance] ?? 2);
    if (iDiff !== 0) return iDiff;
    // 5. Earlier due date first
    return (a.dueAt || a.createdAt).localeCompare(b.dueAt || b.createdAt);
  });
}

export function filterReviewableTasks(
  tasks: TaskInstance[],
  filters: ReviewFilterState,
  meta: ReviewFilterMetadata = {},
): TaskInstance[] {
  const query = filters.searchQuery.trim().toLowerCase();

  return tasks.filter((task) => {
    if (!isReviewableTask(task)) return false;
    if (filters.tab !== "all" && task.verificationStatus !== filters.tab) return false;
    if (filters.stage !== "all" && task.executionStatus !== filters.stage) return false;
    if (filters.importance !== "all" && task.importance !== filters.importance) return false;

    const assigneeIds = getTaskAssigneeIds(task);
    if (filters.assigneeId && !assigneeIds.includes(filters.assigneeId)) {
      return false;
    }

    if (query) {
      const templateName = (meta.templateNamesById?.get(task.templateId) ?? "").toLowerCase();
      const labelMatch = getTaskLabels(task).some((lbl) => lbl.toLowerCase().includes(query));
      const assigneeMatch = assigneeIds.some((id) =>
        (meta.personNamesById?.get(id) ?? "").toLowerCase().includes(query),
      );
      const jiraMatch = (meta.jiraLinksByTaskId?.get(task.id) ?? []).some(
        (link) =>
          link.issueKey.toLowerCase().includes(query) ||
          (link.issueSummary ?? "").toLowerCase().includes(query) ||
          (link.issueStatus ?? "").toLowerCase().includes(query),
      );
      if (!templateName.includes(query) && !labelMatch && !assigneeMatch && !jiraMatch) {
        return false;
      }
    }

    return true;
  });
}

export function countActiveReviewFilters(
  filters: Pick<ReviewFilterState, "stage" | "importance" | "assigneeId">,
): number {
  let count = 0;
  if (filters.stage !== "all") count += 1;
  if (filters.importance !== "all") count += 1;
  if (filters.assigneeId) count += 1;
  return count;
}

export function computeReviewStats(tasks: TaskInstance[]) {
  const reviewable = tasks.filter(isReviewableTask);
  return {
    total: reviewable.length,
    unverified: reviewable.filter((t) => t.verificationStatus === "unverified").length,
    rejected: reviewable.filter((t) => t.verificationStatus === "rejected").length,
    approved: reviewable.filter((t) => t.verificationStatus === "approved").length,
    /** Ready to deploy and still without a verdict: the ones that block a release. */
    readyToReview: reviewable.filter(
      (t) => t.executionStatus === "ready_for_deploy" && t.verificationStatus === "unverified",
    ).length,
    inProgress: reviewable.filter((t) => t.executionStatus === "in_progress").length,
  };
}
