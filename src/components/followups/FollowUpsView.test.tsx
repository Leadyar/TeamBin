import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { FlaggedBlockerItem, FollowUpActionItem, Person } from "../../lib/tauri";
import { DEFAULT_FOLLOWUP_FILTERS } from "../../lib/followups";
import { BlockerRow } from "./BlockerRow";
import { CreateFollowUpModal } from "./CreateFollowUpModal";
import { FollowUpRow } from "./FollowUpRow";
import { FollowUpThread } from "./FollowUpThread";
import { FollowUpsKanbanBoard } from "./FollowUpsKanbanBoard";
import { FollowUpsToolbar } from "./FollowUpsToolbar";

const samplePeople: Person[] = [
  {
    id: "p1",
    workspaceId: "w1",
    teamId: null,
    firstName: "Ali",
    lastName: "Rezaei",
    role: "Engineer",
    avatarUrl: null,
    email: null,
    phone: null,
    dateOfBirth: null,
    createdAt: "2026-06-01T08:00:00Z",
  },
];

const sampleActions: FollowUpActionItem[] = [
  {
    id: "a1",
    workspaceId: "w1",
    taskInstanceId: "t1",
    title: "Call payment provider support",
    description: "Ask why merchant token is rejected",
    ownerType: "self",
    assigneePersonId: null,
    dueAt: "2026-06-16T12:00:00Z",
    status: "open",
    priority: "urgent",
    completedAt: null,
    createdAt: "2026-06-15T08:00:00Z",
    updatedAt: "2026-06-15T08:00:00Z",
    taskTitle: "Payment Gateway Integration",
    taskImportance: "high",
    taskExecutionStatus: "in_progress",
    taskDueAt: "2026-06-17T12:00:00Z",
    updatesCount: 1,
  },
  {
    id: "a2",
    workspaceId: "w1",
    taskInstanceId: "t2",
    title: "Check test server logs",
    description: "Verify if 500 error reproduced",
    ownerType: "person",
    assigneePersonId: "p1",
    dueAt: "2026-06-20T12:00:00Z",
    status: "in_progress",
    priority: "medium",
    completedAt: null,
    createdAt: "2026-06-15T09:00:00Z",
    updatedAt: "2026-06-15T09:00:00Z",
    taskTitle: "Auth Service Refactoring",
    taskImportance: "medium",
    taskExecutionStatus: "in_progress",
    taskDueAt: "2026-06-22T12:00:00Z",
    assigneeName: "Ali Rezaei",
    updatesCount: 0,
  },
  {
    id: "a3",
    workspaceId: "w1",
    taskInstanceId: "t3",
    title: "Confirm schema migration in staging",
    description: "Ensure indexes created",
    ownerType: "self",
    assigneePersonId: null,
    dueAt: "2026-06-14T10:00:00Z",
    status: "completed",
    priority: "low",
    resolutionNotes: "Indexes verified and migration completed",
    completedAt: "2026-06-14T11:00:00Z",
    createdAt: "2026-06-13T08:00:00Z",
    updatedAt: "2026-06-14T11:00:00Z",
    taskTitle: "Database Indexing",
    taskImportance: "low",
    taskExecutionStatus: "completed",
    taskDueAt: "2026-06-14T10:00:00Z",
    updatesCount: 2,
  },
  {
    id: "a4",
    workspaceId: "w1",
    taskInstanceId: null,
    title: "Explore alternatives to message queue",
    description: "Standalone investigation on Kafka vs RabbitMQ",
    ownerType: "self",
    assigneePersonId: null,
    dueAt: "2026-06-25T10:00:00Z",
    status: "completed",
    priority: "medium",
    resolutionNotes: "Decided to adopt RabbitMQ; spawned implementation task",
    resultingTaskInstanceId: "t5",
    resultingTaskTitle: "Setup RabbitMQ Broker",
    resultingTaskExecutionStatus: "pending",
    completedAt: "2026-06-25T12:00:00Z",
    createdAt: "2026-06-24T08:00:00Z",
    updatedAt: "2026-06-25T12:00:00Z",
    taskTitle: null,
    taskImportance: null,
    taskExecutionStatus: null,
    taskDueAt: null,
    updatesCount: 0,
  },
];

const sampleBlockers: FlaggedBlockerItem[] = [
  {
    id: "b1",
    itemKind: "review_flag",
    taskInstanceId: "t1",
    taskTitle: "Payment Gateway Integration",
    taskImportance: "high",
    taskExecutionStatus: "in_progress",
    taskDueAt: "2026-06-17T12:00:00Z",
    reporterName: "Sara Tehrani",
    notes: "Production API credentials not provided by financial team",
    importance: "critical",
    createdAt: "2026-06-15T07:30:00Z",
    resolvedAt: null,
    linkedFollowUpCount: 1,
  },
];

describe("Follow-ups redesigned components", () => {
  it("renders the board toolbar with stage rail, create button and an on-demand filter drawer", () => {
    const collapsed = renderToStaticMarkup(
      createElement(FollowUpsToolbar, {
        activeTab: "all",
        onSelectTab: () => undefined,
        tabCounts: { all: 3, actions: 2, blockers: 1, archive: 2 },
        filters: DEFAULT_FOLLOWUP_FILTERS,
        onFiltersChange: () => undefined,
        onResetFilters: () => undefined,
        drawerFilterCount: 0,
        hasActiveFilters: false,
        filtersOpen: false,
        onToggleFilters: () => undefined,
        viewMode: "list",
        onViewModeChange: () => undefined,
        onOpenCreateModal: () => undefined,
        people: samplePeople,
      }),
    );

    expect(collapsed).toContain("followups-tab-rail");
    expect(collapsed).toContain('role="tablist"');
    expect(collapsed).toContain('aria-controls="followups-main-panel"');
    expect(collapsed).toContain("followups-new-btn");
    expect(collapsed).not.toContain('id="followups-filter-drawer"');

    const expanded = renderToStaticMarkup(
      createElement(FollowUpsToolbar, {
        activeTab: "actions",
        onSelectTab: () => undefined,
        tabCounts: { all: 3, actions: 2, blockers: 1, archive: 2 },
        filters: { ...DEFAULT_FOLLOWUP_FILTERS, priorityFilter: "urgent" },
        onFiltersChange: () => undefined,
        onResetFilters: () => undefined,
        drawerFilterCount: 1,
        hasActiveFilters: true,
        filtersOpen: true,
        onToggleFilters: () => undefined,
        viewMode: "list",
        onViewModeChange: () => undefined,
        onOpenCreateModal: () => undefined,
        people: samplePeople,
      }),
    );

    expect(expanded).toContain("followups-filter-drawer");
    expect(expanded).toContain("followups-sort-select");
    expect(expanded).toContain("reset-filters-btn");
  });

  it("renders FollowUpRow with task links, a menu button and the resulting task link", () => {
    const markup = renderToStaticMarkup(
      createElement(FollowUpRow, {
        item: sampleActions[3],
        updates: [],
        people: samplePeople,
        workspaceTimezone: "UTC",
        onAdvanceStatus: () => undefined,
        onOpenResolveModal: () => undefined,
        onOpenAddUpdateModal: () => undefined,
        onOpenEditModal: () => undefined,
        onDeleteAction: () => undefined,
        onDeleteUpdate: () => undefined,
        onSelectTask: () => undefined,
        onOpenCreateTaskModal: () => undefined,
      }),
    );

    expect(markup).toContain("Setup RabbitMQ Broker");
    expect(markup).toContain('aria-haspopup="menu"');
    expect(markup).toContain('title="Open created task"');
    expect(markup).not.toContain('role="button"');
  });

  it("separates the original message from its updates, oldest first, each with a delete button", () => {
    const update = (id: string, notes: string, createdAt: string) => ({
      id,
      workspaceId: "w1",
      followUpActionId: "a1",
      authorPersonId: null,
      notes,
      createdAt,
    });
    const markup = renderToStaticMarkup(
      createElement(FollowUpThread, {
        item: sampleActions[0],
        updates: [
          update("u2", "Second reply", "2026-06-16T09:00:00Z"),
          update("u1", "First reply", "2026-06-15T09:00:00Z"),
        ],
        people: samplePeople,
        formatDate: (iso: string) => iso,
        onDeleteUpdate: () => undefined,
      }),
    );

    const log = markup.indexOf('<ol class="fu-log"');
    expect(markup.indexOf("Ask why merchant token is rejected")).toBeLessThan(log);
    expect(markup.indexOf("First reply")).toBeGreaterThan(log);
    expect(markup.indexOf("Second reply")).toBeGreaterThan(markup.indexOf("First reply"));
    expect(markup.match(/aria-label="Delete update"/g)).toHaveLength(2);
  });

  it("renders BlockerRow with localized importance, reporter and clickable linked actions", () => {
    const markup = renderToStaticMarkup(
      createElement(BlockerRow, {
        item: sampleBlockers[0],
        people: samplePeople,
        workspaceTimezone: "UTC",
        onSelectTask: () => undefined,
        onAddFollowUpForBlocker: () => undefined,
        onOpenResolveBlockerModal: () => undefined,
        onFilterByTask: () => undefined,
      }),
    );

    expect(markup).toContain("Payment Gateway Integration");
    expect(markup).toContain("Sara Tehrani");
    expect(markup).toMatch(/<button type="button" class="fu-meta-link">[^<]*follow-up/);
    expect(markup).toContain("Urgent");
    expect(markup).not.toContain(">critical<");
  });

  it("renders FollowUpsKanbanBoard with mobile stage switcher and populated completed column", () => {
    const markup = renderToStaticMarkup(
      createElement(FollowUpsKanbanBoard, {
        items: sampleActions,
        updates: [],
        people: samplePeople,
        workspaceTimezone: "UTC",
        onAdvanceStatus: () => undefined,
        onOpenResolveModal: () => undefined,
        onOpenAddUpdateModal: () => undefined,
        onOpenEditModal: () => undefined,
        onDeleteAction: () => undefined,
        onDeleteUpdate: () => undefined,
        onSelectTask: () => undefined,
      }),
    );

    expect(markup).toContain("followups-mobile-stage-tabs");
    expect(markup).toContain("Confirm schema migration in staging");
    expect(markup).toContain("Call payment provider support");
  });

  it("renders streamlined 1-step CreateFollowUpModal with optional description and task linking", () => {
    const markup = renderToStaticMarkup(
      createElement(CreateFollowUpModal, {
        isOpen: true,
        onClose: () => undefined,
        onSubmit: async () => undefined,
        workspaceId: "w1",
        workspaceTimezone: "UTC",
        tasks: [{ id: "t1", title: "Payment Gateway Integration", executionStatus: "in_progress" }],
        people: samplePeople,
      }),
    );

    expect(markup).toContain("followup-modal-card");
    expect(markup).toContain("followup-composer-title");
    expect(markup).toContain("followup-link-section");
    expect(markup).not.toContain("step1Kicker");
  });
});
