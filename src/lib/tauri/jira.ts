import { invoke } from "@tauri-apps/api/core";
import type { TaskInstance, WorkStage } from "../tauri";

export type TaskJiraLink = {
  id: string;
  workspaceId: string;
  taskInstanceId: string;
  jiraIssueId: string;
  issueKey: string;
  issueSummary: string;
  issueStatus: string | null;
  issueUrl?: string | null;
  note: string | null;
  createdAt: string;
};

export type JiraConnection = {
  id: string;
  workspaceId: string;
  name: string;
  baseUrl: string;
  authType: string;
  apiVersion: string;
  enabled: number;
  createdAt: string;
  updatedAt: string;
  selectedProjectKey?: string | null;
  defaultIssueType?: string | null;
  defaultLabels?: string | null;
  defaultTargetStatus?: string | null;
};

export type JiraBoard = { id: string; name: string };
export type JiraBoardStatus = { id: string; name: string };
export type JiraBoardColumn = { name: string; statuses: JiraBoardStatus[] };
export type JiraExecutionStatus = TaskInstance["executionStatus"];
export type JiraStatusMapping = {
  id: string;
  connectionId: string;
  jiraStatusId: string;
  jiraStatusName: string;
  executionStatus: JiraExecutionStatus;
  createdAt: string;
  updatedAt: string;
};
export type JiraStatusMappingSettings = {
  connectionId: string;
  boardId: string | null;
  boardName: string | null;
  mappings: JiraStatusMapping[];
};

export type JiraProject = {
  id: string;
  connectionId: string;
  jiraProjectId: string;
  projectKey: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type JiraUser = {
  id: string;
  connectionId: string;
  jiraAccountId: string | null;
  jiraUsername: string | null;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  personId: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

export type JiraIssueRecord = {
  id: string;
  connectionId: string;
  jiraIssueId: string;
  issueKey: string;
  projectKey: string | null;
  summary: string;
  description: string | null;
  priority: string | null;
  status: string | null;
  issueType: string | null;
  assigneeJiraUserId: string | null;
  parentIssueKey: string | null;
  labelsJson?: string | null;
  jiraUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type JiraIssueLinkRecord = {
  id: string;
  connectionId: string;
  jiraIssueId: string;
  linkType: string;
  linkedIssueKey: string;
  createdAt: string;
};

export type JiraIssuePreview = {
  jiraIssueId: string;
  issueKey: string;
  projectKey: string | null;
  summary: string;
  status: string | null;
  issueType: string | null;
  assigneeDisplayName: string | null;
  parentIssueKey: string | null;
  labels?: string[];
  jiraUpdatedAt: string | null;
};

export function getJiraIssueLabels(issue: { labelsJson?: string | null }): string[] {
  if (!issue.labelsJson) return [];
  try {
    const parsed = JSON.parse(issue.labelsJson);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function isJiraSubtask(issue: { parentIssueKey?: string | null; issueType?: string | null }): boolean {
  if (issue.parentIssueKey && issue.parentIssueKey.trim().length > 0) {
    return true;
  }
  const typeLower = (issue.issueType ?? "").toLowerCase();
  // Matches remote Jira data written in English or Persian; not UI text, so it stays out of the catalogs.
  return (
    typeLower.includes("sub") ||
    typeLower.includes("ساب") ||
    typeLower.includes("فرعی")
  );
}

export type SyncLinkedJiraTasksResult = {
  updatedTasksCount: number;
  updatedIssuesCount: number;
  deletedIssueKeys?: string[];
  /** Issues whose status history could not be loaded, so stage times are missing. */
  historyFailedKeys: string[];
  tasks: TaskInstance[];
  issues: JiraIssueRecord[];
  links: TaskJiraLink[];
};

export type JiraSyncRun = {
  id: string;
  connectionId: string;
  startedAt: string;
  finishedAt: string | null;
  status: "running" | "succeeded" | "failed";
  cursor: string | null;
  importedCount: number;
  updatedCount: number;
  errorSummary: string | null;
};

export function listTaskJiraLinks(workspaceId: string, taskId: string): Promise<TaskJiraLink[]> {
  return invoke<TaskJiraLink[]>("task_jira_link_list", { input: { workspaceId, taskId } });
}

export function listWorkspaceTaskJiraLinks(workspaceId: string): Promise<TaskJiraLink[]> {
  return invoke<TaskJiraLink[]>("workspace_task_jira_links_list", { input: { workspaceId } });
}

export function createTaskJiraLink(
  workspaceId: string,
  taskInstanceId: string,
  jiraIssueId: string,
  note?: string,
): Promise<TaskJiraLink> {
  return invoke<TaskJiraLink>("task_jira_link_create", {
    input: { workspaceId, taskInstanceId, jiraIssueId, note: note || null },
  });
}

export function deleteTaskJiraLink(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("task_jira_link_delete", { input: { workspaceId, id } });
}

export function listJiraConnections(workspaceId: string): Promise<JiraConnection[]> {
  return invoke<JiraConnection[]>("jira_connection_list", { input: { workspaceId } });
}

export function createJiraConnection(
  workspaceId: string,
  name: string,
  baseUrl: string,
  personalAccessToken: string,
  selectedProjectKey?: string | null,
): Promise<JiraConnection> {
  const input: {
    workspaceId: string;
    name: string;
    baseUrl: string;
    personalAccessToken: string;
    selectedProjectKey?: string | null;
  } = { workspaceId, name, baseUrl, personalAccessToken };
  if (selectedProjectKey !== undefined) {
    input.selectedProjectKey = selectedProjectKey;
  }
  return invoke<JiraConnection>("jira_connection_create", { input });
}

export function setJiraConnectionProject(
  workspaceId: string,
  connectionId: string,
  projectKey: string | null,
): Promise<JiraConnection> {
  return invoke<JiraConnection>("jira_connection_set_project", {
    input: { workspaceId, connectionId, projectKey },
  });
}

export type UpdateJiraConnectionSettingsInput = {
  workspaceId: string;
  connectionId: string;
  selectedProjectKey?: string | null;
  defaultIssueType?: string | null;
  defaultLabels?: string | null;
  defaultTargetStatus?: string | null;
};

export function updateJiraConnectionSettings(
  input: UpdateJiraConnectionSettingsInput,
): Promise<JiraConnection> {
  return invoke<JiraConnection>("jira_connection_update_settings", { input });
}

export function updateJiraConnectionPat(
  workspaceId: string,
  connectionId: string,
  token: string,
): Promise<JiraConnection> {
  return invoke<JiraConnection>("jira_connection_update_pat", {
    input: { workspaceId, connectionId, token },
  });
}

export function deleteJiraConnection(workspaceId: string, connectionId: string): Promise<void> {
  return invoke<void>("jira_connection_delete", { input: { workspaceId, connectionId } });
}

export function testJiraConnection(
  workspaceId: string,
  connectionId: string,
): Promise<{ status: string; displayName: string | null }> {
  return invoke("jira_connection_test", { input: { workspaceId, connectionId } });
}

export function listJiraBoards(workspaceId: string, connectionId: string): Promise<JiraBoard[]> {
  return invoke<JiraBoard[]>("jira_board_list", { input: { workspaceId, connectionId } });
}

export function listJiraBoardColumns(
  workspaceId: string,
  connectionId: string,
  boardId: string,
): Promise<JiraBoardColumn[]> {
  return invoke<JiraBoardColumn[]>("jira_board_columns", {
    input: { workspaceId, connectionId, boardId },
  });
}

export function getJiraStatusMappingSettings(
  workspaceId: string,
  connectionId: string,
): Promise<JiraStatusMappingSettings> {
  return invoke<JiraStatusMappingSettings>("jira_status_mapping_settings", {
    input: { workspaceId, connectionId },
  });
}

export function saveJiraStatusMappingSettings(input: {
  workspaceId: string;
  connectionId: string;
  boardId: string | null;
  boardName: string | null;
  mappings: Array<{
    jiraStatusId: string;
    jiraStatusName: string;
    executionStatus: JiraExecutionStatus;
  }>;
}): Promise<JiraStatusMappingSettings> {
  return invoke<JiraStatusMappingSettings>("jira_status_mapping_settings_save", { input });
}

export function listJiraProjects(workspaceId: string, connectionId: string): Promise<JiraProject[]> {
  return invoke<JiraProject[]>("jira_project_list", { input: { workspaceId, connectionId } });
}

export function discoverJiraProjects(workspaceId: string, connectionId: string): Promise<JiraProject[]> {
  return invoke<JiraProject[]>("jira_project_discover", { input: { workspaceId, connectionId } });
}

export function listJiraUsers(workspaceId: string, connectionId: string): Promise<JiraUser[]> {
  return invoke<JiraUser[]>("jira_user_list", { input: { workspaceId, connectionId } });
}

export function discoverJiraUsers(
  workspaceId: string,
  connectionId: string,
  projectKey: string,
): Promise<JiraUser[]> {
  return invoke<JiraUser[]>("jira_user_discover", {
    input: { workspaceId, connectionId, projectKey },
  });
}

export function mapJiraUser(
  workspaceId: string,
  connectionId: string,
  jiraUserId: string,
  personId: string | null,
): Promise<JiraUser> {
  return invoke<JiraUser>("jira_user_map", {
    input: { workspaceId, connectionId, jiraUserId, personId },
  });
}

export function downloadJiraUserAvatar(
  workspaceId: string,
  connectionId: string,
  jiraUserId: string,
): Promise<string | null> {
  return invoke<string | null>("jira_user_download_avatar", {
    input: { workspaceId, connectionId, jiraUserId },
  });
}

export function searchJiraIssues(
  workspaceId: string,
  connectionId: string,
  jql: string,
  startAt = 0,
  maxResults = 50,
): Promise<JiraIssuePreview[]> {
  return invoke<JiraIssuePreview[]>("jira_search", {
    input: { workspaceId, connectionId, jql, startAt, maxResults },
  });
}

export function listJiraIssues(
  workspaceId: string,
  connectionId: string | null = null,
): Promise<JiraIssueRecord[]> {
  return invoke<JiraIssueRecord[]>("jira_issue_list", { input: { workspaceId, connectionId } });
}

export function listJiraIssueLinks(
  workspaceId: string,
  connectionId: string,
  issueKey: string,
): Promise<JiraIssueLinkRecord[]> {
  return invoke<JiraIssueLinkRecord[]>("jira_issue_links_list", {
    input: { workspaceId, connectionId, issueKey },
  });
}

export function importJiraIssue(
  workspaceId: string,
  connectionId: string,
  issueKey: string,
): Promise<JiraIssueRecord> {
  return invoke<JiraIssueRecord>("jira_issue_import", {
    input: { workspaceId, connectionId, issueKey },
  });
}

export function getJiraIssueChangelog(
  workspaceId: string,
  connectionId: string,
  issueKey: string,
): Promise<unknown> {
  return invoke("jira_issue_changelog", { input: { workspaceId, connectionId, issueKey } });
}

export function syncJira(
  workspaceId: string,
  connectionId: string,
  jql: string,
): Promise<JiraSyncRun> {
  return invoke<JiraSyncRun>("jira_sync", { input: { workspaceId, connectionId, jql } });
}

export function listJiraSyncRuns(workspaceId: string, connectionId: string): Promise<JiraSyncRun[]> {
  return invoke<JiraSyncRun[]>("jira_sync_run_list", { input: { workspaceId, connectionId } });
}

export function syncLinkedJiraTasks(
  workspaceId: string,
  taskInstanceId?: string | null,
): Promise<SyncLinkedJiraTasksResult> {
  return invoke<SyncLinkedJiraTasksResult>("sync_linked_jira_tasks", {
    input: { workspaceId, taskInstanceId: taskInstanceId ?? null },
  });
}

/** A task's times and working minutes per stage; null when not measured. */
export type TaskStageTimes = Record<WorkStage, number | null> & {
  startAt: string | null;
  completedAt: string | null;
};

export type TimeRepairTask = {
  taskId: string;
  name: string;
  issueKey: string | null;
  before: TaskStageTimes;
  after: TaskStageTimes;
  /** Jira contradicts a time recorded in TeamBin, which stays. */
  hasConflict: boolean;
};

export type TimeRepairPreview = {
  id: string;
  checkedCount: number;
  /** Every completed task, before and after the repair. */
  stages: Array<{
    stage: WorkStage;
    medianBefore: number | null;
    measuredBefore: number;
    medianAfter: number | null;
    measuredAfter: number;
  }>;
  tasks: TimeRepairTask[];
  needsSyncKeys: string[];
  unavailableKeys: string[];
};

export type TimeRepairResult = { repairedCount: number; changedSinceCount: number };

/** Compares every task's times with Jira. Changes nothing. */
export function previewTimeRepair(workspaceId: string): Promise<TimeRepairPreview> {
  return invoke<TimeRepairPreview>("jira_time_repair_preview", { input: { workspaceId } });
}

/** Makes a backup and writes the approved preview, without the skipped tasks. */
export function applyTimeRepair(
  workspaceId: string,
  repairId: string,
  skipTaskIds: string[],
): Promise<TimeRepairResult> {
  return invoke<TimeRepairResult>("jira_time_repair_apply", {
    input: { workspaceId, repairId, skipTaskIds },
  });
}

export type CreateJiraIssueFromTaskInput = {
  workspaceId: string;
  taskInstanceId: string;
  connectionId?: string | null;
  projectKey?: string | null;
  issueType?: string | null;
  summary?: string | null;
  description?: string | null;
  labels?: string[] | null;
  priority?: string | null;
  targetStatus?: string | null;
};

export type CreateJiraIssueFromTaskResult = {
  link: TaskJiraLink;
  issue: JiraIssueRecord;
  jiraIssueKey: string;
};

export function createJiraIssueFromTask(
  input: CreateJiraIssueFromTaskInput,
): Promise<CreateJiraIssueFromTaskResult> {
  return invoke<CreateJiraIssueFromTaskResult>("jira_create_issue_from_task", { input });
}

export type JiraIssueForTask = {
  jiraIssueId: string;
  issueKey: string;
  projectKey: string;
  summary: string;
  description: string | null;
  priority: string | null;
  status: string;
  importance: "low" | "medium" | "high" | "critical";
  assigneeName: string | null;
  assigneeEmail: string | null;
  matchedPersonId: string | null;
  matchedPersonName: string | null;
  connectionId: string;
  issueUrl: string | null;
  createdAt?: string | null;
  /** The issue's status through the connection's status mapping. */
  executionStatus: TaskInstance["executionStatus"];
  /** Stage times from the Jira history, or null when it does not have them. */
  startAt: string | null;
  qaAt: string | null;
  readyAt: string | null;
  completedAt: string | null;
};

export function jiraGetIssueForTask(
  workspaceId: string,
  issueKey: string,
  connectionId?: string | null,
): Promise<JiraIssueForTask> {
  return invoke<JiraIssueForTask>("jira_get_issue_for_task", {
    input: {
      workspaceId,
      issueKey,
      connectionId: connectionId ?? null,
    },
  });
}
