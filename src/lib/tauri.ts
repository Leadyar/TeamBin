import { invoke } from "@tauri-apps/api/core";

export type HealthStatus = {
  status: "ok";
  appVersion: string;
  schemaVersion: number;
};

export type MigrationStatus = {
  schemaVersion: number;
  appliedCount: number;
  preMigrationBackups: string[];
};

export type Workspace = {
  id: string;
  name: string;
  timezone: string;
  color: string;
  createdAt: string;
  connectedJira?: string | null;
};

export type Team = {
  id: string;
  workspaceId: string;
  name: string;
  color: string;
  createdAt: string;
};

export type Person = {
  id: string;
  workspaceId: string;
  teamId: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string | null;
  avatarUrl: string | null;
  email: string | null;
  phone: string | null;
  dateOfBirth: string | null;
  createdAt: string;
};

export type ChecklistTemplate = {
  id: string;
  workspaceId: string;
  name: string;
  recurrenceType: "daily" | "weekly" | "monthly" | "custom" | "one_time";
  recurrenceRule: string | null;
  active: number;
  createdAt: string;
};

export type ChecklistInstance = {
  id: string;
  workspaceId: string;
  templateId: string;
  periodStart: string;
  periodEnd: string;
  createdAt: string;
};

export type ImportanceLevel = "low" | "medium" | "high" | "critical";
export type OutcomeVisibility = "observable" | "non_observable";
export type ObservationEntryKind = "note" | "problem" | "recognition";
export type EvidenceKind = "file" | "link" | "text";

export type TaskTemplate = {
  id: string;
  workspaceId: string;
  checklistTemplateId: string | null;
  name: string;
  description: string | null;
  defaultAssigneeId: string | null;
  defaultAssigneeIds?: string | string[];
  recurrenceType: ChecklistTemplate["recurrenceType"];
  recurrenceRule: string | null;
  importance: ImportanceLevel;
  outcomeVisibility: OutcomeVisibility;
  createdAt: string;
};

export type TaskInstance = {
  id: string;
  workspaceId: string;
  templateId: string;
  checklistInstanceId: string | null;
  assigneeId: string | null;
  assigneeIds?: string | string[];
  startAt?: string | null;
  qaAt?: string | null;
  readyAt?: string | null;
  originalDueAt: string;
  dueAt: string;
  deadlineAt: string | null;
  completedAt?: string | null;
  executionStatus:
    | "pending"
    | "in_progress"
    | "ready_for_qa"
    | "ready_for_deploy"
    | "blocked"
    | "completed"
    | "cancelled";
  verificationStatus: "unverified" | "approved" | "rejected";
  importance: ImportanceLevel;
  outcomeVisibility: OutcomeVisibility;
  sortOrder: number;
  createdAt: string;
  labelsJson?: string;
};

export type TaskLabel = { id: string; workspaceId: string; name: string; color: string; createdAt: string; assignedTaskCount: number };

export function listTaskLabels(workspaceId: string) {
  return invoke<TaskLabel[]>("task_label_list", { input: { workspaceId } });
}
export function createTaskLabel(workspaceId: string, name: string, color?: string) {
  return invoke<TaskLabel>("task_label_create", { input: { workspaceId, name, color: color ?? "#2563eb" } });
}
export function updateTaskLabel(input: { workspaceId: string; id: string; name: string; color: string }) {
  return invoke<TaskLabel>("task_label_update", { input });
}
export function deleteTaskLabel(workspaceId: string, id: string) {
  return invoke<void>("task_label_delete", { input: { workspaceId, id } });
}

export function getTaskLabels(task: TaskInstance): string[] {
  if (!task.labelsJson) return [];
  try {
    const parsed = JSON.parse(task.labelsJson);
    return Array.isArray(parsed) ? parsed.filter((label): label is string => typeof label === "string").slice(0, 1) : [];
  } catch { return []; }
}

export function getTaskAssigneeIds(task: TaskInstance): string[] {
  if (Array.isArray(task.assigneeIds) && task.assigneeIds.length > 0) return task.assigneeIds;
  if (typeof task.assigneeIds === "string") {
    try {
      const parsed = JSON.parse(task.assigneeIds);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // ignore
    }
  }
  return task.assigneeId ? [task.assigneeId] : [];
}

export function getTemplateAssigneeIds(template: TaskTemplate): string[] {
  if (Array.isArray(template.defaultAssigneeIds) && template.defaultAssigneeIds.length > 0) {
    return template.defaultAssigneeIds;
  }
  if (typeof template.defaultAssigneeIds === "string") {
    try {
      const parsed = JSON.parse(template.defaultAssigneeIds);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // ignore malformed legacy data and use the primary id below
    }
  }
  return template.defaultAssigneeId ? [template.defaultAssigneeId] : [];
}

export type QuickCreatedTask = {
  template: TaskTemplate;
  task: TaskInstance;
};

export type TaskEvent = {
  id: string;
  workspaceId: string;
  taskInstanceId: string;
  eventType: string;
  fromExecutionStatus: string | null;
  toExecutionStatus: string | null;
  fromVerificationStatus: string | null;
  toVerificationStatus: string | null;
  fromDueAt: string | null;
  toDueAt: string | null;
  metadataJson: string;
  occurredAt: string;
};

export type PostponementEvent = {
  id: string;
  workspaceId: string;
  taskInstanceId: string;
  previousDueAt: string;
  newDueAt: string;
  reason: string | null;
  occurredAt: string;
};

export type Observation = {
  id: string;
  workspaceId: string;
  taskInstanceId: string | null;
  authorPersonId: string | null;
  subjectPersonId: string | null;
  entryKind: ObservationEntryKind;
  importance: ImportanceLevel;
  resolvedAt: string | null;
  title: string;
  detail: string;
  category: string;
  createdAt: string;
};

export type Review = {
  id: string;
  workspaceId: string;
  taskInstanceId: string;
  reviewerPersonId: string | null;
  outcome: "approved" | "needs_follow_up" | "rejected";
  qualityScore: number | null;
  issueFlag: number;
  notes: string;
  createdAt: string;
};

export type FollowUpAction = {
  id: string;
  workspaceId: string;
  taskInstanceId?: string | null;
  title: string;
  description: string;
  ownerType: "self" | "person";
  assigneePersonId: string | null;
  dueAt: string;
  status: "open" | "in_progress" | "completed" | "cancelled";
  priority: "low" | "medium" | "high" | "urgent";
  resolutionNotes?: string | null;
  resultingTaskInstanceId?: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The meeting note or 1:1 this action item came from. */
  meetingNoteId?: string | null;
};

export type FollowUpUpdate = {
  id: string;
  workspaceId: string;
  followUpActionId: string;
  authorPersonId: string | null;
  notes: string;
  createdAt: string;
};

export type FollowUpActionItem = FollowUpAction & {
  taskTitle?: string | null;
  taskImportance?: string | null;
  taskExecutionStatus?: string | null;
  taskDueAt?: string | null;
  resultingTaskTitle?: string | null;
  resultingTaskExecutionStatus?: string | null;
  assigneeName?: string | null;
  assigneeAvatarUrl?: string | null;
  updatesCount: number;
};

export type FlaggedBlockerItem = {
  id: string;
  itemKind: "review_flag" | "problem_observation";
  taskInstanceId: string;
  taskTitle: string;
  taskImportance: string;
  taskExecutionStatus: string;
  taskDueAt: string;
  reporterName?: string | null;
  reporterAvatarUrl?: string | null;
  notes: string;
  qualityScore?: number | null;
  importance?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
  resolutionNotes?: string | null;
  linkedFollowUpCount: number;
};

export type FollowUpsOverview = {
  followUpActions: FollowUpActionItem[];
  flaggedBlockers: FlaggedBlockerItem[];
  updates: FollowUpUpdate[];
};

export type Evidence = {
  id: string;
  workspaceId: string;
  taskInstanceId: string | null;
  observationId: string | null;
  evidenceKind: EvidenceKind;
  title: string | null;
  url: string | null;
  textContent: string | null;
  sha256: string | null;
  relativePath: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
};

export type EvidenceContent = {
  id: string;
  evidenceKind: EvidenceKind;
  title: string | null;
  url: string | null;
  originalName: string;
  mimeType: string;
  sha256: string | null;
  verified: boolean;
  contentBase64: string;
  textPreview: string | null;
};

export type ImportanceCountBreakdown = {
  critical: number;
  high: number;
  medium: number;
  low: number;
};

export type PersonEffectivenessSummary = {
  personId: string;
  displayName: string;
  assignedCount: number;
  completedCount: number;
  onTimeCount: number;
  onTimeRate: number;
  postponedCount: number;
  postponedOccurrenceTotal: number;
  observableCompletedCount: number;
  nonObservableCompletedCount: number;
  approvedCount: number;
  rejectedOrFollowupCount: number;
  ratedReviewCount: number;
  averageQualityScore: number | null;
  problemCount: number;
  unresolvedProblemCount: number;
  recognitionCount: number;
  completedByImportance: ImportanceCountBreakdown;
  problemsByImportance: ImportanceCountBreakdown;
  weightedDeliveryPoints: number;
  sourceTaskIds: string[];
  sourceObservationIds: string[];
  explanation: string;
};

/** Limits for the personal report's blockers and improvement rules. */
export type PersonalReportThresholds = {
  stalledWorkingDays: number;
  /** How long each stage should take. The last one is the release stage. */
  waitingWorkingDays: number;
  developmentWorkingDays: number;
  testingWorkingDays: number;
  waitingDeployWorkingDays: number;
  repeatPostponementCount: number;
  wipLimit: number;
  onTimeTarget: number;
  firstPassTarget: number;
  postponementRateLimit: number;
  evidenceCoverageTarget: number;
  timeTrackingTarget: number;
  minSample: number;
};

export type ScoreConfidence = "none" | "low" | "medium" | "high";
export type ReportSeverity = "high" | "medium" | "low";

/** One measured input of a scorecard dimension: a 0–1 ratio and its sample. */
export type PersonalScoreInput = {
  key: string;
  value: number;
  sampleSize: number;
};

export type PersonalScoreDimension = {
  key: "delivery" | "predictability" | "quality" | "flow" | "collaboration";
  /** 0–100; null when nothing was measured. */
  score: number | null;
  sampleSize: number;
  confidence: ScoreConfidence;
  inputs: PersonalScoreInput[];
};

export type PersonalScorecard = {
  overall: number | null;
  overallConfidence: ScoreConfidence;
  dimensions: PersonalScoreDimension[];
};

export type PersonalBlockerKind =
  | "task_blocked"
  | "stalled_in_progress"
  | "waiting_qa"
  | "waiting_deploy"
  | "overdue"
  | "repeat_postponement"
  | "open_problem"
  | "open_review_flag"
  | "overdue_follow_up";

export type PersonalBlocker = {
  kind: PersonalBlockerKind;
  severity: ReportSeverity;
  sourceId: string;
  taskId: string | null;
  title: string;
  detail: string | null;
  since: string;
  /** Working minutes from `since` to the report's as-of instant. */
  ageMinutes: number;
  reasons: string[];
};

export type PersonalImprovement = {
  code: string;
  kind: "improvement" | "strength";
  severity: ReportSeverity;
  unit: "ratio" | "count" | "minutes";
  value: number;
  threshold: number;
  sampleSize: number;
  taskIds: string[];
};

/** The four stages of a task, in the order of the work. */
export type WorkStage = "waiting" | "development" | "testing" | "release";

/** Time completed tasks spent in one stage. Only tasks that measured it count. */
export type StageTimeSummary = {
  stage: WorkStage;
  medianMinutes: number | null;
  sampleSize: number;
  /** The stage's time limit in working minutes, and how many tasks kept to it. */
  limitMinutes: number;
  withinLimitCount: number;
};

export type PersonalFlowMetrics = {
  createdCount: number;
  carriedOverCount: number;
  overdueOpenCount: number;
  wipCount: number;
  stalledCount: number;
  waitingDeployCount: number;
  reopenedCount: number;
  cycleTimeMedianMinutes: number | null;
  cycleTimeP85Minutes: number | null;
  leadTimeMedianMinutes: number | null;
  deployWaitMedianMinutes: number | null;
  /** Median time in each stage (empty or absent in older saved reports). */
  stages?: StageTimeSummary[];
  /** Median development time of completed tasks (absent in older saved reports). */
  devTimeMedianMinutes?: number | null;
  /** Completed tasks whose deploy wait passed the limit. */
  deployWaitOverLimitCount?: number;
  /** Working minutes in the period with work in development; overlaps counted once. Not hours worked. */
  busyMinutes?: number | null;
  /** The person's working minutes in the period after holidays and time off. */
  availableMinutes?: number | null;
};

export type PersonalKpiLabelSummary = {
  label: string;
  taskCount: number;
  completedCount: number;
  totalTimeMinutes: number;
  devTimeMinutes: number;
  /** Completed tasks that measured the stage. The counts are 0 in older saved reports. */
  devTaskCount?: number;
  qaTimeMinutes?: number;
  qaTaskCount?: number;
  deployTimeMinutes: number;
  deployTaskCount?: number;
  onTimeCount: number;
  weightedDeliveryPoints: number;
};

export type PersonalKpiTaskReview = {
  id: string;
  outcome: string;
  notes: string;
  qualityScore: number | null;
  issueFlag: boolean;
  reviewerName: string | null;
  createdAt: string;
  resolvedAt?: string | null;
};

export type PersonalKpiTaskEvidence = {
  id: string;
  evidenceKind: string;
  title: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  relativePath: string | null;
  url: string | null;
  textContent: string | null;
  createdAt: string;
};

export type PersonalKpiTaskDetail = {
  taskId: string;
  templateName: string;
  description: string | null;
  importance: "low" | "normal" | "high" | "critical";
  executionStatus: string;
  verificationStatus: string;
  labels: string[];
  assigneeNames: string[];
  startAt: string | null;
  readyForQaAt?: string | null;
  readyForDeployAt: string | null;
  completedAt: string | null;
  dueAt: string;
  deadlineAt: string | null;
  /** Deadline, else the first planned date. */
  commitmentAt?: string | null;
  /** The commitment on-time is measured against, when a day off moved it. */
  effectiveCommitmentAt?: string | null;
  /** The due date overdue is measured against, when a day off moved it. */
  effectiveDueAt?: string | null;
  /** Null unless completed with a commitment. */
  isOnTime: boolean | null;
  slipMinutes?: number | null;
  isOverdue?: boolean;
  completedInPeriod?: boolean;
  carriedOver?: boolean;
  statusSince?: string | null;
  reopenCount?: number;
  postponementCount?: number;
  postponementReasons?: string[];
  /** Every stretch of work by stage (empty or absent in older saved reports). */
  stageSpans?: Array<{ stage: WorkStage; startAt: string; endAt: string }>;
  /** Working minutes per stage; null when the stage was not measured. */
  waitingTimeMinutes?: number | null;
  devTimeMinutes: number | null;
  qaTimeMinutes?: number | null;
  deployTimeMinutes: number | null;
  totalTimeMinutes: number | null;
  reviews: PersonalKpiTaskReview[];
  evidence: PersonalKpiTaskEvidence[];
  isJiraLinked: boolean;
  jiraIssueKeys: string[];
  isOffDay?: boolean;
  isOffHours?: boolean;
  workScheduleStatus?: "standard" | "off_day" | "off_hours" | "off_day_and_hours" | string;
};

export type PersonalKpiPersonSummary = {
  personId: string;
  displayName: string;
  assignedCount: number;
  startedCount: number;
  completedCount: number;
  openCount: number;
  inProgressCount: number;
  cancelledCount: number;
  completionRate: number;
  onTimeCount: number;
  onTimeRate: number;
  onTimeSample?: number;
  postponedCount: number;
  postponedOccurrenceTotal: number;
  offDayTaskCount?: number;
  offHoursTaskCount?: number;
  observableCompletedCount: number;
  nonObservableCompletedCount: number;
  approvedCount: number;
  rejectedOrFollowupCount: number;
  reviewCount: number;
  ratedReviewCount: number;
  issueFlagCount: number;
  averageQualityScore: number | null;
  noteCount: number;
  problemCount: number;
  unresolvedProblemCount: number;
  recognitionCount: number;
  evidenceCount: number;
  fileEvidenceCount: number;
  linkEvidenceCount: number;
  textEvidenceCount: number;
  totalTimeMinutes: number;
  averageTimeMinutes: number | null;
  devTimeMinutes: number;
  deployTimeMinutes: number;
  averageDevTimeMinutes: number | null;
  averageDeployTimeMinutes: number | null;
  unlinkedJiraTaskCount: number;
  linkedJiraTaskCount: number;
  tasksWithDurationCount: number;
  missingDurationCount: number;
  completedByImportance: ImportanceCountBreakdown;
  weightedDeliveryPoints: number;
  scorecard: PersonalScorecard;
  flow: PersonalFlowMetrics;
  blockers: PersonalBlocker[];
  improvements: PersonalImprovement[];
  labelsBreakdown: PersonalKpiLabelSummary[];
  tasks: PersonalKpiTaskDetail[];
  sourceTaskIds: string[];
  sourceObservationIds: string[];
  sourceEvidenceIds: string[];
};

export type PersonalKpiTrendBucket = {
  periodStart: string;
  periodEnd: string;
  label: string;
  assignedCount: number;
  completedCount: number;
  weightedDeliveryPoints: number;
  completionRate: number;
  onTimeCount?: number;
  carriedOverCount?: number;
};

export type PersonalKpiAnalysis = {
  periodStart: string;
  periodEnd: string;
  /** Blockers and open counts are measured here: the period end, or now if earlier. */
  asOf: string;
  granularity: "weekly" | "monthly" | "custom";
  personId: string | null;
  personIds?: string[];
  teamId: string | null;
  people: PersonalKpiPersonSummary[];
  trend: PersonalKpiTrendBucket[];
  coverage: {
    taskCount: number;
    taskCountWithDuration: number;
    taskCountMissingDuration: number;
    observationCount: number;
    reviewCount: number;
    evidenceCount: number;
    peopleCount: number;
    multiAssigneeTaskCount: number;
    taskCountUnlinkedJira: number;
    taskCountLinkedJira: number;
  };
  methodology: string[];
  thresholds: PersonalReportThresholds;
  globalLabelsBreakdown: PersonalKpiLabelSummary[];
  totalUnlinkedJiraCount: number;
  totalLinkedJiraCount: number;
  totalDevTimeMinutes: number;
  totalDeployTimeMinutes: number;
  totalTasks: PersonalKpiTaskDetail[];
};

export type SavedReportHeader = {
  id: string;
  workspaceId: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  granularity: string;
  targetNames: string[];
  /** Size of the stored report JSON. */
  sizeBytes: number;
  createdAt: string;
};

export type SaveReportInput = {
  workspaceId: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  granularity: string;
  targetNames: string[];
  locale?: string;
  reportData: PersonalKpiAnalysis;
};

/** Per-workspace analytics settings, synced between devices. */
export type AnalyticsSettings = {
  workspaceId: string;
  workingHoursEnabled: boolean;
  /** "HH:mm" */
  workingStartHour: string;
  /** "HH:mm", after the start. */
  workingEndHour: string;
  /** Weekdays, Sunday = 0. */
  workingDays: number[];
  /** `null` means the default thresholds. */
  personalThresholds: PersonalReportThresholds | null;
  updatedAt: string;
};

export type AnalyticsSettingsInput = Omit<AnalyticsSettings, "updatedAt">;

export type SavedReportDetail = {
  header: SavedReportHeader;
  reportData: PersonalKpiAnalysis;
};

export type EvidenceVerificationReport = {
  checkedCount: number;
  validCount: number;
  missingCount: number;
  corruptedCount: number;
  issues: string[];
};

export type KpiDefinition = {
  id: string;
  workspaceId: string;
  key: string;
  name: string;
  description: string;
  metricType: "completed_task_count" | "completion_rate" | "verified_task_count" | "observation_count";
  active: number;
  createdAt: string;
  updatedAt: string;
};

export type KpiSnapshot = {
  id: string;
  workspaceId: string;
  kpiDefinitionId: string;
  periodStart: string;
  periodEnd: string;
  valueJson: string;
  calculationJson: string;
  inputWatermark: string;
  createdAt: string;
};

export type ReportSnapshot = {
  id: string;
  workspaceId: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  snapshotJson: string;
  inputWatermark: string;
  finalizedAt: string;
  reportKind: "weekly" | "personal";
  /** Layout of `snapshotJson`: 1 = original weekly brief, 2 = {@link WeeklyReport}. */
  schemaVersion: number;
  locale: string;
  teamId: string | null;
};

/** A task as listed in the weekly report. */
export type WeeklyTask = {
  taskId: string;
  name: string;
  status: TaskInstance["executionStatus"];
  importance: ImportanceLevel;
  outcomeVisibility: OutcomeVisibility;
  labels: string[];
  assigneeNames: string[];
  jiraKeys: string[];
  jiraParentKey: string | null;
  commitmentAt: string | null;
  /** Present when a day off moved the commitment on-time is measured against. */
  effectiveCommitmentAt?: string | null;
  dueAt: string | null;
  /** Present when a day off moved the due date overdue is measured against. */
  effectiveDueAt?: string | null;
  startedAt: string | null;
  completedAt: string | null;
  statusSince: string | null;
  onTime: boolean | null;
  slipMinutes: number | null;
  overdue: boolean;
  postponementCount: number;
  postponementReasons: string[];
  cycleMinutes: number | null;
  latestReviewOutcome: string | null;
  averageRating: number | null;
  openFlag: boolean;
  evidenceCount: number;
};

/** Tasks sharing a label, Jira epic, or status; an empty key means none. */
export type WeeklyGroup = { key: string; count: number; points: number; taskIds: string[] };

export type WeeklyPersonLoad = {
  personId: string;
  name: string;
  /** Absent before schema version 3. */
  teamId?: string | null;
  teamName?: string | null;
  pending: number;
  inProgress: number;
  /** Zero in reports saved before the Ready for QA status. */
  readyForQa?: number;
  readyForDeploy: number;
  /** Absent in reports saved before the Blocked status. */
  blocked?: number;
  overdue: number;
  taskIds: string[];
};

export type WeeklyPersonRow = {
  personId: string;
  name: string;
  /** Absent before schema version 3. */
  teamId?: string | null;
  teamName?: string | null;
  assigned: number;
  completed: number;
  onTime: number;
  onTimeSample: number;
  carriedOver: number;
  wip: number;
  overdue: number;
  blockers: number;
  highBlockers: number;
  reviews: number;
  averageRating: number | null;
  overallScore: number | null;
  overallConfidence: ScoreConfidence;
};

export type WeeklyReview = {
  reviewId: string;
  taskId: string;
  taskName: string;
  assigneeNames: string[];
  reviewerName: string | null;
  outcome: string;
  rating: number | null;
  issueFlag: boolean;
  notes: string;
  createdAt: string;
  resolvedAt: string | null;
};

export type WeeklyFollowUp = {
  id: string;
  title: string;
  ownerType: string;
  assigneeName: string | null;
  taskName: string | null;
  dueAt: string | null;
  status: string;
  priority: string;
  overdue: boolean;
  closedInPeriod: boolean;
  completedAt: string | null;
  latestUpdate: string | null;
  latestUpdateAt: string | null;
};

export type WeeklyRisk = PersonalBlocker & {
  personNames: string[];
  /**
   * Who answers for it: named people (in scope or not), nobody (unassigned
   * work), or the lead (their own follow-up). Missing in reports saved before
   * unowned risks were included, which only had "people".
   */
  ownerKind?: "people" | "unassigned" | "self";
};

export type WeeklyObservation = {
  id: string;
  title: string;
  detail: string;
  importance: ImportanceLevel;
  subjectNames: string[];
  taskName: string | null;
  resolved: boolean;
  createdAt: string;
  resolvedAt: string | null;
};

export type WeeklySummary = {
  deliveredCount: number;
  deliveredPoints: number;
  onTimeCount: number;
  onTimeSample: number;
  createdCount: number;
  cancelledCount: number;
  carriedOverCount: number;
  pendingCount: number;
  inProgressCount: number;
  readyForQaCount?: number;
  readyForDeployCount: number;
  blockedCount?: number;
  overdueCount: number;
  postponedTaskCount: number;
  postponementCount: number;
  blockerCount: number;
  highBlockerCount: number;
  reviewCount: number;
  firstPassCount: number;
  firstPassSample: number;
  averageRating: number | null;
  openFlagCount: number;
  followUpsOpen: number;
  followUpsOverdue: number;
  followUpsClosed: number;
  problemsNew: number;
  problemsOpen: number;
  problemsResolved: number;
  recognitionCount: number;
  cycleTimeMedianMinutes: number | null;
  cycleTimeP85Minutes: number | null;
  /** Median time in each stage (empty or absent in older saved reports). */
  stages?: StageTimeSummary[];
};

/** Inputs and outputs in one date range (or the whole period, for totals). */
export type WeeklyFlowBucket = {
  start: string;
  /** Exclusive. */
  end: string;
  /** False when the range ends after the report was measured. */
  complete: boolean;
  created: number;
  createdPoints: number;
  followUpsOpened: number;
  problemsRaised: number;
  delivered: number;
  deliveredPoints: number;
  cancelled: number;
  followUpsClosed: number;
  problemsResolved: number;
  reviews: number;
  openAtEnd: number;
};

/** One team's output and load; `teamId` null is work and people outside any team. */
export type WeeklyTeamRow = {
  teamId: string | null;
  name: string;
  people: number;
  created: number;
  delivered: number;
  deliveredPoints: number;
  onTime: number;
  onTimeSample: number;
  inFlight: number;
  overdue: number;
  blockers: number;
  highBlockers: number;
};

/** Work under a task's first label; an empty label is tasks without one. */
export type WeeklyLabelRow = {
  label: string;
  created: number;
  delivered: number;
  deliveredPoints: number;
  cancelled: number;
  inFlight: number;
  overdue: number;
};

export type WeeklyFlow = {
  granularity: "day" | "week" | "four_weeks";
  openAtStart: number;
  totals: WeeklyFlowBucket;
  buckets: WeeklyFlowBucket[];
};

/**
 * Snapshot JSON of a weekly report: `schemaVersion` 2, or 3 which adds
 * `flow` (missing in version 2 snapshots).
 */
export type WeeklyReport = {
  schemaVersion: 2 | 3;
  reportName: string;
  periodStart: string;
  periodEnd: string;
  asOf: string;
  locale: string;
  teamId: string | null;
  teamName: string | null;
  minImportance: ImportanceLevel;
  includeNonObservable: boolean;
  excludedCount: number;
  summary: WeeklySummary;
  flow?: WeeklyFlow;
  /** Absent before schema version 3. */
  teams?: WeeklyTeamRow[];
  labels?: WeeklyLabelRow[];
  delivered: WeeklyTask[];
  deliveredByLabel: WeeklyGroup[];
  deliveredByEpic: WeeklyGroup[];
  currentWork: WeeklyTask[];
  currentByStatus: WeeklyGroup[];
  currentByPerson: WeeklyPersonLoad[];
  slipped: WeeklyTask[];
  nextWeek: WeeklyTask[];
  reviews: WeeklyReview[];
  followUps: WeeklyFollowUp[];
  risks: WeeklyRisk[];
  problems: WeeklyObservation[];
  recognitions: WeeklyObservation[];
  team: WeeklyPersonRow[];
  kpis: Array<{ key: string; name: string; description: string; value: unknown; calculation: unknown }>;
  methodology: string[];
  source: string;
};

export type BackupProtectionMode = "plain" | "passphrase" | "os_keychain";

export type BackupRecord = {
  id: string;
  workspaceId: string | null;
  backupPath: string;
  databaseSha256: string;
  attachmentCount: number;
  protectionMode: BackupProtectionMode;
  encrypted: number;
  manifestSha256: string | null;
  createdAt: string;
};

export type BackupValidationReport = {
  record: BackupRecord;
  valid: boolean;
  verifiedAttachments: number;
  integrityCheck: string;
};

export type BackupRestoreReport = {
  restoredBackupId: string;
  preRestoreBackupId: string;
  restoredAttachments: number;
  schemaVersion: number;
};

export type SearchResult = {
  kind: "task" | "observation" | "jira_issue" | "person" | "checklist";
  id: string;
  title: string;
  detail: string;
};

export function healthCheck(): Promise<HealthStatus> {
  return invoke<HealthStatus>("health_check");
}

export function getMigrationStatus(): Promise<MigrationStatus> {
  return invoke<MigrationStatus>("migration_status");
}

export function listWorkspaces(): Promise<Workspace[]> {
  return invoke<Workspace[]>("workspace_list");
}

export function createWorkspace(
  name: string,
  timezone: string,
  color?: string,
): Promise<Workspace> {
  const input = color ? { name, timezone, color } : { name, timezone };
  return invoke<Workspace>("workspace_create", {
    input,
  });
}

export function updateWorkspace(
  id: string,
  name: string,
  timezone: string,
  color?: string,
): Promise<Workspace> {
  const input = color ? { id, name, timezone, color } : { id, name, timezone };
  return invoke<Workspace>("workspace_update", {
    input,
  });
}

export function deleteWorkspace(workspaceId: string): Promise<void> {
  return invoke<void>("workspace_delete", { input: { workspaceId } });
}

export function listTeams(workspaceId: string): Promise<Team[]> {
  return invoke<Team[]>("team_list", { input: { workspaceId } });
}

export function createTeam(
  workspaceId: string,
  name: string,
  color?: string | null,
): Promise<Team> {
  return invoke<Team>("team_create", { input: { workspaceId, name, color: color || null } });
}

export function updateTeam(
  workspaceId: string,
  id: string,
  name: string,
  color?: string | null,
): Promise<Team> {
  return invoke<Team>("team_update", { input: { workspaceId, id, name, color: color || null } });
}

export function deleteTeam(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("team_delete", { input: { workspaceId, id } });
}

export function listPeople(workspaceId: string): Promise<Person[]> {
  return invoke<Person[]>("person_list", { input: { workspaceId } });
}

export type CreatePersonInput = {
  workspaceId: string;
  teamId?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  role?: string | null;
  avatarUrl?: string | null;
  email?: string | null;
  phone?: string | null;
  dateOfBirth?: string | null;
};

export type UpdatePersonInput = {
  workspaceId: string;
  id: string;
  teamId?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  role?: string | null;
  avatarUrl?: string | null;
  email?: string | null;
  phone?: string | null;
  dateOfBirth?: string | null;
};

export function createPerson(input: CreatePersonInput): Promise<Person> {
  return invoke<Person>("person_create", { input });
}

export function updatePerson(input: UpdatePersonInput): Promise<Person> {
  return invoke<Person>("person_update", { input });
}

export function deletePerson(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("person_delete", { input: { workspaceId, id } });
}

export function listChecklistTemplates(workspaceId: string): Promise<ChecklistTemplate[]> {
  return invoke<ChecklistTemplate[]>("checklist_template_list", { input: { workspaceId } });
}

export function createChecklistTemplate(
  workspaceId: string,
  name: string,
  recurrenceType: ChecklistTemplate["recurrenceType"],
  recurrenceRule: string | null,
): Promise<ChecklistTemplate> {
  return invoke<ChecklistTemplate>("checklist_template_create", {
    input: { workspaceId, name, recurrenceType, recurrenceRule },
  });
}

export function updateChecklistTemplate(
  workspaceId: string,
  id: string,
  name: string,
  recurrenceType: ChecklistTemplate["recurrenceType"],
  recurrenceRule: string | null,
  active: boolean,
): Promise<ChecklistTemplate> {
  return invoke<ChecklistTemplate>("checklist_template_update", {
    input: { workspaceId, id, name, recurrenceType, recurrenceRule, active },
  });
}

export function deleteChecklistTemplate(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("checklist_template_delete", { input: { workspaceId, id } });
}

export function listChecklistInstances(workspaceId: string): Promise<ChecklistInstance[]> {
  return invoke<ChecklistInstance[]>("checklist_instance_list", { input: { workspaceId } });
}

export function generateChecklistInstance(
  workspaceId: string,
  templateId: string,
  periodDateUtc: string,
): Promise<ChecklistInstance> {
  return invoke<ChecklistInstance>("checklist_generate", {
    input: { workspaceId, templateId, periodDateUtc },
  });
}

/** Generated-task counts per template; templates without tasks are absent. */
export type TaskTemplateUsage = {
  templateId: string;
  taskCount: number;
  openCount: number;
  lastDueAt: string | null;
};

export function listTaskTemplateUsage(workspaceId: string): Promise<TaskTemplateUsage[]> {
  return invoke<TaskTemplateUsage[]>("task_template_usage", { input: { workspaceId } });
}

export function listTaskTemplates(workspaceId: string): Promise<TaskTemplate[]> {
  return invoke<TaskTemplate[]>("task_template_list", { input: { workspaceId } });
}

export function createTaskTemplate(
  workspaceId: string,
  name: string,
  recurrenceType: TaskTemplate["recurrenceType"],
  recurrenceRule: string | null,
  options?: {
    description?: string | null;
    checklistTemplateId?: string | null;
    defaultAssigneeId?: string | null;
    defaultAssigneeIds?: string[] | null;
    importance?: ImportanceLevel;
    outcomeVisibility?: OutcomeVisibility;
  },
): Promise<TaskTemplate> {
  return invoke<TaskTemplate>("task_template_create", {
    input: {
      workspaceId,
      name,
      description: options?.description ?? null,
      checklistTemplateId: options?.checklistTemplateId ?? null,
      defaultAssigneeId: options?.defaultAssigneeId ?? null,
      ...(options?.defaultAssigneeIds !== undefined
        ? { defaultAssigneeIds: options.defaultAssigneeIds }
        : {}),
      recurrenceType,
      recurrenceRule,
      importance: options?.importance ?? "medium",
      outcomeVisibility: options?.outcomeVisibility ?? "observable",
    },
  });
}

export function updateTaskTemplate(
  workspaceId: string,
  id: string,
  name: string,
  recurrenceType: TaskTemplate["recurrenceType"],
  recurrenceRule: string | null,
  options?: {
    description?: string | null;
    checklistTemplateId?: string | null;
    defaultAssigneeId?: string | null;
    defaultAssigneeIds?: string[] | null;
    importance?: ImportanceLevel;
    outcomeVisibility?: OutcomeVisibility;
  },
): Promise<TaskTemplate> {
  return invoke<TaskTemplate>("task_template_update", {
    input: {
      workspaceId,
      id,
      name,
      description: options?.description ?? null,
      checklistTemplateId: options?.checklistTemplateId ?? null,
      defaultAssigneeId: options?.defaultAssigneeId ?? null,
      ...(options?.defaultAssigneeIds !== undefined
        ? { defaultAssigneeIds: options.defaultAssigneeIds }
        : {}),
      recurrenceType,
      recurrenceRule,
      importance: options?.importance ?? "medium",
      outcomeVisibility: options?.outcomeVisibility ?? "observable",
    },
  });
}

export function quickCreateTask(input: {
  workspaceId: string;
  name: string;
  description?: string | null;
  checklistTemplateId?: string | null;
  assigneeId?: string | null;
  assigneeIds?: string[] | null;
  labels?: string[];
  startAt?: string | null;
  qaAt?: string | null;
  readyAt?: string | null;
  dueAt: string;
  deadlineAt?: string | null;
  executionStatus?: Exclude<TaskInstance["executionStatus"], "cancelled">;
  importance?: ImportanceLevel;
  outcomeVisibility?: OutcomeVisibility;
  createdAt?: string | null;
  completedAt?: string | null;
}): Promise<QuickCreatedTask> {
  const primaryAssigneeId = input.assigneeId ?? (input.assigneeIds && input.assigneeIds[0]) ?? null;
  return invoke<QuickCreatedTask>("task_quick_create", {
    input: {
      workspaceId: input.workspaceId,
      name: input.name,
      description: input.description ?? null,
      checklistTemplateId: input.checklistTemplateId ?? null,
      assigneeId: primaryAssigneeId,
      ...(input.assigneeIds !== undefined ? { assigneeIds: input.assigneeIds } : {}),
      ...(input.labels !== undefined ? { labels: input.labels } : {}),
      ...(input.startAt !== undefined ? { startAt: input.startAt } : {}),
      ...(input.qaAt !== undefined ? { qaAt: input.qaAt } : {}),
      ...(input.readyAt !== undefined ? { readyAt: input.readyAt } : {}),
      dueAt: input.dueAt,
      ...(input.deadlineAt !== undefined ? { deadlineAt: input.deadlineAt } : {}),
      ...(input.executionStatus !== undefined ? { executionStatus: input.executionStatus } : {}),
      importance: input.importance ?? "medium",
      outcomeVisibility: input.outcomeVisibility ?? "observable",
      ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
      ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
    },
  });
}

export function updateTaskMeta(input: {
  workspaceId: string;
  taskId: string;
  assigneeId?: string | null;
  assigneeIds?: string[] | null;
  labels?: string[];
  startAt?: string | null;
  clearStartAt?: boolean;
  completedAt?: string | null;
  clearCompletedAt?: boolean;
  importance?: ImportanceLevel;
  outcomeVisibility?: OutcomeVisibility;
  deadlineAt?: string | null;
  clearDeadline?: boolean;
  clearDueAt?: boolean;
  createdAt?: string | null;
}): Promise<TaskInstance> {
  const primaryAssigneeId = input.assigneeId ?? (input.assigneeIds && input.assigneeIds[0]) ?? null;
  return invoke<TaskInstance>("task_update_meta", {
    input: {
      workspaceId: input.workspaceId,
      taskId: input.taskId,
      assigneeId: primaryAssigneeId,
      ...(input.assigneeIds !== undefined ? { assigneeIds: input.assigneeIds } : {}),
      ...(input.labels !== undefined ? { labels: input.labels } : {}),
      ...(input.startAt !== undefined ? { startAt: input.startAt } : {}),
      ...(input.clearStartAt !== undefined ? { clearStartAt: input.clearStartAt } : {}),
      ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
      ...(input.clearCompletedAt !== undefined ? { clearCompletedAt: input.clearCompletedAt } : {}),
      importance: input.importance ?? null,
      outcomeVisibility: input.outcomeVisibility ?? null,
      ...(input.deadlineAt !== undefined ? { deadlineAt: input.deadlineAt } : {}),
      ...(input.clearDeadline !== undefined ? { clearDeadline: input.clearDeadline } : {}),
      ...(input.clearDueAt !== undefined ? { clearDueAt: input.clearDueAt } : {}),
      ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    },
  });
}

export function listTasksRange(input: {
  workspaceId: string;
  startUtc?: string | null;
  endUtc?: string | null;
  minImportance?: ImportanceLevel | null;
  assigneeId?: string | null;
  includeCompleted?: boolean;
}): Promise<TaskInstance[]> {
  return invoke<TaskInstance[]>("task_list_range", {
    input: {
      workspaceId: input.workspaceId,
      startUtc: input.startUtc ?? null,
      endUtc: input.endUtc ?? null,
      minImportance: input.minImportance ?? null,
      assigneeId: input.assigneeId ?? null,
      includeCompleted: input.includeCompleted ?? true,
    },
  });
}

export function deleteTaskTemplate(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("task_template_delete", { input: { workspaceId, id } });
}

export function listTasks(
  workspaceId: string,
  filters?: {
    executionStatus?: TaskInstance["executionStatus"] | null;
    verificationStatus?: TaskInstance["verificationStatus"] | null;
    assigneeId?: string | null;
    limit?: number;
    offset?: number;
  },
): Promise<TaskInstance[]> {
  return invoke<TaskInstance[]>("task_list", {
    input: {
      workspaceId,
      executionStatus: filters?.executionStatus ?? null,
      verificationStatus: filters?.verificationStatus ?? null,
      assigneeId: filters?.assigneeId ?? null,
      limit: filters?.limit ?? null,
      offset: filters?.offset ?? null,
    },
  });
}

export function getTask(workspaceId: string, taskId: string): Promise<TaskInstance> {
  return invoke<TaskInstance>("task_get", {
    input: {
      workspaceId,
      taskId,
    },
  });
}

export function generateTasks(
  workspaceId: string,
  templateId: string,
  firstDueAt: string,
  count: number,
): Promise<TaskInstance[]> {
  return invoke<TaskInstance[]>("task_generate", {
    input: { workspaceId, templateId, firstDueAt, count },
  });
}

export type SetTaskExecutionStatusOptions = {
  completedAt?: string | null;
  startAt?: string | null;
  occurredAt?: string | null;
};

export function setTaskExecutionStatus(
  workspaceId: string,
  taskId: string,
  status: TaskInstance["executionStatus"],
  optionsOrCompletedAt?: string | null | SetTaskExecutionStatusOptions,
): Promise<TaskInstance> {
  const options =
    typeof optionsOrCompletedAt === "object" && optionsOrCompletedAt !== null
      ? optionsOrCompletedAt
      : { completedAt: optionsOrCompletedAt ?? undefined };

  return invoke<TaskInstance>("task_set_execution_status", {
    input: {
      workspaceId,
      taskId,
      status,
      ...(options.completedAt !== undefined ? { completedAt: options.completedAt } : {}),
      ...(options.startAt !== undefined ? { startAt: options.startAt } : {}),
      ...(options.occurredAt !== undefined ? { occurredAt: options.occurredAt } : {}),
    },
  });
}

export type ExecutionStageTransitionInput = {
  status: TaskInstance["executionStatus"];
  occurredAt: string;
};

export function transitionTaskExecution(
  workspaceId: string,
  taskId: string,
  targetStatus: TaskInstance["executionStatus"],
  stages: ExecutionStageTransitionInput[],
  cancellationReason?: string | null,
): Promise<TaskInstance> {
  return invoke<TaskInstance>("task_transition_execution", {
    input: {
      workspaceId,
      taskId,
      targetStatus,
      stages,
      cancellationReason: cancellationReason?.trim() || null,
    },
  });
}

export function setTaskVerificationStatus(
  workspaceId: string,
  taskId: string,
  status: TaskInstance["verificationStatus"],
): Promise<TaskInstance> {
  return invoke<TaskInstance>("task_set_verification_status", {
    input: { workspaceId, taskId, status },
  });
}

export function postponeTask(
  workspaceId: string,
  taskId: string,
  newDueAt: string,
  reason: string,
): Promise<TaskInstance> {
  return invoke<TaskInstance>("task_postpone", {
    input: { workspaceId, taskId, newDueAt, reason: reason || null },
  });
}

export function deleteTask(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("task_delete", { input: { workspaceId, id } });
}

export function listTaskEvents(workspaceId: string, taskId: string): Promise<TaskEvent[]> {
  return invoke<TaskEvent[]>("task_events", { input: { workspaceId, taskId } });
}

export function listPostponementEvents(workspaceId: string, taskId: string): Promise<PostponementEvent[]> {
  return invoke<PostponementEvent[]>("postponement_events", { input: { workspaceId, taskId } });
}

export function deleteTaskHistoryEvent(
  workspaceId: string,
  taskId: string,
  eventId: string,
  postponementId?: string | null,
): Promise<void> {
  return invoke<void>("task_history_event_delete", {
    input: {
      workspaceId,
      taskId,
      eventId,
      postponementId: postponementId ?? null,
    },
  });
}

export function clearTaskHistory(workspaceId: string, taskId: string): Promise<void> {
  return invoke<void>("task_history_clear", { input: { workspaceId, taskId } });
}

export function listObservations(workspaceId: string): Promise<Observation[]> {
  return invoke<Observation[]>("observation_list", { input: { workspaceId } });
}

export function createObservation(
  workspaceId: string,
  title: string,
  detail: string,
  category: string,
  taskInstanceId: string | null,
  authorPersonId: string | null,
  options?: {
    subjectPersonId?: string | null;
    entryKind?: ObservationEntryKind;
    importance?: ImportanceLevel;
  },
): Promise<Observation> {
  return invoke<Observation>("observation_create", {
    input: {
      workspaceId,
      title,
      detail,
      category,
      taskInstanceId,
      authorPersonId,
      subjectPersonId: options?.subjectPersonId ?? null,
      entryKind: options?.entryKind ?? "note",
      importance: options?.importance ?? "medium",
    },
  });
}

export function resolveObservation(workspaceId: string, id: string): Promise<Observation> {
  return invoke<Observation>("observation_resolve", { input: { workspaceId, id } });
}

export function listFollowUpActions(workspaceId: string, taskId: string): Promise<FollowUpAction[]> {
  return invoke<FollowUpAction[]>("follow_up_action_list", {
    input: { workspaceId, taskId },
  });
}

export async function getFollowUpsOverview(workspaceId: string): Promise<FollowUpsOverview> {
  const result = await invoke<FollowUpsOverview>("follow_ups_overview", { workspaceId });
  const rawActions = (result?.followUpActions || []) as Array<Record<string, unknown>>;
  const normalizedActions: FollowUpActionItem[] = rawActions.map((raw) => {
    const act = (raw.action as Record<string, unknown>) || {};
    return {
      ...act,
      ...raw,
      id: String(raw.id || act.id || ""),
      workspaceId: String(raw.workspaceId || act.workspaceId || workspaceId),
      taskInstanceId: (raw.taskInstanceId || act.taskInstanceId || null) as string | null,
      resultingTaskInstanceId: (raw.resultingTaskInstanceId || act.resultingTaskInstanceId || null) as string | null,
      title: String(raw.title || act.title || ""),
      description: String(raw.description || act.description || ""),
      ownerType: (raw.ownerType || act.ownerType || "self") as FollowUpAction["ownerType"],
      assigneePersonId: (raw.assigneePersonId !== undefined ? raw.assigneePersonId : act.assigneePersonId) as string | null,
      dueAt: String(raw.dueAt || act.dueAt || ""),
      status: (raw.status || act.status || "open") as FollowUpAction["status"],
      priority: (raw.priority || act.priority || "medium") as FollowUpAction["priority"],
      resolutionNotes: (raw.resolutionNotes !== undefined ? raw.resolutionNotes : act.resolutionNotes) as string | null,
      completedAt: (raw.completedAt !== undefined ? raw.completedAt : act.completedAt) as string | null,
      createdAt: String(raw.createdAt || act.createdAt || ""),
      updatedAt: String(raw.updatedAt || act.updatedAt || ""),
      taskTitle: (raw.taskTitle ?? act.taskTitle ?? null) as string | null,
      taskImportance: (raw.taskImportance ?? act.taskImportance ?? null) as string | null,
      taskExecutionStatus: (raw.taskExecutionStatus ?? act.taskExecutionStatus ?? null) as string | null,
      taskDueAt: (raw.taskDueAt ?? act.taskDueAt ?? null) as string | null,
      resultingTaskTitle: (raw.resultingTaskTitle ?? act.resultingTaskTitle ?? null) as string | null,
      resultingTaskExecutionStatus: (raw.resultingTaskExecutionStatus ?? act.resultingTaskExecutionStatus ?? null) as string | null,
      assigneeName: raw.assigneeName as string | null | undefined,
      assigneeAvatarUrl: raw.assigneeAvatarUrl as string | null | undefined,
      updatesCount: Number(raw.updatesCount ?? 0),
    };
  });
  return {
    ...result,
    followUpActions: normalizedActions,
    flaggedBlockers: result?.flaggedBlockers || [],
    updates: result?.updates || [],
  };
}

export function createFollowUpAction(input: {
  workspaceId: string;
  taskInstanceId?: string | null;
  title: string;
  description: string;
  ownerType: FollowUpAction["ownerType"];
  assigneePersonId?: string | null;
  dueAt: string;
  priority?: FollowUpAction["priority"];
  meetingNoteId?: string | null;
}): Promise<FollowUpAction> {
  return invoke<FollowUpAction>("follow_up_action_create", {
    input: {
      workspaceId: input.workspaceId,
      taskInstanceId: input.taskInstanceId ?? null,
      title: input.title,
      description: input.description,
      ownerType: input.ownerType,
      assigneePersonId: input.assigneePersonId ?? null,
      dueAt: input.dueAt,
      priority: input.priority ?? "medium",
      meetingNoteId: input.meetingNoteId ?? null,
    },
  });
}

export function updateFollowUpAction(input: {
  workspaceId: string;
  id: string;
  title: string;
  description: string;
  ownerType: FollowUpAction["ownerType"];
  assigneePersonId?: string | null;
  dueAt: string;
  priority: FollowUpAction["priority"];
}): Promise<FollowUpAction> {
  return invoke<FollowUpAction>("follow_up_action_update", {
    input: {
      workspaceId: input.workspaceId,
      id: input.id,
      title: input.title,
      description: input.description,
      ownerType: input.ownerType,
      assigneePersonId: input.assigneePersonId ?? null,
      dueAt: input.dueAt,
      priority: input.priority,
    },
  });
}

export function deleteFollowUpAction(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("follow_up_action_delete", {
    input: { workspaceId, id },
  });
}

export type CreateTaskOnResolveInput = {
  title: string;
  description?: string;
  importance?: string;
  dueAt?: string;
  assigneePersonId?: string | null;
};

export function setFollowUpActionStatus(
  workspaceId: string,
  id: string,
  status: FollowUpAction["status"],
  resolutionNotes?: string | null,
  createTask?: CreateTaskOnResolveInput | null,
): Promise<FollowUpAction> {
  return invoke<FollowUpAction>("follow_up_action_set_status", {
    input: {
      workspaceId,
      id,
      status,
      resolutionNotes: resolutionNotes ?? null,
      createTask: createTask ?? null,
    },
  });
}

export function createTaskFromFollowUp(input: {
  workspaceId: string;
  followUpActionId: string;
  title: string;
  description?: string;
  importance?: string;
  dueAt?: string;
  assigneePersonId?: string | null;
}): Promise<FollowUpAction> {
  return invoke<FollowUpAction>("follow_up_action_create_task", {
    input: {
      workspaceId: input.workspaceId,
      followUpActionId: input.followUpActionId,
      title: input.title,
      description: input.description ?? null,
      importance: input.importance ?? "medium",
      dueAt: input.dueAt ?? null,
      assigneePersonId: input.assigneePersonId ?? null,
    },
  });
}

export function addFollowUpUpdate(
  workspaceId: string,
  followUpActionId: string,
  notes: string,
  authorPersonId?: string | null,
): Promise<FollowUpUpdate> {
  return invoke<FollowUpUpdate>("follow_up_add_update", {
    input: {
      workspaceId,
      followUpActionId,
      notes,
      authorPersonId: authorPersonId ?? null,
    },
  });
}

export function deleteFollowUpUpdate(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("follow_up_delete_update", {
    input: { workspaceId, id },
  });
}

export function listFollowUpUpdates(
  workspaceId: string,
  followUpActionId: string,
): Promise<FollowUpUpdate[]> {
  return invoke<FollowUpUpdate[]>("follow_up_list_updates", {
    workspaceId,
    followUpActionId,
  });
}

export function resolveFlaggedBlocker(
  workspaceId: string,
  itemId: string,
  itemKind: "review_flag" | "problem_observation",
  resolutionNotes?: string | null,
): Promise<void> {
  return invoke<void>("flagged_blocker_resolve", {
    input: {
      workspaceId,
      itemId,
      itemKind,
      resolutionNotes: resolutionNotes ?? null,
    },
  });
}

export function listReviews(workspaceId: string, taskId: string): Promise<Review[]> {
  return invoke<Review[]>("review_list", { input: { workspaceId, taskId } });
}

export function listWorkspaceReviews(workspaceId: string): Promise<Review[]> {
  return invoke<Review[]>("review_list_workspace", { input: { workspaceId } });
}

export function createReview(
  workspaceId: string,
  taskInstanceId: string,
  outcome: Review["outcome"],
  notes: string,
  reviewerPersonId: string | null,
  options?: {
    qualityScore?: number | null;
    issueFlag?: boolean;
  },
): Promise<Review> {
  return invoke<Review>("review_create", {
    input: {
      workspaceId,
      taskInstanceId,
      outcome,
      notes,
      reviewerPersonId,
      qualityScore: options?.qualityScore ?? null,
      issueFlag: options?.issueFlag ?? false,
    },
  });
}

export function updateReview(
  workspaceId: string,
  id: string,
  outcome: Review["outcome"],
  notes: string,
  reviewerPersonId: string | null,
  options?: {
    qualityScore?: number | null;
    issueFlag?: boolean;
  },
): Promise<Review> {
  return invoke<Review>("review_update", {
    input: {
      workspaceId,
      id,
      outcome,
      notes,
      reviewerPersonId,
      qualityScore: options?.qualityScore ?? null,
      issueFlag: options?.issueFlag ?? false,
    },
  });
}

export function deleteReview(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("review_delete", {
    input: { workspaceId, id },
  });
}

export function listEvidence(
  workspaceId: string,
  taskInstanceId: string | null = null,
  observationId: string | null = null,
): Promise<Evidence[]> {
  return invoke<Evidence[]>("evidence_list", {
    input: { workspaceId, taskInstanceId, observationId },
  });
}

export function createEvidence(
  workspaceId: string,
  file: File,
  taskInstanceId: string | null,
  observationId: string | null,
): Promise<Evidence> {
  return file.arrayBuffer().then((buffer) =>
    invoke<Evidence>("evidence_create", {
      input: {
        workspaceId,
        taskInstanceId,
        observationId,
        originalName: file.name,
        mimeType: file.type || "application/octet-stream",
        content: Array.from(new Uint8Array(buffer)),
      },
    }),
  );
}

export function createLinkEvidence(
  workspaceId: string,
  url: string,
  title: string | null,
  taskInstanceId: string | null,
  observationId: string | null,
): Promise<Evidence> {
  return invoke<Evidence>("evidence_create_link", {
    input: { workspaceId, url, title, taskInstanceId, observationId },
  });
}

export function createTextEvidence(
  workspaceId: string,
  title: string,
  textContent: string,
  taskInstanceId: string | null,
  observationId: string | null,
): Promise<Evidence> {
  return invoke<Evidence>("evidence_create_text", {
    input: { workspaceId, title, textContent, taskInstanceId, observationId },
  });
}

export function readEvidence(workspaceId: string, id: string): Promise<EvidenceContent> {
  return invoke<EvidenceContent>("evidence_read", { input: { workspaceId, id } });
}

export function verifyWorkspaceEvidence(workspaceId: string): Promise<EvidenceVerificationReport> {
  return invoke<EvidenceVerificationReport>("evidence_verify", { input: { workspaceId } });
}

export function listKpiDefinitions(workspaceId: string): Promise<KpiDefinition[]> {
  return invoke<KpiDefinition[]>("kpi_definition_list", { input: { workspaceId } });
}

export function createKpiDefinition(
  workspaceId: string,
  key: string,
  name: string,
  description: string,
  metricType: KpiDefinition["metricType"],
): Promise<KpiDefinition> {
  return invoke<KpiDefinition>("kpi_definition_create", {
    input: { workspaceId, key, name, description, metricType },
  });
}

export function generateKpiSnapshot(
  workspaceId: string,
  kpiDefinitionId: string,
  periodStart: string,
  periodEnd: string,
): Promise<KpiSnapshot> {
  return invoke<KpiSnapshot>("kpi_snapshot_generate", {
    input: { workspaceId, kpiDefinitionId, periodStart, periodEnd },
  });
}

export function listKpiSnapshots(workspaceId: string): Promise<KpiSnapshot[]> {
  return invoke<KpiSnapshot[]>("kpi_snapshot_list", { input: { workspaceId } });
}

export function generateReportSnapshot(
  workspaceId: string,
  name: string,
  periodStart: string,
  periodEnd: string,
  options?: {
    minImportance?: ImportanceLevel;
    includeNonObservable?: boolean;
    teamId?: string | null;
    locale?: string;
    workingDays?: number[];
    workingStartHour?: string;
    workingEndHour?: string;
    workingHoursEnabled?: boolean;
  },
): Promise<ReportSnapshot> {
  return invoke<ReportSnapshot>("report_snapshot_generate", {
    input: {
      workspaceId,
      name,
      periodStart,
      periodEnd,
      minImportance: options?.minImportance ?? "low",
      includeNonObservable: options?.includeNonObservable ?? true,
      teamId: options?.teamId ?? null,
      locale: options?.locale,
      workingDays: options?.workingDays,
      workingStartHour: options?.workingStartHour,
      workingEndHour: options?.workingEndHour,
      workingHoursEnabled: options?.workingHoursEnabled,
    },
  });
}

export function listReportSnapshots(workspaceId: string): Promise<ReportSnapshot[]> {
  return invoke<ReportSnapshot[]>("report_snapshot_list", { input: { workspaceId } });
}

export function getTeamEffectivenessBreakdown(
  workspaceId: string,
  periodStart: string,
  periodEnd: string,
  personId: string | null = null,
): Promise<PersonEffectivenessSummary[]> {
  return invoke<PersonEffectivenessSummary[]>("team_effectiveness_breakdown", {
    input: { workspaceId, periodStart, periodEnd, personId },
  });
}

export function getPersonalKpiAnalysis(
  workspaceId: string,
  periodStart: string,
  periodEnd: string,
  granularity: "weekly" | "monthly" | "custom",
  personId: string | null = null,
  teamId: string | null = null,
  personIds?: string[],
  workingSchedule?: {
    workingDays?: number[];
    workingStartHour?: string;
    workingEndHour?: string;
    workingHoursEnabled?: boolean;
  },
  thresholds?: Partial<PersonalReportThresholds>,
): Promise<PersonalKpiAnalysis> {
  return invoke<PersonalKpiAnalysis>("personal_kpi_analysis", {
    input: {
      workspaceId,
      periodStart,
      periodEnd,
      granularity,
      personId,
      teamId,
      personIds: personIds && personIds.length > 0 ? personIds : null,
      workingDays: workingSchedule?.workingDays,
      workingStartHour: workingSchedule?.workingStartHour,
      workingEndHour: workingSchedule?.workingEndHour,
      workingHoursEnabled: workingSchedule?.workingHoursEnabled,
      thresholds: thresholds ?? null,
    },
  });
}

export function savedReportSave(input: SaveReportInput): Promise<SavedReportHeader> {
  return invoke<SavedReportHeader>("saved_report_save", { input });
}

export function savedReportList(workspaceId: string): Promise<SavedReportHeader[]> {
  return invoke<SavedReportHeader[]>("saved_report_list", { input: { workspaceId } });
}

export function savedReportGet(id: string): Promise<SavedReportDetail> {
  return invoke<SavedReportDetail>("saved_report_get", { input: { id } });
}

export function savedReportDelete(id: string): Promise<boolean> {
  return invoke<boolean>("saved_report_delete", { input: { id } });
}

export function analyticsSettingsGet(workspaceId: string): Promise<AnalyticsSettings | null> {
  return invoke<AnalyticsSettings | null>("analytics_settings_get", { input: { workspaceId } });
}

export function analyticsSettingsSave(input: AnalyticsSettingsInput): Promise<AnalyticsSettings> {
  return invoke<AnalyticsSettings>("analytics_settings_save", { input });
}

/** Asks where to save a text file and writes it; `null` when the user cancels. */
export function saveTextFile(defaultName: string, content: string): Promise<string | null> {
  return invoke<string | null>("save_text_file", { defaultName, content });
}

/** Renders the 1:1 slides PDF in Rust and asks where to save it. */
export function saveOneOnOnePdf(defaultName: string, payload: unknown): Promise<string | null> {
  return invoke<string | null>("save_one_on_one_pdf", { defaultName, payload });
}

export async function printWebview(): Promise<void> {
  try {
    await invoke<void>("print_webview");
  } catch {
    window.print();
  }
}

export function seedSampleWorkspace(
  name?: string,
  timezone?: string,
  locale?: string,
): Promise<Workspace> {
  return invoke<Workspace>("workspace_seed_sample", {
    input: {
      name: name ?? null,
      timezone: timezone ?? null,
      locale: locale ?? null,
    },
  });
}

export function widgetOpenMain(): Promise<void> {
  return invoke<void>("widget_open_main");
}

export function widgetHideWindow(label: string): Promise<void> {
  return invoke<void>("widget_hide_window", { label });
}

export function widgetShowHud(): Promise<boolean> {
  return invoke<boolean>("widget_show_hud");
}

export function widgetTogglePopover(): Promise<boolean> {
  return invoke<boolean>("widget_toggle_popover");
}

export function widgetToggleMini(): Promise<boolean> {
  return invoke<boolean>("widget_toggle_mini");
}

export function createBackup(
  workspaceId: string | null,
  protectionMode: BackupProtectionMode = "plain",
  passphrase?: string,
): Promise<BackupRecord> {
  return invoke<BackupRecord>("backup_create", {
    input: { workspaceId, protectionMode, passphrase: passphrase || null },
  });
}

export function listBackups(): Promise<BackupRecord[]> {
  return invoke<BackupRecord[]>("backup_list");
}

export function validateBackup(
  backupId: string,
  passphrase?: string,
): Promise<BackupValidationReport> {
  return invoke<BackupValidationReport>("backup_validate", {
    input: { backupId, passphrase: passphrase || null },
  });
}

export function restoreBackup(
  backupId: string,
  passphrase?: string,
): Promise<BackupRestoreReport> {
  return invoke<BackupRestoreReport>("backup_restore", {
    input: { backupId, passphrase: passphrase || null },
  });
}

export function globalSearch(workspaceId: string, query: string): Promise<SearchResult[]> {
  return invoke<SearchResult[]>("global_search", { input: { workspaceId, query } });
}

export function reorderTasks(input: {
  workspaceId: string;
  taskIds: string[];
  dueAt?: string | null;
}): Promise<TaskInstance[]> {
  return invoke<TaskInstance[]>("task_reorder", {
    input: {
      workspaceId: input.workspaceId,
      taskIds: input.taskIds,
      dueAt: input.dueAt ?? null,
    },
  });
}

export async function openExternalUrl(url: string): Promise<void> {
  let trimmed = url.trim();
  if (!trimmed) {
    return;
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  try {
    await invoke("open_external_url", { url: trimmed });
  } catch {
    try {
      window.open(trimmed, "_blank", "noopener,noreferrer");
    } catch {
      // ignore
    }
  }
}

export async function openAppSettings(): Promise<void> {
  await invoke("open_app_settings");
}
