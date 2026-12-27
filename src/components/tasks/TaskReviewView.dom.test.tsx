// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../lib/tauri";
import type { Review, TaskInstance, TaskTemplate } from "../../lib/tauri";
import type { TaskJiraLink } from "../../lib/tauri/jira";
import { button, click, mount, press, type as typeInto, unmount } from "../../testing";
import type { ReviewDraft } from "./ReviewRow";
import { TaskReviewView } from "./TaskReviewView";

vi.mock("../../lib/tauri", async (original) => ({
  ...(await original<typeof import("../../lib/tauri")>()),
  createReview: vi.fn(),
  deleteReview: vi.fn(),
  setTaskVerificationStatus: vi.fn(),
  openExternalUrl: vi.fn(),
}));

const template = (id: string, name: string) => ({ id, workspaceId: "w1", name }) as TaskTemplate;
const templates = [template("a", "Alpha"), template("b", "Beta"), template("c", "Gamma")];

function task(id: string, over: Partial<TaskInstance> = {}): TaskInstance {
  return {
    id,
    workspaceId: "w1",
    templateId: id,
    checklistInstanceId: null,
    assigneeId: null,
    originalDueAt: "2099-01-01T08:00:00Z",
    dueAt: "2099-01-01T08:00:00Z",
    deadlineAt: null,
    executionStatus: "in_progress",
    verificationStatus: "unverified",
    importance: "medium",
    outcomeVisibility: "observable",
    sortOrder: 0,
    createdAt: "2026-06-01T08:00:00Z",
    ...over,
  };
}

const sampleReview = { id: "r1", workspaceId: "w1", taskInstanceId: "a" } as Review;
let stored: TaskInstance[];
let reviews: Review[];
const onReviewsChanged = vi.fn();
/** Leaves the page or comes back to it, as the navigation does. */
let showPage: (shown: boolean) => void;
/** Changes a task from outside the page, as the drawer or a sync does. */
let changeTask: (id: string, over: Partial<TaskInstance>) => void;

/** Holds the tasks like App does, so a verdict moves the row between tabs. */
function Host() {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, ReviewDraft>>(new Map());
  const [shown, setShown] = useState(true);
  showPage = setShown;
  const [tasks, setTasks] = useState(stored);
  changeTask = (id, over) => setTasks((curr) => curr.map((item) => (item.id === id ? { ...item, ...over } : item)));
  if (!shown) return null;
  return createElement(TaskReviewView, {
    drafts,
    onDraftsChange: setDrafts,
    workspaceId: "w1",
    workspaceTimezone: "UTC",
    todayKey: "2026-12-27",
    tasks,
    templates,
    people: [],
    taskLabels: [],
    jiraLinks: [{ id: "j1", taskInstanceId: "a", issueKey: "TP-1", issueUrl: "https://jira.test/TP-1" } as TaskJiraLink],
    reviews,
    onReviewsChanged,
    onInspectTask: vi.fn(),
    onTaskUpdated: (updated) => setTasks((curr) => curr.map((item) => (item.id === updated.id ? updated : item))),
  });
}

const open = () => mount(createElement(Host));
const row = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(".rv-row")].find((node) => node.textContent?.includes(name));
const inRow = (name: string, selector: string) => row(name)!.querySelector<HTMLElement>(selector)!;
const noteInput = () => document.querySelector<HTMLTextAreaElement>(".rv-note-input")!;
const openNote = (name: string) => click(inRow(name, "[aria-controls^=review-note]"));

beforeEach(() => {
  vi.clearAllMocks();
  stored = [task("a"), task("b"), task("c")];
  reviews = [];
  vi.mocked(api.createReview).mockResolvedValue(sampleReview);
  vi.mocked(api.deleteReview).mockResolvedValue();
  vi.mocked(api.setTaskVerificationStatus).mockImplementation(async (_workspace, id, status) => ({
    ...stored.find((item) => item.id === id)!,
    verificationStatus: status,
  }));
});
afterEach(unmount);

describe("a review with a note", () => {
  it("saves no score unless one is chosen, and a chosen score can be cleared", async () => {
    await open();
    await openNote("Alpha");
    await typeInto(noteInput(), "Needs a test");
    await click(button("Score 3 of 5"));
    expect(button("Score 3 of 5").getAttribute("aria-pressed")).toBe("true");
    await click(button("Score 3 of 5"));
    await click(button("Reject with note"));

    expect(api.createReview).toHaveBeenCalledWith("w1", "a", "rejected", "Needs a test", null, {
      qualityScore: null,
      issueFlag: true,
    });
  });

  it("keeps an unsent note when it is closed or the tab changes", async () => {
    await open();
    await openNote("Alpha");
    await typeInto(noteInput(), "Half a thought");
    await press(noteInput(), "Escape");
    expect(noteInput()).toBeNull();
    expect(document.activeElement).toBe(inRow("Alpha", "[aria-controls^=review-note]"));
    await click(document.querySelector<HTMLElement>("#review-tab-approved")!);
    await click(document.querySelector<HTMLElement>("#review-tab-unverified")!);
    await openNote("Alpha");
    expect(noteInput().value).toBe("Half a thought");
  });

  it("keeps an unsent note when another page is opened", async () => {
    await open();
    await openNote("Alpha");
    await typeInto(noteInput(), "Half a thought");
    await act(async () => showPage(false));
    await act(async () => showPage(true));
    await openNote("Alpha");
    expect(noteInput().value).toBe("Half a thought");
  });

  it("removes the saved review when the verdict fails, so a retry does not add a second one", async () => {
    vi.mocked(api.setTaskVerificationStatus).mockRejectedValueOnce(new Error("Database is locked"));
    await open();
    await openNote("Alpha");
    await typeInto(noteInput(), "Needs a test");
    await click(button("Reject with note"));

    expect(api.deleteReview).toHaveBeenCalledWith("w1", "r1");
    expect(noteInput().value).toBe("Needs a test");
    expect(row("Alpha")).toBeDefined();

    await click(button("Reject with note"));
    expect(row("Alpha")).toBeUndefined();
  });
});

describe("a verdict from the row", () => {
  const approve = (name: string) => click(inRow(name, ".rv-row-actions .is-approve"));

  it("accepts a verdict on another row while the first one is saved", async () => {
    let finishFirst = () => {};
    vi.mocked(api.setTaskVerificationStatus).mockImplementationOnce(
      () => new Promise((resolve) => (finishFirst = () => resolve({ ...stored[0], verificationStatus: "approved" }))),
    );
    await open();
    await approve("Alpha");
    await approve("Alpha");
    await approve("Beta");
    expect(vi.mocked(api.setTaskVerificationStatus).mock.calls.map((call) => call[1])).toEqual(["a", "b"]);
    expect(row("Beta")).toBeUndefined();

    await act(async () => finishFirst());
    expect(row("Alpha")).toBeUndefined();
  });

  it("shows an error in the row that failed", async () => {
    vi.mocked(api.setTaskVerificationStatus).mockRejectedValueOnce(new Error("Database is locked"));
    await open();
    await approve("Beta");
    expect(inRow("Beta", "[role=alert]").textContent).toContain("Database is locked");
    expect(document.querySelectorAll("[role=alert]")).toHaveLength(1);
  });

  it("moves the focus to the next task when the row leaves the tab", async () => {
    await open();
    inRow("Beta", ".rv-row-actions .is-approve").focus();
    await approve("Beta");
    expect(document.activeElement).toBe(inRow("Gamma", ".rv-row-title"));
  });

  it("confirms a verdict and undoes it", async () => {
    await open();
    await approve("Beta");
    expect(document.querySelector("[role=status]")!.textContent).toContain("Approved: Beta");
    await click(button("Undo"));
    expect(api.setTaskVerificationStatus).toHaveBeenLastCalledWith("w1", "b", "unverified");
    expect(row("Beta")).toBeDefined();
    expect(document.querySelector("[role=status]")!.textContent).toBe("");
  });

  it("undoes a review with its note and gives the text back", async () => {
    await open();
    await openNote("Alpha");
    await typeInto(noteInput(), "Too early");
    await click(button("Reject with note"));
    await click(button("Undo"));
    expect(api.deleteReview).toHaveBeenCalledWith("w1", "r1");
    await openNote("Alpha");
    expect(noteInput().value).toBe("Too early");
  });
});

describe("the filter drawer", () => {
  it("closes while a filter is active, and its button tells how much is shown", async () => {
    await open();
    await click(button("Filters"));
    await typeInto(document.querySelector<HTMLInputElement>("#reviews-filter-drawer input")!, "beta");
    await click(button("Filters · Showing 1 of 3"));
    expect(document.getElementById("reviews-filter-drawer")).toBeNull();
    expect(row("Beta")).toBeDefined();
    expect(row("Alpha")).toBeUndefined();
  });
});

describe("the details of a row", () => {
  it("marks an overdue task and names its priority", async () => {
    stored = [task("a", { dueAt: "2020-01-01T08:00:00Z", importance: "critical" }), task("b")];
    await open();
    expect(inRow("Alpha", ".is-overdue").textContent).toContain("Overdue");
    expect(inRow("Alpha", ".rv-row-bar").getAttribute("aria-label")).toBe("Priority: Urgent");
    expect(row("Beta")!.querySelector(".is-overdue")).toBeNull();
  });

  it("opens the linked Jira issue", async () => {
    await open();
    await click(inRow("Alpha", "button.rv-jira"));
    expect(api.openExternalUrl).toHaveBeenCalledWith("https://jira.test/TP-1");
  });

  it("shows the newest review note and its score", async () => {
    reviews = [
      { ...sampleReview, id: "r3", notes: "Still flaky", qualityScore: 2 },
      { ...sampleReview, id: "r2", notes: "Older note", qualityScore: null },
    ];
    await open();
    expect(inRow("Alpha", ".rv-last-note").textContent).toContain("Still flaky");
    expect(inRow("Alpha", ".rv-last-note").textContent).toContain("2/5");
    expect(document.body.textContent).not.toContain("Older note");
  });

  it("asks for the reviews again after a note is saved", async () => {
    await open();
    await openNote("Alpha");
    await typeInto(noteInput(), "Good");
    await click(button("Approve with note"));
    expect(onReviewsChanged).toHaveBeenCalledOnce();
  });
});

describe("undo while other things change", () => {
  const status = () => document.querySelector("[role=status]")!.textContent;
  const approve = (name: string) => click(inRow(name, ".rv-row-actions .is-approve"));
  const rejectWithNote = async (note: string) => {
    await openNote("Alpha");
    await typeInto(noteInput(), note);
    await click(button("Reject with note"));
  };

  it("is not offered once the task has another verdict", async () => {
    await open();
    await approve("Alpha");
    await act(async () => changeTask("a", { verificationStatus: "rejected" }));
    expect(status()).toBe("");
  });

  it("keeps the message of a newer verdict", async () => {
    await open();
    await approve("Alpha");
    let finishUndo = () => {};
    vi.mocked(api.setTaskVerificationStatus).mockImplementationOnce(
      () => new Promise((resolve) => (finishUndo = () => resolve(stored[0]))),
    );
    await click(button("Undo"));
    await approve("Beta");
    await act(async () => finishUndo());
    expect(row("Alpha")).toBeDefined();
    expect(status()).toContain("Approved: Beta");
  });

  it("can be tried again when the review cannot be deleted", async () => {
    vi.mocked(api.deleteReview).mockRejectedValueOnce(new Error("Database is locked"));
    await open();
    await rejectWithNote("Too early");
    await click(button("Undo"));
    expect(api.setTaskVerificationStatus).toHaveBeenCalledTimes(1);
    expect(status()).toContain("Alpha");
    expect(status()).toContain("Database is locked");

    await click(button("Undo"));
    await openNote("Alpha");
    expect(noteInput().value).toBe("Too early");
  });

  it("still works when the review was already deleted in the drawer", async () => {
    vi.mocked(api.deleteReview).mockRejectedValueOnce({ code: "not_found", message: "review r1 was not found" });
    await open();
    await rejectWithNote("Too early");
    await click(button("Undo"));
    expect(row("Alpha")).toBeDefined();
    expect(document.querySelector("[role=alert]")).toBeNull();
  });

  it("does not replace a score that was chosen after the verdict", async () => {
    await open();
    await rejectWithNote("Too early");
    await click(document.querySelector<HTMLElement>("#review-tab-rejected")!);
    await openNote("Alpha");
    await click(button("Score 4 of 5"));
    await click(button("Undo"));
    await click(document.querySelector<HTMLElement>("#review-tab-unverified")!);
    expect(noteInput().value).toBe("");
    expect(button("Score 4 of 5").getAttribute("aria-pressed")).toBe("true");
  });

  it("does not replace a note that was started after the verdict", async () => {
    await open();
    await rejectWithNote("Too early");
    await click(document.querySelector<HTMLElement>("#review-tab-rejected")!);
    await openNote("Alpha");
    await typeInto(noteInput(), "Second thought");
    await click(button("Undo"));
    await click(document.querySelector<HTMLElement>("#review-tab-unverified")!);
    expect(noteInput().value).toBe("Second thought");
  });
});

describe("errors of several tasks", () => {
  it("drops an error once the task has that verdict from elsewhere", async () => {
    vi.mocked(api.setTaskVerificationStatus).mockRejectedValueOnce(new Error("First failure"));
    await open();
    await click(inRow("Alpha", ".rv-row-actions .is-approve"));
    await act(async () => changeTask("a", { verificationStatus: "approved" }));
    expect(document.body.textContent).not.toContain("First failure");
    await click(document.querySelector<HTMLElement>("#review-tab-approved")!);
    expect(row("Alpha")!.textContent).not.toContain("First failure");
  });

  it("shows each error until that task is tried again", async () => {
    vi.mocked(api.setTaskVerificationStatus)
      .mockRejectedValueOnce(new Error("First failure"))
      .mockRejectedValueOnce(new Error("Second failure"));
    await open();
    for (const name of ["Alpha", "Beta", "Gamma"]) await click(inRow(name, ".rv-row-actions .is-approve"));
    expect(row("Alpha")!.textContent).toContain("First failure");
    expect(row("Beta")!.textContent).toContain("Second failure");
  });

  it("names the task of an error whose row is hidden", async () => {
    vi.mocked(api.setTaskVerificationStatus).mockRejectedValueOnce(new Error("First failure"));
    await open();
    await click(inRow("Alpha", ".rv-row-actions .is-approve"));
    await click(document.querySelector<HTMLElement>("#review-tab-approved")!);
    expect(document.querySelector("[role=status]")!.textContent).toMatch(/Alpha.*First failure/);
  });
});

describe("the focus of an open note", () => {
  it("goes to the text when the note is opened, not when its row comes back", async () => {
    await open();
    await openNote("Alpha");
    expect(document.activeElement).toBe(noteInput());
    await click(button("Filters"));
    const search = document.querySelector<HTMLInputElement>("#reviews-filter-drawer input")!;
    search.focus();
    await typeInto(search, "beta");
    expect(noteInput()).toBeNull();
    await typeInto(search, "");
    expect(noteInput()).not.toBeNull();
    expect(document.activeElement).toBe(search);
  });
});
