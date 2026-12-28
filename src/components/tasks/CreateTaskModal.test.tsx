// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CreateTaskModal } from "./CreateTaskModal";
import { CreateTaskJiraSection } from "./CreateTaskJiraSection";
import { CreateTaskTimingSection } from "./CreateTaskTimingSection";
import { LinkPickerForm } from "../shared/LinkPickerForm";
import type { Person, Team } from "../../lib/tauri";
import { button, click, mount, unmount } from "../../testing";
import type { JiraIssueForTask, JiraIssueRecord } from "../../lib/tauri/jira";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

const samplePerson: Person = {
  id: "p-1",
  workspaceId: "ws-1",
  teamId: null,
  firstName: "Sara",
  lastName: "Nouri",
  role: "Engineer",
  avatarUrl: null,
  email: "sara@example.com",
  phone: null,
  dateOfBirth: null,
  createdAt: "2026-01-01T00:00:00Z",
};

const sampleJiraIssue: JiraIssueRecord = {
  id: "ji-1",
  connectionId: "jc-1",
  jiraIssueId: "1001",
  issueKey: "TP-42",
  projectKey: "TP",
  summary: "Refine task modal UX",
  description: null,
  priority: "High",
  status: "In Progress",
  issueType: "Task",
  assigneeJiraUserId: null,
  parentIssueKey: null,
  jiraUpdatedAt: null,
  createdAt: "2026-11-28T09:00:00Z",
  updatedAt: "2026-11-28T09:00:00Z",
};

const loadedJiraIssue: JiraIssueForTask = {
  jiraIssueId: "1001",
  issueKey: "TP-42",
  projectKey: "TP",
  summary: "Refine task modal UX",
  description: "Make creation minimal and fast",
  priority: "High",
  status: "In Progress",
  importance: "high",
  assigneeName: "Sara Nouri",
  assigneeEmail: "sara@example.com",
  matchedPersonId: "p-1",
  matchedPersonName: "Sara Nouri",
  connectionId: "jc-1",
  issueUrl: null,
  createdAt: "2026-11-28T09:00:00Z",
  executionStatus: "in_progress",
  startAt: "2026-11-28T10:00:00Z",
  qaAt: null,
  readyAt: null,
  completedAt: null,
};

describe("CreateTaskModal", () => {
  afterEach(unmount);

  it("opens the assignee list on my team", async () => {
    await mount(
      createElement(CreateTaskModal, {
        workspaceId: "ws-1",
        people: [samplePerson, { ...samplePerson, id: "p-2", firstName: "Mina", teamId: "t-1" }],
        teams: [{ id: "t-1", name: "Core" }] as Team[],
        myTeamId: "t-1",
        defaultDateKey: "2026-11-28",
        onClose: () => undefined,
        onTaskCreated: () => undefined,
      }),
    );
    await click(document.querySelector<HTMLElement>(".assignee-picker-trigger")!);
    // The form focuses its title shortly after opening; that must not close the list.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));

    const options = () => document.querySelector(".assignee-picker-options")?.textContent;
    expect(options()).toContain("Mina");
    expect(options()).not.toContain("Sara");
    await click(button("Show 1 other person"));
    expect(options()).toContain("Sara");
  });

  it("renders unified composer, quick schedule presets, 1-click deadline trigger, priority, and status track", () => {
    const markup = renderToStaticMarkup(
      createElement(CreateTaskModal, {
        isOpen: true,
        onClose: () => undefined,
        workspaceId: "ws-1",
        workspaceName: "Core Product",
        workspaceTimezone: "Asia/Tehran",
        people: [samplePerson],
        defaultDateKey: "2026-11-29",
        onTaskCreated: () => undefined,
      }),
    );

    expect(markup).toContain("create-task-composer");
    expect(markup).toContain('id="create-task-name"');
    expect(markup).toContain('id="create-task-description"');
    expect(markup).toContain("create-task-jira-header-btn");
    expect(markup).toContain("create-task-date-presets");
    expect(markup).toContain("create-task-deadline-add-btn");
    expect(markup).toContain("priority-select-pills");
    expect(markup).toContain("status-pending");
    expect(markup).toContain("status-progress");
    expect(markup).toContain("status-ready-for-deploy");
    expect(markup).toContain("status-completed");
    expect(markup).toContain("create-task-summary-pill");
    expect(markup).toContain("Core Product");
  });

  it("applies tray variant classes and returns empty markup when closed", () => {
    const trayMarkup = renderToStaticMarkup(
      createElement(CreateTaskModal, {
        isOpen: true,
        variant: "tray",
        onClose: () => undefined,
        workspaceId: "ws-1",
        people: [],
        defaultDateKey: "2026-11-29",
        onTaskCreated: () => undefined,
      }),
    );
    expect(trayMarkup).toContain("create-task-modal-panel is-tray");

    const closedMarkup = renderToStaticMarkup(
      createElement(CreateTaskModal, {
        isOpen: false,
        onClose: () => undefined,
        workspaceId: "ws-1",
        people: [],
        defaultDateKey: "2026-11-29",
        onTaskCreated: () => undefined,
      }),
    );
    expect(closedMarkup).toBe("");
  });
});

describe("CreateTaskJiraSection", () => {
  it("renders nothing when closed and unlinked", () => {
    const markup = renderToStaticMarkup(
      createElement(CreateTaskJiraSection, {
        isOpen: false,
        loadedJiraIssue: null,
        jiraIssues: [sampleJiraIssue],
        isFetchingJira: false,
        jiraFetchError: null,
        onOpenSection: () => undefined,
        onCloseSection: () => undefined,
        onSelectIssue: async () => undefined,
        onUnlinkIssue: () => undefined,
      }),
    );
    expect(markup).toBe("");
  });

  it("renders compact linked strip and matched collaborator badge when issue is loaded", () => {
    const markup = renderToStaticMarkup(
      createElement(CreateTaskJiraSection, {
        isOpen: false,
        loadedJiraIssue,
        jiraIssues: [sampleJiraIssue],
        isFetchingJira: false,
        jiraFetchError: null,
        onOpenSection: () => undefined,
        onCloseSection: () => undefined,
        onSelectIssue: async () => undefined,
        onUnlinkIssue: () => undefined,
      }),
    );
    expect(markup).toContain("TP-42");
    expect(markup).toContain("Refine task modal UX");
    expect(markup).toContain("jira-matched-person-badge success");
    expect(markup).toContain("Sara Nouri");
  });

  it("renders single-click issue picker when open", () => {
    const markup = renderToStaticMarkup(
      createElement(CreateTaskJiraSection, {
        isOpen: true,
        loadedJiraIssue: null,
        jiraIssues: [sampleJiraIssue],
        isFetchingJira: false,
        jiraFetchError: null,
        onOpenSection: () => undefined,
        onCloseSection: () => undefined,
        onSelectIssue: async () => undefined,
        onUnlinkIssue: () => undefined,
      }),
    );
    expect(markup).toContain("create-task-jira-picker-card");
    expect(markup).toContain("TP-42");
    expect(markup).toContain("link-picker-hint");
  });
});

describe("CreateTaskTimingSection", () => {
  it("renders nothing when disabled and shows lifecycle grid + duration pill for completed tasks when enabled", () => {
    const disabledMarkup = renderToStaticMarkup(
      createElement(CreateTaskTimingSection, {
        enabled: false,
        onToggle: () => undefined,
        initialStatus: "pending",
        customCreatedAt: "2026-11-29T09:00",
        onCustomCreatedAtChange: () => undefined,
        customStartAt: "2026-11-29T09:00",
        onCustomStartAtChange: () => undefined,
        customQaAt: "",
        onCustomQaAtChange: () => undefined,
        customReadyAt: "2026-11-29T10:00",
        onCustomReadyAtChange: () => undefined,
        customCompletedAt: "2026-11-29T11:30",
        onCustomCompletedAtChange: () => undefined,
      }),
    );
    expect(disabledMarkup).toBe("");

    const completedMarkup = renderToStaticMarkup(
      createElement(CreateTaskTimingSection, {
        enabled: true,
        onToggle: () => undefined,
        initialStatus: "completed",
        customCreatedAt: "2026-11-29T09:00",
        onCustomCreatedAtChange: () => undefined,
        customStartAt: "2026-11-29T09:00",
        onCustomStartAtChange: () => undefined,
        customQaAt: "",
        onCustomQaAtChange: () => undefined,
        customReadyAt: "2026-11-29T10:00",
        onCustomReadyAtChange: () => undefined,
        customCompletedAt: "2026-11-29T11:30",
        onCustomCompletedAtChange: () => undefined,
      }),
    );
    expect(completedMarkup).toContain("create-task-timing-panel");
    expect(completedMarkup).toContain("create-task-duration-pill");
    expect(completedMarkup).toContain("2h 30m");
  });
});

describe("LinkPickerForm autoSubmitOnSelect", () => {
  it("renders selection hint without requiring a separate submit button when autoSubmitOnSelect is true", () => {
    const markup = renderToStaticMarkup(
      createElement(LinkPickerForm<JiraIssueRecord>, {
        asForm: false,
        autoSubmitOnSelect: true,
        items: [sampleJiraIssue],
        getKey: (i) => i.id,
        isAlreadyLinked: () => false,
        matchesSearch: () => true,
        renderItem: (i) => createElement("span", null, i.issueKey),
        searchPlaceholder: "Search",
        emptyMessage: "Empty",
        noResultsMessage: "No results",
        alreadyLinkedLabel: "Linked",
        selectionHint: "Click to import",
        submitLabel: () => "Link",
        onSubmit: async () => undefined,
      }),
    );

    expect(markup).toContain("Click to import");
    expect(markup).not.toContain('class="btn-primary btn-sm"');
  });
});
