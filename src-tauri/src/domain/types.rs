use sqlx::FromRow;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthStatus {
    pub status: &'static str,
    pub app_version: &'static str,
    pub schema_version: i64,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationStatus {
    pub schema_version: i64,
    pub applied_count: i64,
    pub pre_migration_backups: Vec<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub timezone: String,
    pub color: String,
    pub created_at: String,
    pub connected_jira: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorkspaceInput {
    pub name: String,
    pub timezone: String,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceIdInput {
    pub workspace_id: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceResourceInput {
    pub workspace_id: String,
    pub id: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateWorkspaceInput {
    pub id: String,
    pub name: String,
    pub timezone: String,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub color: String,
    pub created_at: String,
}

#[derive(serde::Serialize, sqlx::FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskLabel {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub color: String,
    pub created_at: String,
    pub assigned_task_count: i64,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskLabelInput {
    pub workspace_id: String,
    pub name: String,
    pub color: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskLabelUpdateInput {
    pub workspace_id: String,
    pub id: String,
    pub name: String,
    pub color: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTeamInput {
    pub workspace_id: String,
    pub name: String,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTeamInput {
    pub workspace_id: String,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub id: String,
    pub workspace_id: String,
    pub team_id: Option<String>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    pub display_name: String,
    pub role: Option<String>,
    pub avatar_url: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub date_of_birth: Option<String>,
    pub created_at: String,
}

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CreatePersonInput {
    pub workspace_id: String,
    #[serde(default)]
    pub team_id: Option<String>,
    #[serde(default)]
    pub first_name: Option<String>,
    #[serde(default)]
    pub last_name: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub date_of_birth: Option<String>,
}

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePersonInput {
    pub workspace_id: String,
    pub id: String,
    #[serde(default)]
    pub team_id: Option<String>,
    #[serde(default)]
    pub first_name: Option<String>,
    #[serde(default)]
    pub last_name: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub date_of_birth: Option<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistTemplate {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub recurrence_type: String,
    pub recurrence_rule: Option<String>,
    pub active: i64,
    pub created_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateChecklistTemplateInput {
    pub workspace_id: String,
    pub name: String,
    pub recurrence_type: String,
    pub recurrence_rule: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateChecklistTemplateInput {
    pub workspace_id: String,
    pub id: String,
    pub name: String,
    pub recurrence_type: String,
    pub recurrence_rule: Option<String>,
    pub active: bool,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistInstance {
    pub id: String,
    pub workspace_id: String,
    pub template_id: String,
    pub period_start: String,
    pub period_end: String,
    pub created_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateChecklistInput {
    pub workspace_id: String,
    pub template_id: String,
    pub period_date_utc: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskTemplate {
    pub id: String,
    pub workspace_id: String,
    pub checklist_template_id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub default_assignee_id: Option<String>,
    pub default_assignee_ids: String,
    pub recurrence_type: String,
    pub recurrence_rule: Option<String>,
    pub importance: String,
    pub outcome_visibility: String,
    pub created_at: String,
}

/// How many tasks a template has generated, for the Templates screen.
#[derive(serde::Serialize, FromRow, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TaskTemplateUsage {
    pub template_id: String,
    pub task_count: i64,
    pub open_count: i64,
    pub last_due_at: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskTemplateInput {
    pub workspace_id: String,
    pub checklist_template_id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub default_assignee_id: Option<String>,
    #[serde(default)]
    pub default_assignee_ids: Option<Vec<String>>,
    pub recurrence_type: String,
    pub recurrence_rule: Option<String>,
    #[serde(default)]
    pub importance: Option<String>,
    #[serde(default)]
    pub outcome_visibility: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTaskTemplateInput {
    pub workspace_id: String,
    pub id: String,
    pub checklist_template_id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub default_assignee_id: Option<String>,
    #[serde(default)]
    pub default_assignee_ids: Option<Vec<String>>,
    pub recurrence_type: String,
    pub recurrence_rule: Option<String>,
    #[serde(default)]
    pub importance: Option<String>,
    #[serde(default)]
    pub outcome_visibility: Option<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskInstance {
    pub id: String,
    pub workspace_id: String,
    pub template_id: String,
    pub checklist_instance_id: Option<String>,
    pub assignee_id: Option<String>,
    pub assignee_ids: String,
    pub labels_json: String,
    pub start_at: Option<String>,
    /// When the task was first ready for QA.
    #[sqlx(default)]
    pub qa_at: Option<String>,
    /// When the task was first ready for release.
    #[sqlx(default)]
    pub ready_at: Option<String>,
    pub original_due_at: String,
    pub due_at: String,
    pub deadline_at: Option<String>,
    pub completed_at: Option<String>,
    pub execution_status: String,
    pub verification_status: String,
    pub importance: String,
    pub outcome_visibility: String,
    pub sort_order: i64,
    pub created_at: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickCreatedTask {
    pub template: TaskTemplate,
    pub task: TaskInstance,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickCreateTaskInput {
    pub workspace_id: String,
    pub name: String,
    pub description: Option<String>,
    pub checklist_template_id: Option<String>,
    pub assignee_id: Option<String>,
    #[serde(default)]
    pub assignee_ids: Option<Vec<String>>,
    #[serde(default)]
    pub labels: Option<Vec<String>>,
    #[serde(default)]
    pub start_at: Option<String>,
    #[serde(default)]
    pub qa_at: Option<String>,
    #[serde(default)]
    pub ready_at: Option<String>,
    pub due_at: String,
    #[serde(default)]
    pub deadline_at: Option<String>,
    #[serde(default)]
    pub execution_status: Option<String>,
    #[serde(default)]
    pub importance: Option<String>,
    #[serde(default)]
    pub outcome_visibility: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub completed_at: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTaskInstanceMetaInput {
    pub workspace_id: String,
    pub task_id: String,
    pub assignee_id: Option<String>,
    #[serde(default)]
    pub assignee_ids: Option<Vec<String>>,
    #[serde(default)]
    pub labels: Option<Vec<String>>,
    #[serde(default)]
    pub start_at: Option<String>,
    #[serde(default)]
    pub clear_start_at: Option<bool>,
    #[serde(default)]
    pub completed_at: Option<String>,
    #[serde(default)]
    pub clear_completed_at: Option<bool>,
    pub importance: Option<String>,
    pub outcome_visibility: Option<String>,
    #[serde(default)]
    pub deadline_at: Option<String>,
    #[serde(default)]
    pub clear_deadline: Option<bool>,
    #[serde(default)]
    pub clear_due_at: Option<bool>,
    #[serde(default)]
    pub created_at: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRangeListInput {
    pub workspace_id: String,
    pub start_utc: Option<String>,
    pub end_utc: Option<String>,
    pub min_importance: Option<String>,
    pub assignee_id: Option<String>,
    pub include_completed: Option<bool>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskListInput {
    pub workspace_id: String,
    pub execution_status: Option<String>,
    pub verification_status: Option<String>,
    pub assignee_id: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateTasksInput {
    pub workspace_id: String,
    pub template_id: String,
    pub first_due_at: String,
    pub count: i64,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub workspace_id: String,
    pub task_id: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteTaskHistoryEventInput {
    pub workspace_id: String,
    pub task_id: String,
    pub event_id: String,
    pub postponement_id: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionStageTransition {
    pub status: String,
    pub occurred_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionTaskExecutionInput {
    pub workspace_id: String,
    pub task_id: String,
    pub target_status: String,
    pub stages: Vec<ExecutionStageTransition>,
    pub cancellation_reason: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetTaskExecutionStatusInput {
    pub workspace_id: String,
    pub task_id: String,
    pub status: String,
    #[serde(default)]
    pub completed_at: Option<String>,
    #[serde(default)]
    pub start_at: Option<String>,
    #[serde(default)]
    pub occurred_at: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetTaskVerificationStatusInput {
    pub workspace_id: String,
    pub task_id: String,
    pub status: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostponeTaskInput {
    pub workspace_id: String,
    pub task_id: String,
    pub new_due_at: String,
    pub reason: Option<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskEvent {
    pub id: String,
    pub workspace_id: String,
    pub task_instance_id: String,
    pub event_type: String,
    pub from_execution_status: Option<String>,
    pub to_execution_status: Option<String>,
    pub from_verification_status: Option<String>,
    pub to_verification_status: Option<String>,
    pub from_due_at: Option<String>,
    pub to_due_at: Option<String>,
    pub metadata_json: String,
    pub occurred_at: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PostponementEvent {
    pub id: String,
    pub workspace_id: String,
    pub task_instance_id: String,
    pub previous_due_at: String,
    pub new_due_at: String,
    pub reason: Option<String>,
    pub occurred_at: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskJiraLink {
    pub id: String,
    pub workspace_id: String,
    pub task_instance_id: String,
    pub jira_issue_id: String,
    pub issue_key: String,
    pub issue_summary: String,
    pub issue_status: Option<String>,
    pub issue_url: Option<String>,
    pub note: Option<String>,
    pub created_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskJiraLinkInput {
    pub workspace_id: String,
    pub task_instance_id: String,
    pub jira_issue_id: String,
    pub note: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteTaskJiraLinkInput {
    pub workspace_id: String,
    pub id: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Observation {
    pub id: String,
    pub workspace_id: String,
    pub task_instance_id: Option<String>,
    pub author_person_id: Option<String>,
    pub subject_person_id: Option<String>,
    pub entry_kind: String,
    pub importance: String,
    pub resolved_at: Option<String>,
    pub title: String,
    pub detail: String,
    pub category: String,
    pub created_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateObservationInput {
    pub workspace_id: String,
    pub task_instance_id: Option<String>,
    pub author_person_id: Option<String>,
    #[serde(default)]
    pub subject_person_id: Option<String>,
    #[serde(default)]
    pub entry_kind: Option<String>,
    #[serde(default)]
    pub importance: Option<String>,
    pub title: String,
    pub detail: String,
    pub category: Option<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub id: String,
    pub workspace_id: String,
    pub task_instance_id: String,
    pub reviewer_person_id: Option<String>,
    pub outcome: String,
    pub quality_score: Option<i64>,
    pub issue_flag: i64,
    pub notes: String,
    pub created_at: String,
}

#[derive(serde::Serialize, sqlx::FromRow, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FollowUpAction {
    pub id: String,
    pub workspace_id: String,
    pub task_instance_id: Option<String>,
    pub title: String,
    pub description: String,
    pub owner_type: String,
    pub assignee_person_id: Option<String>,
    pub due_at: String,
    pub status: String,
    pub priority: String,
    pub resolution_notes: Option<String>,
    pub resulting_task_instance_id: Option<String>,
    pub completed_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// The meeting note (or 1:1) this action item came from.
    pub meeting_note_id: Option<String>,
}

#[derive(serde::Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskOnResolveInput {
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub importance: Option<String>,
    #[serde(default)]
    pub due_at: Option<String>,
    #[serde(default)]
    pub assignee_person_id: Option<String>,
}

#[derive(serde::Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskFromFollowUpInput {
    pub workspace_id: String,
    pub follow_up_action_id: String,
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub importance: Option<String>,
    #[serde(default)]
    pub due_at: Option<String>,
    #[serde(default)]
    pub assignee_person_id: Option<String>,
}

#[derive(serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreateFollowUpActionInput {
    pub workspace_id: String,
    #[serde(default)]
    pub task_instance_id: Option<String>,
    pub title: String,
    pub description: String,
    pub owner_type: String,
    pub assignee_person_id: Option<String>,
    pub due_at: String,
    #[serde(default)]
    pub priority: Option<String>,
    /// Set when the follow-up is an action item of a meeting note or 1:1.
    #[serde(default)]
    pub meeting_note_id: Option<String>,
}

#[derive(serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SetFollowUpActionStatusInput {
    pub workspace_id: String,
    pub id: String,
    pub status: String,
    #[serde(default)]
    pub resolution_notes: Option<String>,
    #[serde(default)]
    pub create_task: Option<CreateTaskOnResolveInput>,
}

#[derive(serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateFollowUpActionInput {
    pub workspace_id: String,
    pub id: String,
    pub title: String,
    pub description: String,
    pub owner_type: String,
    pub assignee_person_id: Option<String>,
    pub due_at: String,
    pub priority: String,
}

#[derive(serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DeleteFollowUpActionInput {
    pub workspace_id: String,
    pub id: String,
}

#[derive(serde::Serialize, sqlx::FromRow, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FollowUpUpdate {
    pub id: String,
    pub workspace_id: String,
    pub follow_up_action_id: String,
    pub author_person_id: Option<String>,
    pub notes: String,
    pub created_at: String,
}

#[derive(serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AddFollowUpUpdateInput {
    pub workspace_id: String,
    pub follow_up_action_id: String,
    pub author_person_id: Option<String>,
    pub notes: String,
}

#[derive(serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DeleteFollowUpUpdateInput {
    pub workspace_id: String,
    pub id: String,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FollowUpActionItem {
    #[serde(flatten)]
    pub action: FollowUpAction,
    pub task_title: Option<String>,
    pub task_importance: Option<String>,
    pub task_execution_status: Option<String>,
    pub task_due_at: Option<String>,
    pub resulting_task_title: Option<String>,
    pub resulting_task_execution_status: Option<String>,
    pub assignee_name: Option<String>,
    pub assignee_avatar_url: Option<String>,
    pub updates_count: i64,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FlaggedBlockerItem {
    pub id: String,
    pub item_kind: String,
    pub task_instance_id: String,
    pub task_title: String,
    pub task_importance: String,
    pub task_execution_status: String,
    pub task_due_at: String,
    pub reporter_name: Option<String>,
    pub reporter_avatar_url: Option<String>,
    pub notes: String,
    pub quality_score: Option<i64>,
    pub importance: Option<String>,
    pub created_at: String,
    pub resolved_at: Option<String>,
    pub resolution_notes: Option<String>,
    pub linked_follow_up_count: i64,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FollowUpsOverview {
    pub follow_up_actions: Vec<FollowUpActionItem>,
    pub flagged_blockers: Vec<FlaggedBlockerItem>,
    pub updates: Vec<FollowUpUpdate>,
}

#[derive(serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ResolveBlockerInput {
    pub workspace_id: String,
    pub item_id: String,
    pub item_kind: String,
    pub resolution_notes: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateReviewInput {
    pub workspace_id: String,
    pub task_instance_id: String,
    pub reviewer_person_id: Option<String>,
    pub outcome: String,
    #[serde(default)]
    pub quality_score: Option<i64>,
    #[serde(default)]
    pub issue_flag: Option<bool>,
    pub notes: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReviewInput {
    pub workspace_id: String,
    pub id: String,
    pub reviewer_person_id: Option<String>,
    pub outcome: String,
    #[serde(default)]
    pub quality_score: Option<i64>,
    #[serde(default)]
    pub issue_flag: Option<bool>,
    pub notes: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteReviewInput {
    pub workspace_id: String,
    pub id: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub id: String,
    pub workspace_id: String,
    pub task_instance_id: Option<String>,
    pub observation_id: Option<String>,
    pub evidence_kind: String,
    pub title: Option<String>,
    pub url: Option<String>,
    pub text_content: Option<String>,
    pub sha256: Option<String>,
    pub relative_path: Option<String>,
    pub original_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub created_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateEvidenceInput {
    pub workspace_id: String,
    pub task_instance_id: Option<String>,
    pub observation_id: Option<String>,
    pub original_name: String,
    pub mime_type: String,
    pub content: Vec<u8>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateLinkEvidenceInput {
    pub workspace_id: String,
    pub task_instance_id: Option<String>,
    pub observation_id: Option<String>,
    pub title: Option<String>,
    pub url: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTextEvidenceInput {
    pub workspace_id: String,
    pub task_instance_id: Option<String>,
    pub observation_id: Option<String>,
    pub title: String,
    pub text_content: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceListInput {
    pub workspace_id: String,
    pub task_instance_id: Option<String>,
    pub observation_id: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceContent {
    pub id: String,
    pub evidence_kind: String,
    pub title: Option<String>,
    pub url: Option<String>,
    pub original_name: String,
    pub mime_type: String,
    pub sha256: Option<String>,
    pub verified: bool,
    pub content_base64: String,
    pub text_preview: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceVerificationReport {
    pub checked_count: i64,
    pub valid_count: i64,
    pub missing_count: i64,
    pub corrupted_count: i64,
    pub issues: Vec<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraConnection {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub base_url: String,
    #[serde(skip_serializing)]
    pub credential_ref: String,
    pub auth_type: String,
    pub api_version: String,
    pub enabled: i64,
    pub created_at: String,
    pub updated_at: String,
    pub selected_project_key: Option<String>,
    pub default_issue_type: Option<String>,
    pub default_labels: Option<String>,
    pub default_target_status: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateJiraConnectionInput {
    pub workspace_id: String,
    pub name: String,
    pub base_url: String,
    pub personal_access_token: String,
    #[serde(default)]
    pub selected_project_key: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetJiraConnectionProjectInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub project_key: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateJiraConnectionSettingsInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub selected_project_key: Option<String>,
    pub default_issue_type: Option<String>,
    pub default_labels: Option<String>,
    pub default_target_status: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateJiraConnectionPatInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub token: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateJiraIssueFromTaskInput {
    pub workspace_id: String,
    pub task_instance_id: String,
    pub connection_id: Option<String>,
    pub project_key: Option<String>,
    pub issue_type: Option<String>,
    pub summary: Option<String>,
    pub description: Option<String>,
    pub labels: Option<Vec<String>>,
    pub priority: Option<String>,
    pub target_status: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateJiraIssueFromTaskResult {
    pub link: TaskJiraLink,
    pub issue: JiraIssueRecord,
    pub jira_issue_key: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraConnectionInput {
    pub workspace_id: String,
    pub connection_id: String,
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraBoard {
    pub id: String,
    pub name: String,
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraBoardStatus {
    pub id: String,
    pub name: String,
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraBoardColumn {
    pub name: String,
    pub statuses: Vec<JiraBoardStatus>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraStatusMapping {
    pub id: String,
    pub connection_id: String,
    pub jira_status_id: String,
    pub jira_status_name: String,
    pub execution_status: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraStatusMappingSettings {
    pub connection_id: String,
    pub board_id: Option<String>,
    pub board_name: Option<String>,
    pub mappings: Vec<JiraStatusMapping>,
}

#[derive(serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraBoardInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub board_id: String,
}

#[derive(serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraStatusMappingInput {
    pub jira_status_id: String,
    pub jira_status_name: String,
    pub execution_status: String,
}

#[derive(serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SaveJiraStatusMappingSettingsInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub board_id: Option<String>,
    pub board_name: Option<String>,
    pub mappings: Vec<JiraStatusMappingInput>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraProjectRecord {
    pub id: String,
    pub connection_id: String,
    pub jira_project_id: String,
    pub project_key: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraUserRecord {
    pub id: String,
    pub connection_id: String,
    pub jira_account_id: Option<String>,
    pub jira_username: Option<String>,
    pub display_name: String,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    pub person_id: Option<String>,
    pub active: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraIssueRecord {
    pub id: String,
    pub connection_id: String,
    pub jira_issue_id: String,
    pub issue_key: String,
    pub project_key: Option<String>,
    pub summary: String,
    pub description: Option<String>,
    pub priority: Option<String>,
    pub status: Option<String>,
    pub issue_type: Option<String>,
    pub assignee_jira_user_id: Option<String>,
    pub parent_issue_key: Option<String>,
    #[sqlx(default)]
    pub labels_json: String,
    pub jira_updated_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraGetIssueForTaskInput {
    pub workspace_id: String,
    pub issue_key: String,
    pub connection_id: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraIssueForTask {
    pub jira_issue_id: String,
    pub issue_key: String,
    pub summary: String,
    pub description: Option<String>,
    pub status: Option<String>,
    pub issue_type: Option<String>,
    pub priority: Option<String>,
    pub assignee_name: Option<String>,
    pub assignee_email: Option<String>,
    pub assignee_username: Option<String>,
    pub matched_person_id: Option<String>,
    pub matched_person_name: Option<String>,
    pub importance: String,
    pub connection_id: String,
    pub created_at: Option<String>,
    /// The issue's status through the connection's status mapping.
    pub execution_status: String,
    /// Stage times from the Jira history; empty when it could not be read.
    pub start_at: Option<String>,
    pub qa_at: Option<String>,
    pub ready_at: Option<String>,
    pub completed_at: Option<String>,
    #[serde(default)]
    pub labels: Vec<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraIssueLinkRecord {
    pub id: String,
    pub connection_id: String,
    pub jira_issue_id: String,
    pub link_type: String,
    pub linked_issue_key: String,
    pub created_at: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JiraSyncRunRecord {
    pub id: String,
    pub connection_id: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub status: String,
    pub cursor: Option<String>,
    pub imported_count: i64,
    pub updated_count: i64,
    pub error_summary: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraSearchInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub jql: String,
    pub start_at: Option<i64>,
    pub max_results: Option<i64>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraIssueInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub issue_key: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraIssueListInput {
    pub workspace_id: String,
    pub connection_id: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraSyncInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub jql: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraUserMapInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub jira_user_id: String,
    pub person_id: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraUserDownloadAvatarInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub jira_user_id: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraProjectInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub project_key: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraConnectionTest {
    pub connection_id: String,
    pub display_name: Option<String>,
    pub status: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraIssuePreview {
    pub jira_issue_id: String,
    pub issue_key: String,
    pub project_key: Option<String>,
    pub summary: String,
    pub status: Option<String>,
    pub issue_type: Option<String>,
    pub assignee_display_name: Option<String>,
    pub parent_issue_key: Option<String>,
    #[serde(default)]
    pub labels: Vec<String>,
    pub jira_updated_at: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncLinkedJiraTasksInput {
    pub workspace_id: String,
    pub task_instance_id: Option<String>,
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SyncLinkedJiraTasksResult {
    pub updated_tasks_count: u32,
    pub updated_issues_count: u32,
    #[serde(default)]
    pub deleted_issue_keys: Vec<String>,
    /// Issues whose status history could not be loaded or applied.
    pub history_failed_keys: Vec<String>,
    pub tasks: Vec<TaskInstance>,
    pub issues: Vec<JiraIssueRecord>,
    pub links: Vec<TaskJiraLink>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KpiDefinition {
    pub id: String,
    pub workspace_id: String,
    pub key: String,
    pub name: String,
    pub description: String,
    pub metric_type: String,
    pub active: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateKpiDefinitionInput {
    pub workspace_id: String,
    pub key: String,
    pub name: String,
    pub description: String,
    pub metric_type: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KpiSnapshot {
    pub id: String,
    pub workspace_id: String,
    pub kpi_definition_id: String,
    pub period_start: String,
    pub period_end: String,
    pub value_json: String,
    pub calculation_json: String,
    pub input_watermark: String,
    pub created_at: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ReportSnapshot {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub period_start: String,
    pub period_end: String,
    pub snapshot_json: String,
    pub input_watermark: String,
    pub finalized_at: String,
    pub report_kind: String,
    /// Layout of `snapshot_json`: 1 = original weekly brief, 2 = sectioned report.
    pub schema_version: i64,
    pub locale: String,
    pub team_id: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KpiPeriodInput {
    pub workspace_id: String,
    pub kpi_definition_id: String,
    pub period_start: String,
    pub period_end: String,
}

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReportGenerateInput {
    pub workspace_id: String,
    pub name: String,
    pub period_start: String,
    pub period_end: String,
    #[serde(default)]
    pub min_importance: Option<String>,
    #[serde(default)]
    pub include_non_observable: Option<bool>,
    /// Limit the report to one team; `None` covers the whole workspace.
    #[serde(default)]
    pub team_id: Option<String>,
    /// UI language the report is generated in (`en` or `fa`).
    #[serde(default)]
    pub locale: Option<String>,
    #[serde(default)]
    pub working_days: Option<Vec<u32>>,
    #[serde(default)]
    pub working_start_hour: Option<String>,
    #[serde(default)]
    pub working_end_hour: Option<String>,
    #[serde(default)]
    pub working_hours_enabled: Option<bool>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamEffectivenessInput {
    pub workspace_id: String,
    pub period_start: String,
    pub period_end: String,
    pub person_id: Option<String>,
}

#[derive(serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersonalKpiAnalysisInput {
    pub workspace_id: String,
    pub period_start: String,
    pub period_end: String,
    pub granularity: String,
    pub person_id: Option<String>,
    #[serde(default)]
    pub person_ids: Option<Vec<String>>,
    pub team_id: Option<String>,
    #[serde(default)]
    pub working_days: Option<Vec<u32>>,
    #[serde(default)]
    pub working_start_hour: Option<String>,
    #[serde(default)]
    pub working_end_hour: Option<String>,
    #[serde(default)]
    pub working_hours_enabled: Option<bool>,
    #[serde(default)]
    pub thresholds: Option<PersonalReportThresholds>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportanceCountBreakdown {
    pub critical: i64,
    pub high: i64,
    pub medium: i64,
    pub low: i64,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonEffectivenessSummary {
    pub person_id: String,
    pub display_name: String,
    pub assigned_count: i64,
    pub completed_count: i64,
    pub on_time_count: i64,
    pub on_time_rate: f64,
    pub postponed_count: i64,
    pub postponed_occurrence_total: i64,
    pub observable_completed_count: i64,
    pub non_observable_completed_count: i64,
    pub approved_count: i64,
    pub rejected_or_followup_count: i64,
    pub rated_review_count: i64,
    pub average_quality_score: Option<f64>,
    pub problem_count: i64,
    pub unresolved_problem_count: i64,
    pub recognition_count: i64,
    pub completed_by_importance: ImportanceCountBreakdown,
    pub problems_by_importance: ImportanceCountBreakdown,
    pub weighted_delivery_points: i64,
    pub source_task_ids: Vec<String>,
    pub source_observation_ids: Vec<String>,
    pub explanation: String,
}

/// Tunable limits for the personal report's blockers and improvement rules.
/// Missing fields fall back to the defaults, so callers may send a partial set.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PersonalReportThresholds {
    /// Working days in progress without a status change before work counts as stalled.
    pub stalled_working_days: f64,
    /// How long each stage should take, in working days. A stage's score is the
    /// share of completed tasks within its limit; waiting is never scored for a
    /// person. Testing and release past their limit are also blockers.
    pub waiting_working_days: f64,
    pub development_working_days: f64,
    pub testing_working_days: f64,
    pub waiting_deploy_working_days: f64,
    /// Postponements of one task that make it a blocker.
    pub repeat_postponement_count: i64,
    /// Tasks in progress at once before work-in-progress counts as too high.
    pub wip_limit: i64,
    pub on_time_target: f64,
    pub first_pass_target: f64,
    pub postponement_rate_limit: f64,
    pub evidence_coverage_target: f64,
    pub time_tracking_target: f64,
    /// Smallest sample a rate-based rule needs before it reports anything.
    pub min_sample: i64,
}

impl Default for PersonalReportThresholds {
    fn default() -> Self {
        Self {
            stalled_working_days: 3.0,
            waiting_working_days: 5.0,
            development_working_days: 3.0,
            testing_working_days: 2.0,
            waiting_deploy_working_days: 1.0,
            repeat_postponement_count: 2,
            wip_limit: 3,
            on_time_target: 0.8,
            first_pass_target: 0.7,
            postponement_rate_limit: 0.3,
            evidence_coverage_target: 0.5,
            time_tracking_target: 0.7,
            min_sample: 3,
        }
    }
}

/// One measured input of a scorecard dimension: a 0–1 ratio and its sample.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonalScoreInput {
    pub key: String,
    pub value: f64,
    pub sample_size: i64,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonalScoreDimension {
    /// delivery | predictability | quality | flow | collaboration
    pub key: String,
    /// 0–100, the mean of the measured inputs; `None` when nothing was measured.
    pub score: Option<f64>,
    pub sample_size: i64,
    /// none | low | medium | high, from the sample size.
    pub confidence: String,
    pub inputs: Vec<PersonalScoreInput>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonalScorecard {
    /// Mean of the measured dimensions; `None` with fewer than three.
    pub overall: Option<f64>,
    pub overall_confidence: String,
    pub dimensions: Vec<PersonalScoreDimension>,
}

/// Something holding a person's work back at the report's as-of instant.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonalBlocker {
    /// stalled_in_progress | waiting_qa | waiting_deploy | overdue |
    /// repeat_postponement | open_problem | open_review_flag | overdue_follow_up
    pub kind: String,
    /// high | medium | low
    pub severity: String,
    /// The task, observation, review, or follow-up the blocker comes from.
    pub source_id: String,
    pub task_id: Option<String>,
    pub title: String,
    pub detail: Option<String>,
    /// When the blocking condition began.
    pub since: String,
    /// Working minutes from `since` to the as-of instant.
    pub age_minutes: i64,
    /// Postponement reasons, oldest first (repeat postponements only).
    #[serde(default)]
    pub reasons: Vec<String>,
}

/// A rule result: a pattern worth improving, or a strength worth keeping.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonalImprovement {
    pub code: String,
    /// improvement | strength
    pub kind: String,
    /// high | medium | low
    pub severity: String,
    /// How to read `value` and `threshold`: ratio (0–1) | count | minutes.
    pub unit: String,
    pub value: f64,
    pub threshold: f64,
    pub sample_size: i64,
    #[serde(default)]
    pub task_ids: Vec<String>,
}

/// One stretch of time a task was in `development`, `testing`, or `release`.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskStageSpan {
    pub stage: String,
    pub start_at: String,
    pub end_at: String,
}

/// Time completed tasks spent in one stage: `waiting`, `development`,
/// `testing`, or `release`. Only tasks that measured the stage count.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StageTimeSummary {
    pub stage: String,
    pub median_minutes: Option<f64>,
    pub sample_size: i64,
    /// The stage's time limit, and how many of the tasks kept to it.
    pub limit_minutes: i64,
    pub within_limit_count: i64,
}

/// How work moved through the person's hands. Durations are working minutes
/// except lead time, which is calendar minutes from creation to completion.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PersonalFlowMetrics {
    pub created_count: i64,
    pub carried_over_count: i64,
    pub overdue_open_count: i64,
    pub wip_count: i64,
    pub stalled_count: i64,
    pub waiting_deploy_count: i64,
    pub reopened_count: i64,
    pub cycle_time_median_minutes: Option<f64>,
    pub cycle_time_p85_minutes: Option<f64>,
    pub lead_time_median_minutes: Option<f64>,
    pub deploy_wait_median_minutes: Option<f64>,
    /// Median development time of completed tasks.
    #[serde(default)]
    pub dev_time_median_minutes: Option<f64>,
    /// Completed tasks whose deploy wait passed the waiting-for-deploy limit.
    #[serde(default)]
    pub deploy_wait_over_limit_count: i64,
    /// Median time in each stage. Empty in older saved reports.
    #[serde(default)]
    pub stages: Vec<StageTimeSummary>,
    /// Working minutes in the period with at least one task in development,
    /// overlaps counted once and clipped to the period.
    /// Elapsed time with work open, not hours worked.
    #[serde(default)]
    pub busy_minutes: Option<i64>,
    /// The person's working minutes in the period (holidays, time off and
    /// non-working days excluded), up to the measurement time.
    #[serde(default)]
    pub available_minutes: Option<i64>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersonalKpiLabelSummary {
    pub label: String,
    pub task_count: i64,
    pub completed_count: i64,
    pub total_time_minutes: i64,
    pub dev_time_minutes: i64,
    /// Completed tasks that measured the stage, for its mean.
    #[serde(default)]
    pub dev_task_count: i64,
    #[serde(default)]
    pub qa_time_minutes: i64,
    #[serde(default)]
    pub qa_task_count: i64,
    pub deploy_time_minutes: i64,
    #[serde(default)]
    pub deploy_task_count: i64,
    pub on_time_count: i64,
    pub weighted_delivery_points: i64,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersonalKpiTaskReview {
    pub id: String,
    pub outcome: String,
    pub notes: String,
    pub quality_score: Option<i64>,
    pub issue_flag: bool,
    pub reviewer_name: Option<String>,
    pub created_at: String,
    #[serde(default)]
    pub resolved_at: Option<String>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersonalKpiTaskEvidence {
    pub id: String,
    pub evidence_kind: String,
    pub title: Option<String>,
    pub original_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub relative_path: Option<String>,
    pub url: Option<String>,
    pub text_content: Option<String>,
    pub created_at: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersonalKpiTaskDetail {
    pub task_id: String,
    pub template_name: String,
    pub description: Option<String>,
    pub importance: String,
    pub execution_status: String,
    pub verification_status: String,
    pub labels: Vec<String>,
    pub assignee_names: Vec<String>,
    pub start_at: Option<String>,
    #[serde(default)]
    pub ready_for_qa_at: Option<String>,
    pub ready_for_deploy_at: Option<String>,
    pub completed_at: Option<String>,
    pub due_at: String,
    pub deadline_at: Option<String>,
    /// Deadline, else the first planned date.
    #[serde(default)]
    pub commitment_at: Option<String>,
    /// The commitment on-time is measured against, when a day off moved it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effective_commitment_at: Option<String>,
    /// The due date overdue is measured against, when a day off moved it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effective_due_at: Option<String>,
    /// `None` unless completed with a commitment.
    pub is_on_time: Option<bool>,
    /// Calendar minutes completion came after the commitment; negative is early.
    #[serde(default)]
    pub slip_minutes: Option<i64>,
    #[serde(default)]
    pub is_overdue: bool,
    #[serde(default)]
    pub completed_in_period: bool,
    #[serde(default)]
    pub carried_over: bool,
    /// When the status the task had at the as-of instant began.
    #[serde(default)]
    pub status_since: Option<String>,
    #[serde(default)]
    pub reopen_count: i64,
    #[serde(default)]
    pub postponement_count: i64,
    #[serde(default)]
    pub postponement_reasons: Vec<String>,
    /// Empty in older saved reports.
    #[serde(default)]
    pub stage_spans: Vec<TaskStageSpan>,
    /// Working minutes in each stage. Empty when a stage was not measured. The
    /// last three add up to the total.
    #[serde(default)]
    pub waiting_time_minutes: Option<i64>,
    pub dev_time_minutes: Option<i64>,
    #[serde(default)]
    pub qa_time_minutes: Option<i64>,
    pub deploy_time_minutes: Option<i64>,
    pub total_time_minutes: Option<i64>,
    pub reviews: Vec<PersonalKpiTaskReview>,
    pub evidence: Vec<PersonalKpiTaskEvidence>,
    pub is_jira_linked: bool,
    pub jira_issue_keys: Vec<String>,
    #[serde(default)]
    pub is_off_day: bool,
    #[serde(default)]
    pub is_off_hours: bool,
    #[serde(default)]
    pub work_schedule_status: Option<String>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersonalKpiPersonSummary {
    pub person_id: String,
    pub display_name: String,
    /// Tasks assigned to the person and active at some point in the period.
    pub assigned_count: i64,
    pub started_count: i64,
    pub completed_count: i64,
    /// Pending at the as-of instant.
    pub open_count: i64,
    /// In progress, ready for QA, or ready for release at the as-of instant.
    pub in_progress_count: i64,
    pub cancelled_count: i64,
    /// completed / (completed + carried over).
    pub completion_rate: f64,
    pub on_time_count: i64,
    /// on time / completed tasks that had a commitment.
    pub on_time_rate: f64,
    #[serde(default)]
    pub on_time_sample: i64,
    pub postponed_count: i64,
    pub postponed_occurrence_total: i64,
    #[serde(default)]
    pub off_day_task_count: i64,
    #[serde(default)]
    pub off_hours_task_count: i64,
    pub observable_completed_count: i64,
    pub non_observable_completed_count: i64,
    pub approved_count: i64,
    pub rejected_or_followup_count: i64,
    pub review_count: i64,
    pub rated_review_count: i64,
    pub issue_flag_count: i64,
    pub average_quality_score: Option<f64>,
    pub note_count: i64,
    pub problem_count: i64,
    pub unresolved_problem_count: i64,
    pub recognition_count: i64,
    pub evidence_count: i64,
    pub file_evidence_count: i64,
    pub link_evidence_count: i64,
    pub text_evidence_count: i64,
    pub total_time_minutes: i64,
    pub average_time_minutes: Option<f64>,
    pub dev_time_minutes: i64,
    pub deploy_time_minutes: i64,
    pub average_dev_time_minutes: Option<f64>,
    pub average_deploy_time_minutes: Option<f64>,
    pub unlinked_jira_task_count: i64,
    pub linked_jira_task_count: i64,
    pub tasks_with_duration_count: i64,
    pub missing_duration_count: i64,
    pub completed_by_importance: ImportanceCountBreakdown,
    pub weighted_delivery_points: i64,
    #[serde(default)]
    pub scorecard: PersonalScorecard,
    #[serde(default)]
    pub flow: PersonalFlowMetrics,
    #[serde(default)]
    pub blockers: Vec<PersonalBlocker>,
    #[serde(default)]
    pub improvements: Vec<PersonalImprovement>,
    pub labels_breakdown: Vec<PersonalKpiLabelSummary>,
    pub tasks: Vec<PersonalKpiTaskDetail>,
    pub source_task_ids: Vec<String>,
    pub source_observation_ids: Vec<String>,
    pub source_evidence_ids: Vec<String>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersonalKpiTrendBucket {
    pub period_start: String,
    pub period_end: String,
    pub label: String,
    /// Tasks active at some point in the bucket.
    pub assigned_count: i64,
    pub completed_count: i64,
    pub weighted_delivery_points: i64,
    /// completed / (completed + carried over at the bucket's end).
    pub completion_rate: f64,
    #[serde(default)]
    pub on_time_count: i64,
    #[serde(default)]
    pub carried_over_count: i64,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersonalKpiCoverage {
    pub task_count: i64,
    pub task_count_with_duration: i64,
    pub task_count_missing_duration: i64,
    pub observation_count: i64,
    pub review_count: i64,
    pub evidence_count: i64,
    pub people_count: i64,
    pub multi_assignee_task_count: i64,
    pub task_count_unlinked_jira: i64,
    pub task_count_linked_jira: i64,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersonalKpiAnalysis {
    pub period_start: String,
    pub period_end: String,
    /// Blockers and open counts are measured here: the period end, or now if earlier.
    #[serde(default)]
    pub as_of: String,
    pub granularity: String,
    pub person_id: Option<String>,
    pub person_ids: Option<Vec<String>>,
    pub team_id: Option<String>,
    pub people: Vec<PersonalKpiPersonSummary>,
    pub trend: Vec<PersonalKpiTrendBucket>,
    pub coverage: PersonalKpiCoverage,
    pub methodology: Vec<String>,
    #[serde(default)]
    pub thresholds: PersonalReportThresholds,
    pub global_labels_breakdown: Vec<PersonalKpiLabelSummary>,
    pub total_unlinked_jira_count: i64,
    pub total_linked_jira_count: i64,
    pub total_dev_time_minutes: i64,
    pub total_deploy_time_minutes: i64,
    pub total_tasks: Vec<PersonalKpiTaskDetail>,
}

/// A saved personal report as listed: `report_snapshots` row with
/// `report_kind = 'personal'`, without the report body.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SavedReportHeader {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub period_start: String,
    pub period_end: String,
    pub granularity: String,
    pub target_names: Vec<String>,
    /// Size of the stored report JSON.
    pub size_bytes: i64,
    pub created_at: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SaveReportInput {
    pub workspace_id: String,
    pub name: String,
    pub period_start: String,
    pub period_end: String,
    pub granularity: String,
    pub target_names: Vec<String>,
    #[serde(default)]
    pub locale: Option<String>,
    pub report_data: PersonalKpiAnalysis,
}

/// Per-workspace analytics settings (`analytics_settings`).
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnalyticsSettings {
    pub workspace_id: String,
    pub working_hours_enabled: bool,
    /// "HH:mm".
    pub working_start_hour: String,
    /// "HH:mm", after the start.
    pub working_end_hour: String,
    /// Weekdays, Sunday = 0.
    pub working_days: Vec<u32>,
    /// `None` means the default thresholds.
    pub personal_thresholds: Option<PersonalReportThresholds>,
    pub updated_at: String,
}

#[derive(serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AnalyticsSettingsInput {
    pub workspace_id: String,
    pub working_hours_enabled: bool,
    pub working_start_hour: String,
    pub working_end_hour: String,
    pub working_days: Vec<u32>,
    #[serde(default)]
    pub personal_thresholds: Option<PersonalReportThresholds>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SavedReportDetail {
    pub header: SavedReportHeader,
    pub report_data: PersonalKpiAnalysis,
}

#[derive(serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SavedReportGetInput {
    pub id: String,
}

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SeedSampleWorkspaceInput {
    pub name: Option<String>,
    pub timezone: Option<String>,
    #[serde(default)]
    pub locale: Option<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BackupRecord {
    pub id: String,
    pub workspace_id: Option<String>,
    pub backup_path: String,
    pub database_sha256: String,
    pub attachment_count: i64,
    pub protection_mode: String,
    pub encrypted: i64,
    pub manifest_sha256: Option<String>,
    pub created_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupCreateInput {
    pub workspace_id: Option<String>,
    pub protection_mode: Option<String>,
    pub passphrase: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupValidateInput {
    pub backup_id: String,
    pub passphrase: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRestoreInput {
    pub backup_id: String,
    pub passphrase: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupValidationReport {
    pub record: BackupRecord,
    pub valid: bool,
    pub verified_attachments: i64,
    pub integrity_check: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRestoreReport {
    pub restored_backup_id: String,
    pub pre_restore_backup_id: String,
    pub restored_attachments: i64,
    pub schema_version: i64,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchInput {
    pub workspace_id: String,
    pub query: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub kind: String,
    pub id: String,
    pub title: String,
    pub detail: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReorderTasksInput {
    pub workspace_id: String,
    pub task_ids: Vec<String>,
    pub due_at: Option<String>,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CalendarConnection {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub provider: String,
    pub calendar_url: String,
    pub color: String,
    pub is_active: i64,
    pub last_synced_at: Option<String>,
    pub created_at: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCalendarConnectionInput {
    pub workspace_id: String,
    pub name: String,
    pub provider: String,
    pub calendar_url: String,
    pub token: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub color: Option<String>,
    pub is_active: Option<bool>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCalendarConnectionInput {
    pub workspace_id: String,
    /// Set when editing, so a blank password keeps using the stored secret.
    pub connection_id: Option<String>,
    pub provider: String,
    pub calendar_url: String,
    pub token: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarTestResult {
    pub event_count: usize,
    pub endpoint: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCalendarConnectionInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub name: String,
    pub provider: String,
    pub calendar_url: String,
    pub token: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub color: Option<String>,
    pub is_active: Option<bool>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarConnectionInput {
    pub workspace_id: String,
    pub connection_id: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToggleCalendarConnectionInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub is_active: Option<bool>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCalendarIcsInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub ics_content: String,
}

#[derive(serde::Serialize, FromRow, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub workspace_id: String,
    pub connection_id: String,
    pub external_uid: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub meeting_url: Option<String>,
    pub starts_at: String,
    pub ends_at: String,
    pub all_day: i64,
    pub organizer: Option<String>,
    pub control_status: String,
    pub linked_task_id: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub is_recurring: i64,
    pub attendees: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEventListInput {
    pub workspace_id: String,
    pub start_utc: Option<String>,
    pub end_utc: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlCalendarEventInput {
    pub workspace_id: String,
    pub event_id: String,
    pub control_status: String,
    pub notes: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskFromCalendarEventInput {
    pub workspace_id: String,
    pub event_id: String,
    pub assignee_id: Option<String>,
    pub importance: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSyncResult {
    pub connection: CalendarConnection,
    pub imported_count: i64,
    pub updated_count: i64,
}
