import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  createBackup,
  createEvidence,
  createLinkEvidence,
  createObservation,
  createPerson,
  createTextEvidence,
  createWorkspace,
  generateChecklistInstance,
  generateReportSnapshot,
  getTaskAssigneeIds,
  getTeamEffectivenessBreakdown,
  healthCheck,
  listWorkspaces,
  quickCreateTask,
  openExternalUrl,
  reorderTasks,
  restoreBackup,
  seedSampleWorkspace,
  updateTaskMeta,
  verifyWorkspaceEvidence,
  type TaskInstance,
} from "./tauri";
import {
  createJiraConnection,
  createTaskJiraLink,
  mapJiraUser,
  downloadJiraUserAvatar,
  setJiraConnectionProject,
  syncLinkedJiraTasks,
} from "./tauri/jira";
import { formatSyncError, saveSyncP2pConfig } from "./tauri/sync";
import { analyzeTaskDeadline, deadlineSensitivityRank, isUrgentDeadline } from "./deadline";
import { compareTasksByPriority, computeReorderedIds, mergeReorderedSubset } from "./taskOrder";
import { getTaskPlanState, isInDailyCheck, taskPlannedDateKey } from "./taskDate";
import {
  addDaysToDateKey,
  formatCommandError,
  formatDayHeading,
  nextMondayDateKey,
  startOfWeekDateKey,
} from "./format";
import { directionForLocale, getTranslator } from "./i18n";
import {
  formatDateKeyShort,
  gregorianToJalali,
  isJalaliLeapYear,
  jalaliMonthLength,
  jalaliToDateKey,
  jalaliToGregorian,
} from "./jalali";
import {
  validateCustomRecurrenceRule,
  validateJiraBaseUrl,
  validatePeriodRange,
} from "./validation";
import { isJiraUserInactive } from "./jiraUser";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

describe("Tauri command client", () => {
  it("uses the health command without exposing persistence details", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ status: "ok", appVersion: "0.1.0", schemaVersion: 7 });

    await expect(healthCheck()).resolves.toEqual({ status: "ok", appVersion: "0.1.0", schemaVersion: 7 });
    expect(invoke).toHaveBeenCalledWith("health_check");
  });

  it("uses the workspace list command", async () => {
    vi.mocked(invoke).mockResolvedValueOnce([]);

    await expect(listWorkspaces()).resolves.toEqual([]);
    expect(invoke).toHaveBeenCalledWith("workspace_list");
  });

  it("keeps all task assignees while deriving the legacy primary id", async () => {
    const task = { assigneeId: "p-1", assigneeIds: '["p-1","p-2"]' } as TaskInstance;
    expect(getTaskAssigneeIds(task)).toEqual(["p-1", "p-2"]);

    vi.mocked(invoke).mockResolvedValueOnce({ template: {}, task: {} });
    await quickCreateTask({
      workspaceId: "w-1",
      name: "Pair review",
      assigneeIds: ["p-1", "p-2"],
      dueAt: "2026-04-02T17:00:00Z",
    });
    expect(invoke).toHaveBeenLastCalledWith("task_quick_create", {
      input: {
        workspaceId: "w-1",
        name: "Pair review",
        description: null,
        checklistTemplateId: null,
        assigneeId: "p-1",
        assigneeIds: ["p-1", "p-2"],
        dueAt: "2026-04-02T17:00:00Z",
        importance: "medium",
        outcomeVisibility: "observable",
      },
    });
  });

  it("sends workspace creation as a typed command input", async () => {
    const workspace = {
      id: "workspace-id",
      name: "Core",
      timezone: "Asia/Tehran",
      createdAt: "2026-01-01T00:00:00Z",
    };
    vi.mocked(invoke).mockResolvedValueOnce(workspace);

    await expect(createWorkspace("Core", "Asia/Tehran")).resolves.toEqual(workspace);
    expect(invoke).toHaveBeenCalledWith("workspace_create", {
      input: { name: "Core", timezone: "Asia/Tehran" },
    });
  });

  it("forwards an optional workspace color", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      id: "workspace-id",
      name: "Design",
      timezone: "UTC",
      color: "#2563eb",
      createdAt: "2026-01-01T00:00:00Z",
    });

    await createWorkspace("Design", "UTC", "#2563eb");
    expect(invoke).toHaveBeenLastCalledWith("workspace_create", {
      input: { name: "Design", timezone: "UTC", color: "#2563eb" },
    });
  });

  it("creates a task-linked observation through the command boundary", async () => {
    const observation = {
      id: "observation-id",
      workspaceId: "workspace-id",
      taskInstanceId: "task-id",
      authorPersonId: null,
      title: "Helpful review",
      detail: "Unblocked a teammate",
      category: "coaching",
      createdAt: "2026-01-01T00:00:00Z",
    };
    vi.mocked(invoke).mockResolvedValueOnce(observation);

    await expect(
      createObservation(
        "workspace-id",
        "Helpful review",
        "Unblocked a teammate",
        "coaching",
        "task-id",
        null,
      ),
    ).resolves.toEqual(observation);
    expect(invoke).toHaveBeenCalledWith("observation_create", {
      input: {
        workspaceId: "workspace-id",
        title: "Helpful review",
        detail: "Unblocked a teammate",
        category: "coaching",
        taskInstanceId: "task-id",
        authorPersonId: null,
        subjectPersonId: null,
        entryKind: "note",
        importance: "medium",
      },
    });
  });

  it("serializes file bytes for filesystem-backed evidence storage", async () => {
    const evidence = {
      id: "evidence-id",
      workspaceId: "workspace-id",
      taskInstanceId: "task-id",
      observationId: null,
      sha256: "abc",
      relativePath: "workspace-id/abc",
      originalName: "note.txt",
      mimeType: "text/plain",
      sizeBytes: 5,
      createdAt: "2026-01-01T00:00:00Z",
    };
    vi.mocked(invoke).mockResolvedValueOnce(evidence);
    const file = new File(["hello"], "note.txt", { type: "text/plain" });

    await expect(createEvidence("workspace-id", file, "task-id", null)).resolves.toEqual(evidence);
    expect(invoke).toHaveBeenCalledWith("evidence_create", {
      input: expect.objectContaining({
        workspaceId: "workspace-id",
        taskInstanceId: "task-id",
        observationId: null,
        originalName: "note.txt",
        mimeType: "text/plain",
        content: [104, 101, 108, 108, 111],
      }),
    });
  });

  it("passes Jira credentials only into the secure Rust command", async () => {
    const connection = {
      id: "connection-id",
      workspaceId: "workspace-id",
      name: "Workspace Jira",
      baseUrl: "https://jira.example.local",
      authType: "pat",
      apiVersion: "2",
      enabled: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    vi.mocked(invoke).mockResolvedValueOnce(connection);

    await expect(
      createJiraConnection(
        "workspace-id",
        "Workspace Jira",
        "https://jira.example.local",
        "secret-pat",
      ),
    ).resolves.toEqual(connection);
    expect(invoke).toHaveBeenCalledWith("jira_connection_create", {
      input: {
        workspaceId: "workspace-id",
        name: "Workspace Jira",
        baseUrl: "https://jira.example.local",
        personalAccessToken: "secret-pat",
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ ...connection, selectedProjectKey: "OPS" });
    await expect(setJiraConnectionProject("workspace-id", "conn-id", "OPS")).resolves.toEqual({
      ...connection,
      selectedProjectKey: "OPS",
    });
    expect(invoke).toHaveBeenCalledWith("jira_connection_set_project", {
      input: {
        workspaceId: "workspace-id",
        connectionId: "conn-id",
        projectKey: "OPS",
      },
    });
  });

  it("invokes checklist generation, task-Jira linking, evidence verify, and encrypted backup/restore", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ id: "ci-1" });
    await generateChecklistInstance("w-1", "ct-1", "2026-01-01T09:00:00Z");
    expect(invoke).toHaveBeenCalledWith("checklist_generate", {
      input: { workspaceId: "w-1", templateId: "ct-1", periodDateUtc: "2026-01-01T09:00:00Z" },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ id: "link-1" });
    await createTaskJiraLink("w-1", "t-1", "ji-1", "Related");
    expect(invoke).toHaveBeenCalledWith("task_jira_link_create", {
      input: { workspaceId: "w-1", taskInstanceId: "t-1", jiraIssueId: "ji-1", note: "Related" },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ checkedCount: 1, validCount: 1 });
    await verifyWorkspaceEvidence("w-1");
    expect(invoke).toHaveBeenCalledWith("evidence_verify", { input: { workspaceId: "w-1" } });

    vi.mocked(invoke).mockResolvedValueOnce({ id: "bk-1", encrypted: 1 });
    await createBackup("w-1", "passphrase", "secret-pass");
    expect(invoke).toHaveBeenCalledWith("backup_create", {
      input: { workspaceId: "w-1", protectionMode: "passphrase", passphrase: "secret-pass" },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ restoredBackupId: "bk-1" });
    await restoreBackup("bk-1", "secret-pass");
    expect(invoke).toHaveBeenCalledWith("backup_restore", {
      input: { backupId: "bk-1", passphrase: "secret-pass" },
    });
  });

  it("invokes v2 quick capture, multi-modal evidence, person KPI breakdown, and filtered weekly report", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ template: { id: "tpl-1" }, task: { id: "t-2" } });
    await quickCreateTask({
      workspaceId: "w-1",
      name: "Check error budget",
      assigneeId: "p-1",
      dueAt: "2026-04-02T17:00:00Z",
      importance: "high",
      outcomeVisibility: "non_observable",
    });
    expect(invoke).toHaveBeenCalledWith("task_quick_create", {
      input: {
        workspaceId: "w-1",
        name: "Check error budget",
        description: null,
        checklistTemplateId: null,
        assigneeId: "p-1",
        dueAt: "2026-04-02T17:00:00Z",
        importance: "high",
        outcomeVisibility: "non_observable",
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ id: "ev-link" });
    await createLinkEvidence("w-1", "https://grafana.local/d/1", "Latency chart", "t-2", null);
    expect(invoke).toHaveBeenCalledWith("evidence_create_link", {
      input: {
        workspaceId: "w-1",
        url: "https://grafana.local/d/1",
        title: "Latency chart",
        taskInstanceId: "t-2",
        observationId: null,
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ id: "ev-text" });
    await createTextEvidence("w-1", "Stacktrace", "panic at line 42", null, "obs-1");
    expect(invoke).toHaveBeenCalledWith("evidence_create_text", {
      input: {
        workspaceId: "w-1",
        title: "Stacktrace",
        textContent: "panic at line 42",
        taskInstanceId: null,
        observationId: "obs-1",
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce([]);
    await getTeamEffectivenessBreakdown("w-1", "2026-04-01T00:00:00Z", "2026-04-08T00:00:00Z", "p-1");
    expect(invoke).toHaveBeenCalledWith("team_effectiveness_breakdown", {
      input: {
        workspaceId: "w-1",
        periodStart: "2026-04-01T00:00:00Z",
        periodEnd: "2026-04-08T00:00:00Z",
        personId: "p-1",
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ id: "rep-1" });
    await generateReportSnapshot(
      "w-1",
      "Weekly Summary Brief",
      "2026-04-01T00:00:00Z",
      "2026-04-08T00:00:00Z",
      { minImportance: "medium", includeNonObservable: false },
    );
    expect(invoke).toHaveBeenCalledWith("report_snapshot_generate", {
      input: {
        workspaceId: "w-1",
        name: "Weekly Summary Brief",
        periodStart: "2026-04-01T00:00:00Z",
        periodEnd: "2026-04-08T00:00:00Z",
        minImportance: "medium",
        includeNonObservable: false,
        teamId: null,
      },
    });
  });
});

describe("task planned date semantics", () => {
  const task = (dueAt: string, executionStatus: TaskInstance["executionStatus"] = "pending") => ({
    dueAt,
    executionStatus,
  });

  it("uses the stored task date as the planned date", () => {
    expect(taskPlannedDateKey(task("2026-11-14T17:00:00Z"), "UTC")).toBe("2026-11-14");
    expect(
      taskPlannedDateKey(
        { dueAt: "", createdAt: "2026-11-10T08:00:00Z" },
        "UTC",
      ),
    ).toBe("2026-11-10");
    expect(getTaskPlanState(task("2026-11-12T17:00:00Z"), "UTC", "2026-11-13")).toBe("overdue");
    expect(getTaskPlanState(task("2026-11-13T17:00:00Z"), "UTC", "2026-11-13")).toBe("today");
    expect(getTaskPlanState(task("2026-11-14T17:00:00Z"), "UTC", "2026-11-13")).toBe("upcoming");
  });

  it("enters the daily check on or after its planned date", () => {
    expect(isInDailyCheck(task("2026-11-14T17:00:00Z"), "UTC", "2026-11-13")).toBe(false);
    expect(isInDailyCheck(task("2026-11-13T17:00:00Z"), "UTC", "2026-11-13")).toBe(true);
    expect(isInDailyCheck(task("2026-11-12T17:00:00Z"), "UTC", "2026-11-13")).toBe(true);
    expect(isInDailyCheck(task("2026-11-12T17:00:00Z", "completed"), "UTC", "2026-11-13")).toBe(false);
  });
});

describe("Schedule date helpers", () => {
  it("computes weekday boundaries and postpone presets deterministically", () => {
    expect(addDaysToDateKey("2026-04-02", 2)).toBe("2026-04-04");
    expect(startOfWeekDateKey("2026-04-02")).toBe("2026-03-30"); // Thursday -> Monday
    expect(nextMondayDateKey("2026-04-02")).toBe("2026-04-06");
  });
});

describe("Frontend validation & error formatting", () => {
  it("validates recurrence rules, period ranges, and Jira URLs", () => {
    expect(validateCustomRecurrenceRule("days:3")).toBeNull();
    expect(validateCustomRecurrenceRule("days:0")).not.toBeNull();
    expect(validateCustomRecurrenceRule("weeks:1")).not.toBeNull();

    expect(validatePeriodRange("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z")).toBeNull();
    expect(validatePeriodRange("2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z")).not.toBeNull();

    expect(validateJiraBaseUrl("https://jira.example.local")).toBeNull();
    expect(validateJiraBaseUrl("https://user:pass@jira.example.local")).not.toBeNull();
    expect(validateJiraBaseUrl("ftp://jira.example.local")).not.toBeNull();
  });

  it("formats structured Tauri errors without exposing correlation IDs", () => {
    expect(
      formatCommandError({
        code: "validation",
        message: "invalid input: workspace name is required",
        correlationId: "12345678-abcd-ef00",
      }),
    ).toBe("invalid input: workspace name is required");
    expect(
      formatCommandError({
        code: "validation",
        message: "invalid input: email and password are required",
      }),
    ).toBe("invalid input: email and password are required");
    expect(
      formatCommandError({
        error: "connection timeout",
      }),
    ).toBe("connection timeout");
    expect(
      formatCommandError({
        details: "unknown failure",
      }),
    ).toBe('{"details":"unknown failure"}');

    // Localized backend errors (messageKey + params) follow the UI language.
    const notFound = {
      code: "not_found",
      message: "This Jira connection no longer exists. It may have been deleted. [c-1]",
      messageKey: "errors.notFound",
      params: { entity: "jiraConnection", id: "c-1" },
    };
    expect(formatCommandError(notFound, "en")).toBe("This Jira connection no longer exists. It may have been deleted.");
    expect(formatCommandError(notFound, "fa")).toContain("اتصال Jira");
    expect(formatCommandError({ code: "validation", messageKey: "errors.required", params: { field: "teamName" } }, "fa")).toContain("نام تیم");
    // Technical errors: localized headline plus the English detail.
    const technical = formatCommandError({ code: "unavailable", message: "P2P connection timed out" }, "fa");
    expect(technical).toContain("P2P connection timed out");
    expect(technical).not.toBe("P2P connection timed out");
  });

  it("provides complete en and fa i18n dictionaries, RTL direction, and locale day headings", () => {
    expect(directionForLocale("en")).toBe("ltr");
    expect(directionForLocale("fa")).toBe("rtl");

    const tEn = getTranslator("en");
    const tFa = getTranslator("fa");
    expect(tFa(($) => $.nav.today)).not.toBe(tEn(($) => $.nav.today));
    expect(tFa(($) => $.analytics.keyDeliveries, { n: 3 })).toContain("3");
    expect(tFa(($) => $.analytics.keyDeliveries, { n: 3 })).not.toBe(tEn(($) => $.analytics.keyDeliveries, { n: 3 }));

    const enHeading = formatDayHeading("2026-04-02", "en");
    const faHeading = formatDayHeading("2026-04-02", "fa");
    expect(enHeading.length).toBeGreaterThan(0);
    expect(faHeading.length).toBeGreaterThan(0);
    expect(faHeading).not.toBe(enHeading);
  });

  it("converts between Gregorian and Solar Hijri (Jalali) deterministically and formats both", () => {
    expect(gregorianToJalali(2025, 3, 20)).toEqual({ jy: 1403, jm: 12, jd: 30 });
    expect(jalaliToGregorian(1403, 12, 30)).toEqual({ gy: 2025, gm: 3, gd: 20 });
    expect(gregorianToJalali(2025, 3, 21)).toEqual({ jy: 1404, jm: 1, jd: 1 });
    expect(gregorianToJalali(2026, 3, 21)).toEqual({ jy: 1405, jm: 1, jd: 1 });
    expect(gregorianToJalali(2026, 11, 12)).toEqual({ jy: 1405, jm: 8, jd: 21 });
    expect(jalaliToDateKey(1405, 8, 21)).toBe("2026-11-12");

    expect(isJalaliLeapYear(1403)).toBe(true);
    expect(isJalaliLeapYear(1404)).toBe(false);
    expect(jalaliMonthLength(1403, 12)).toBe(30);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(jalaliMonthLength(1405, 1)).toBe(31);
    expect(jalaliMonthLength(1405, 8)).toBe(30);

    // Week start differs by calendar system (Monday for Gregorian, Saturday for Jalali)
    expect(startOfWeekDateKey("2026-11-12", "gregorian")).toBe("2026-11-09");
    expect(startOfWeekDateKey("2026-11-12", "jalali")).toBe("2026-11-07");

    expect(formatDayHeading("2026-11-12", "fa", "jalali")).toContain("آبان");
    expect(formatDayHeading("2026-11-12", "en", "jalali")).toContain("Aban");
    expect(formatDateKeyShort("2026-11-12", "fa", "jalali")).toContain("آبان");
    expect(formatDateKeyShort("2026-11-12", "en", "gregorian")).toContain("2026");
  });

  it("reorders tasks cleanly, compares persisted priority order, and merges filtered subsets", async () => {
    vi.mocked(invoke).mockResolvedValueOnce([]);
    await reorderTasks({ workspaceId: "w-1", taskIds: ["t-2", "t-1"] });
    expect(invoke).toHaveBeenCalledWith("task_reorder", {
      input: { workspaceId: "w-1", taskIds: ["t-2", "t-1"], dueAt: null },
    });

    const baseTask = (id: string, sortOrder: number, importance: TaskInstance["importance"]): TaskInstance => ({
      id,
      workspaceId: "w-1",
      templateId: "tpl-1",
      checklistInstanceId: null,
      assigneeId: null,
      originalDueAt: "2026-11-12T17:00:00Z",
      dueAt: "2026-11-12T17:00:00Z",
      deadlineAt: null,
      executionStatus: "pending",
      verificationStatus: "unverified",
      importance,
      outcomeVisibility: "observable",
      sortOrder,
      createdAt: "2026-11-12T08:00:00Z",
    });

    const lowFirst = baseTask("a", 0, "low");
    const criticalSecond = baseTask("b", 1, "critical");
    const sorted = [criticalSecond, lowFirst].sort(compareTasksByPriority);
    expect(sorted.map((t) => t.id)).toEqual(["a", "b"]);

    expect(computeReorderedIds(["t1", "t2", "t3"], "t3", "t1", "before")).toEqual(["t3", "t1", "t2"]);
    expect(computeReorderedIds(["t1", "t2", "t3"], "t1", "t1", "before")).toBeNull();
    expect(computeReorderedIds(["t1", "t2", "t3"], "t1", "t2", "before")).toBeNull();
    expect(mergeReorderedSubset(["a", "b", "c", "d"], ["c", "a"])).toEqual(["c", "b", "a", "d"]);
  });

  it("analyzes task deadline urgency and forwards deadline metadata updates", async () => {
    const todayKey = "2026-11-12";

    expect(
      analyzeTaskDeadline({ deadlineAt: null, executionStatus: "pending" }, "UTC", todayKey),
    ).toBeNull();

    const overdue = analyzeTaskDeadline(
      { deadlineAt: "2026-11-11T17:00:00Z", executionStatus: "in_progress" },
      "UTC",
      todayKey,
    );
    expect(overdue).toMatchObject({ urgency: "overdue", deadlineKey: "2026-11-11", diffDays: -1 });
    expect(isUrgentDeadline(overdue)).toBe(true);

    const today = analyzeTaskDeadline(
      { deadlineAt: "2026-11-12T17:00:00Z", executionStatus: "in_progress" },
      "UTC",
      todayKey,
    );
    expect(today?.urgency).toBe("today");
    expect(isUrgentDeadline(today)).toBe(true);

    const tomorrow = analyzeTaskDeadline(
      { deadlineAt: "2026-11-13T17:00:00Z", executionStatus: "pending" },
      "UTC",
      todayKey,
    );
    expect(tomorrow?.urgency).toBe("tomorrow");
    expect(isUrgentDeadline(tomorrow)).toBe(true);

    const soon = analyzeTaskDeadline(
      { deadlineAt: "2026-11-15T17:00:00Z", executionStatus: "pending" },
      "UTC",
      todayKey,
    );
    expect(soon?.urgency).toBe("soon");
    expect(isUrgentDeadline(soon)).toBe(false);

    const settled = analyzeTaskDeadline(
      { deadlineAt: "2026-11-10T17:00:00Z", executionStatus: "completed" },
      "UTC",
      todayKey,
    );
    expect(settled?.urgency).toBe("settled");
    expect(isUrgentDeadline(settled)).toBe(false);

    expect(deadlineSensitivityRank(overdue)).toBeGreaterThan(deadlineSensitivityRank(today));
    expect(deadlineSensitivityRank(today)).toBeGreaterThan(deadlineSensitivityRank(soon));
    expect(deadlineSensitivityRank(soon)).toBeGreaterThan(deadlineSensitivityRank(null));

    vi.mocked(invoke).mockResolvedValueOnce({ id: "t-1" });
    await updateTaskMeta({
      workspaceId: "w-1",
      taskId: "t-1",
      assigneeId: "p-1",
      importance: "high",
      outcomeVisibility: "observable",
      deadlineAt: "2026-11-14T17:00:00Z",
      createdAt: "2026-11-01T10:00:00Z",
    });
    expect(invoke).toHaveBeenLastCalledWith("task_update_meta", {
      input: {
        workspaceId: "w-1",
        taskId: "t-1",
        assigneeId: "p-1",
        importance: "high",
        outcomeVisibility: "observable",
        deadlineAt: "2026-11-14T17:00:00Z",
        createdAt: "2026-11-01T10:00:00Z",
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce({ id: "t-1" });
    await updateTaskMeta({
      workspaceId: "w-1",
      taskId: "t-1",
      assigneeId: null,
      importance: "medium",
      outcomeVisibility: "observable",
      clearDeadline: true,
    });
    expect(invoke).toHaveBeenLastCalledWith("task_update_meta", {
      input: {
        workspaceId: "w-1",
        taskId: "t-1",
        assigneeId: null,
        importance: "medium",
        outcomeVisibility: "observable",
        clearDeadline: true,
      },
    });
  });

  it("supports creating a collaborator person with team and role and mapping to Jira user", async () => {
    const fakePerson = {
      id: "p-jira-1",
      workspaceId: "w-1",
      teamId: "team-eng",
      firstName: "Alireza",
      lastName: "Ahmadi",
      role: "Frontend Developer",
      avatarUrl: null,
      email: "alireza@company.local",
      phone: "+98 912 345 6789",
      dateOfBirth: "1995-05-15",
      createdAt: "2026-11-14T12:00:00Z",
    };

    vi.mocked(invoke).mockResolvedValueOnce(fakePerson);
    const created = await createPerson({
      workspaceId: "w-1",
      teamId: "team-eng",
      firstName: "Alireza",
      lastName: "Ahmadi",
      role: "Frontend Developer",
      email: "alireza@company.local",
      phone: "+98 912 345 6789",
      dateOfBirth: "1995-05-15",
      avatarUrl: null,
    });

    expect(created).toEqual(fakePerson);
    expect(invoke).toHaveBeenLastCalledWith("person_create", {
      input: {
        workspaceId: "w-1",
        teamId: "team-eng",
        firstName: "Alireza",
        lastName: "Ahmadi",
        role: "Frontend Developer",
        email: "alireza@company.local",
        phone: "+98 912 345 6789",
        dateOfBirth: "1995-05-15",
        avatarUrl: null,
      },
    });

    const fakeJiraUser = {
      id: "ju-1",
      connectionId: "c-1",
      jiraAccountId: "acc-123",
      jiraUsername: "alireza",
      displayName: "Alireza Ahmadi",
      email: "alireza@company.local",
      avatarUrl: null,
      personId: "p-jira-1",
      active: true,
      createdAt: "2026-11-14T12:00:00Z",
      updatedAt: "2026-11-14T12:05:00Z",
    };

    vi.mocked(invoke).mockResolvedValueOnce(fakeJiraUser);
    const mapped = await mapJiraUser("w-1", "c-1", "ju-1", "p-jira-1");
    expect(mapped).toEqual(fakeJiraUser);
    expect(invoke).toHaveBeenLastCalledWith("jira_user_map", {
      input: {
        workspaceId: "w-1",
        connectionId: "c-1",
        jiraUserId: "ju-1",
        personId: "p-jira-1",
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce("data:image/png;base64,iVBORw0KGgo=");
    const downloadedAvatar = await downloadJiraUserAvatar("w-1", "c-1", "ju-1");
    expect(downloadedAvatar).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(invoke).toHaveBeenLastCalledWith("jira_user_download_avatar", {
      input: {
        workspaceId: "w-1",
        connectionId: "c-1",
        jiraUserId: "ju-1",
      },
    });

    const tFa = getTranslator("fa");
    const tEn = getTranslator("en");
    expect(tFa(($) => $.integrations.addAsCollaboratorBtn)).toBe("افزودن به فضای کاری");
    expect(tEn(($) => $.integrations.addAsCollaboratorBtn)).toBe("Add to Workspace");
    expect(tFa(($) => $.integrations.addCollaboratorModalTitle)).toBeTruthy();
    expect(tEn(($) => $.integrations.addCollaboratorModalTitle)).toBeTruthy();
    expect(tFa(($) => $.integrations.collaboratorCreatedSuccess, { name: "علی" })).toContain("علی");
    expect(tEn(($) => $.integrations.collaboratorCreatedSuccess, { name: "Ali" })).toContain("Ali");
    expect(tFa(($) => $.integrations.syncLinkedTasksBtn)).toBe("بررسی وضعیت تسک‌های Jira");
    expect(tEn(($) => $.integrations.syncLinkedTasksBtn)).toBe("Check Jira Tasks Status");
    expect(tFa(($) => $.integrations.syncLinkedTasksSuccess, { taskCount: 2, issueCount: 3 })).toContain("2");
    expect(tEn(($) => $.integrations.syncLinkedTasksSuccess, { taskCount: 2, issueCount: 3 })).toContain("2");

    vi.mocked(invoke).mockResolvedValueOnce({
      updatedTasksCount: 1,
      updatedIssuesCount: 2,
      historyFailedKeys: [],
      tasks: [],
      issues: [],
      links: [],
    });
    const syncRes = await syncLinkedJiraTasks("w-1", "t-1");
    expect(syncRes.updatedTasksCount).toBe(1);
    expect(invoke).toHaveBeenLastCalledWith("sync_linked_jira_tasks", {
      input: {
        workspaceId: "w-1",
        taskInstanceId: "t-1",
      },
    });

    // Inactive Jira user identification
    expect(isJiraUserInactive({ ...fakeJiraUser, active: false })).toBe(true);
    expect(isJiraUserInactive({ ...fakeJiraUser, displayName: "محمد رضایی (غیرفعال)" })).toBe(true);
    expect(isJiraUserInactive({ ...fakeJiraUser, displayName: "Ali [غیر فعال]" })).toBe(true);
    expect(isJiraUserInactive({ ...fakeJiraUser, displayName: "Sara (قطع همکاری)" })).toBe(true);
    expect(isJiraUserInactive({ ...fakeJiraUser, displayName: "Reza (خارج شده)" })).toBe(true);
    expect(isJiraUserInactive({ ...fakeJiraUser, displayName: "David (inactive)" })).toBe(true);
    expect(isJiraUserInactive({ ...fakeJiraUser, displayName: "John [disabled]" })).toBe(true);
    expect(isJiraUserInactive({ ...fakeJiraUser, jiraUsername: "user_disabled" })).toBe(true);
    expect(isJiraUserInactive({ ...fakeJiraUser, active: true })).toBe(false);

    // Workspace deletion high-security i18n
    expect(tFa(($) => $.workspaces.dangerZoneHeading)).toBe("ناحیه عملیات حساس");
    expect(tEn(($) => $.workspaces.dangerZoneHeading)).toBe("Danger Zone");
    expect(tFa(($) => $.workspaces.deleteModalTitle)).toBe("حذف دائمی فضای کاری");
    expect(tEn(($) => $.workspaces.deleteModalTitle)).toBe("Permanently Delete Workspace");
    expect(tFa(($) => $.workspaces.deleteModalTypePrompt, { name: "فضای تستی" })).toContain("فضای تستی");
    expect(tEn(($) => $.workspaces.deleteModalTypePrompt, { name: "Test Space" })).toContain("Test Space");

    // Sample workspace localized seeding command invocation
    vi.mocked(invoke).mockResolvedValueOnce({
      id: "w-sample-fa",
      name: "تمرکز و تحویل روزانه",
      timezone: "Asia/Tehran",
      color: "#0d9488",
      createdAt: "2026-11-14T10:00:00Z",
    });
    const sampleFa = await seedSampleWorkspace(undefined, "Asia/Tehran", "fa");
    expect(sampleFa.name).toBe("تمرکز و تحویل روزانه");
    expect(invoke).toHaveBeenCalledWith("workspace_seed_sample", {
      input: {
        name: null,
        timezone: "Asia/Tehran",
        locale: "fa",
      },
    });

    vi.mocked(invoke).mockResolvedValueOnce({
      id: "w-sample-en",
      name: "Daily Focus",
      timezone: "UTC",
      color: "#0d9488",
      createdAt: "2026-11-14T10:00:00Z",
    });
    const sampleEn = await seedSampleWorkspace("Daily Focus", "UTC", "en");
    expect(sampleEn.name).toBe("Daily Focus");
    expect(invoke).toHaveBeenCalledWith("workspace_seed_sample", {
      input: {
        name: "Daily Focus",
        timezone: "UTC",
        locale: "en",
      },
    });
  });

  it("opens external URLs via open_external_url command and ensures protocol", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    await openExternalUrl("https://meet.google.com/abc-xyz");
    expect(invoke).toHaveBeenCalledWith("open_external_url", {
      url: "https://meet.google.com/abc-xyz",
    });

    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    await openExternalUrl("meet.google.com/foo-bar");
    expect(invoke).toHaveBeenCalledWith("open_external_url", {
      url: "https://meet.google.com/foo-bar",
    });
  });

  it("saves direct P2P sync mode and formats P2P reachability errors", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      mode: "p2p_direct",
      pendingCount: 0,
      lastSyncedAt: null,
      lastError: null,
      device: {
        deviceId: "dev-1",
        deviceName: "Laptop",
        platform: "macos",
        relayUrl: null,
        hasRelayToken: false,
        lanPort: 48731,
        p2pEndpointId: "ep-123",
        p2pMode: "direct_only",
      },
      peers: [],
    });

    const snap = await saveSyncP2pConfig({ p2pMode: "direct_only" });
    expect(snap.mode).toBe("p2p_direct");
    expect(invoke).toHaveBeenCalledWith("sync_p2p_config_save", {
      input: { p2pMode: "direct_only" },
    });

    expect(formatSyncError("peer is not reachable over LAN or P2P", getTranslator("en"))).toContain("LAN or P2P");
    expect(formatSyncError("peer is not reachable over LAN or P2P", getTranslator("fa"))).toContain("P2P");
  });
});
