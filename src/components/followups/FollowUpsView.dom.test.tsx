// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../lib/tauri";
import type { FlaggedBlockerItem, FollowUpActionItem, FollowUpsOverview } from "../../lib/tauri";
import { button, click, mount, press, type as typeInto, unmount } from "../../testing";
import { FollowUpsView, type FollowUpsViewProps } from "./FollowUpsView";

vi.mock("../../lib/tauri", async (original) => ({
  ...(await original<typeof import("../../lib/tauri")>()),
  getFollowUpsOverview: vi.fn(),
  setFollowUpActionStatus: vi.fn(),
  createFollowUpAction: vi.fn(),
  deleteFollowUpAction: vi.fn(),
  resolveFlaggedBlocker: vi.fn(),
}));

function followUp(id: string, title: string, over: Partial<FollowUpActionItem> = {}): FollowUpActionItem {
  return {
    id,
    workspaceId: "w1",
    taskInstanceId: null,
    title,
    description: "",
    ownerType: "self",
    assigneePersonId: null,
    dueAt: "2099-01-01T08:00:00Z",
    status: "open",
    priority: "medium",
    resolutionNotes: null,
    createdAt: "2026-06-01T08:00:00Z",
    updatedAt: "2026-06-01T08:00:00Z",
    ...over,
  } as FollowUpActionItem;
}

let stored: FollowUpsOverview;

const open = (over: Partial<FollowUpsViewProps> = {}) =>
  mount(
    createElement(FollowUpsView, {
      workspaceId: "w1",
      workspaceTimezone: "UTC",
      people: [],
      tasks: [],
      onSelectTask: vi.fn(),
      ...over,
    }),
  );

const row = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(".fu-row")].find((node) => node.textContent?.includes(name));
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const titleInput = () => document.querySelector<HTMLTextAreaElement>(".followup-composer-title")!;
/** Tauri rejects with a plain object, not with an Error. */
const locked = { code: "internal", message: "Database is locked" };

beforeEach(() => {
  vi.clearAllMocks();
  stored = {
    followUpActions: [followUp("a", "Alpha"), followUp("b", "Beta"), followUp("c", "Gamma")],
    flaggedBlockers: [],
    updates: [],
  };
  vi.mocked(api.getFollowUpsOverview).mockImplementation(async () => structuredClone(stored));
  vi.mocked(api.setFollowUpActionStatus).mockImplementation(async (_workspace, id, status, notes) => {
    const item = stored.followUpActions.find((entry) => entry.id === id)!;
    Object.assign(item, { status, resolutionNotes: notes || item.resolutionNotes });
    return item;
  });
});
afterEach(unmount);

describe("a follow-up dialog", () => {
  const backdrop = () =>
    act(async () => {
      document
        .querySelector(".followups-modal-backdrop")!
        .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });

  it("asks before it throws away typed text", async () => {
    await open();
    await click(button("New follow-up"));
    await typeInto(titleInput(), "Call the bank");
    await backdrop();
    expect(titleInput().value).toBe("Call the bank");
    await click(button("Keep editing"));
    await press(titleInput(), "Escape");
    await click(button("Discard"));
    expect(dialog()).toBeNull();
  });

  it("goes back to the field after Keep editing", async () => {
    await open();
    await click(button("New follow-up"));
    titleInput().focus();
    await typeInto(titleInput(), "Call the bank");
    await press(titleInput(), "Escape");
    await click(button("Keep editing"));
    expect(document.activeElement).toBe(titleInput());
  });

  it("leaves Escape to a layer that is open above it", async () => {
    await open();
    await click(button("New follow-up"));
    const layer = document.body.appendChild(document.createElement("div"));
    layer.setAttribute("aria-modal", "true");
    await press(titleInput(), "Escape");
    expect(dialog()).not.toBeNull();
    layer.remove();
    await press(titleInput(), "Escape");
    expect(dialog()).toBeNull();
  });

  it("asks also after a change that is not typed, and on the close button", async () => {
    await open();
    await click(button("New follow-up"));
    await click(button("Urgent"));
    await click(dialog()!.querySelector<HTMLElement>(".modal-close-btn")!);
    expect(button("Discard")).toBeDefined();
  });

  it("takes the focus when it has no field", async () => {
    await open();
    const menu = row("Alpha")!.querySelector<HTMLElement>(".fu-menu-wrap button")!;
    menu.focus();
    await click(menu);
    await click(button("Delete"));
    expect(dialog()!.contains(document.activeElement)).toBe(true);
  });

  it("closes at once when nothing was typed, and returns the focus", async () => {
    await open();
    button("New follow-up").focus();
    await click(button("New follow-up"));
    titleInput().focus();
    await backdrop();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button("New follow-up"));
  });

  it("shows a readable error of the backend and keeps the text", async () => {
    vi.mocked(api.createFollowUpAction).mockRejectedValueOnce(locked);
    await open();
    await click(button("New follow-up"));
    await typeInto(titleInput(), "Call the bank");
    await click(button("Save"));
    expect(dialog()!.querySelector("[role=alert]")!.textContent).toBe("Database is locked");
    expect(titleInput().value).toBe("Call the bank");
  });
});

describe("loading the page", () => {
  it("tells that the load failed instead of showing an empty list, and tries again", async () => {
    vi.mocked(api.getFollowUpsOverview).mockRejectedValueOnce(locked);
    await open();
    const panel = document.getElementById("followups-main-panel")!;
    expect(panel.textContent).toContain("Database is locked");
    expect(panel.textContent).not.toContain("No active");
    expect(document.querySelector(".task-board-stage-count")).toBeNull();
    await click(button("Try again"));
    expect(row("Alpha")).toBeDefined();
  });

  it("keeps the list when a later load fails", async () => {
    await open();
    await open({ isTaskOpen: true });
    vi.mocked(api.getFollowUpsOverview).mockRejectedValueOnce(locked);
    await open({ isTaskOpen: false });
    expect(row("Alpha")).toBeDefined();
    expect(document.querySelector("[role=status]")!.textContent).toContain("Database is locked");
  });

  it("loads when it opens behind the task drawer", async () => {
    await open({ isTaskOpen: true });
    expect(row("Alpha")).toBeDefined();
  });

  it("loads again when the task drawer closes", async () => {
    await open({ isTaskOpen: false });
    await open({ isTaskOpen: true });
    stored.followUpActions.push(followUp("d", "Delta"));
    await open({ isTaskOpen: false });
    expect(row("Delta")).toBeDefined();
  });

  it("ignores an older load that arrives last", async () => {
    let finishOld = () => {};
    vi.mocked(api.getFollowUpsOverview).mockImplementationOnce(
      () => new Promise((resolve) => (finishOld = () => resolve({ followUpActions: [], flaggedBlockers: [], updates: [] }))),
    );
    await open({ isTaskOpen: false });
    await open({ isTaskOpen: true });
    await open({ isTaskOpen: false });
    await act(async () => finishOld());
    expect(row("Alpha")).toBeDefined();
  });
});

describe("the status of a follow-up", () => {
  const status = () => document.querySelector("[role=status]")!.textContent;
  const start = (name: string) => row(name)!.querySelector<HTMLElement>(".fu-btn")!;
  const menuItem = async (name: string, label: string) => {
    await click(row(name)!.querySelector<HTMLElement>(".fu-menu-wrap button")!);
    await click(button(label));
  };
  const complete = async (name: string, notes: string) => {
    const opener = row(name)!.querySelector<HTMLElement>(".fu-btn.is-primary")!;
    opener.focus();
    await click(opener);
    const field = dialog()!.querySelector("textarea")!;
    field.focus();
    if (notes) await typeInto(field, notes);
    await click(dialog()!.querySelector<HTMLElement>(".btn-primary")!);
  };

  it("is saved once when the button is clicked twice", async () => {
    let finish = () => {};
    vi.mocked(api.setFollowUpActionStatus).mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve(stored.followUpActions[0]))),
    );
    await open();
    await click(start("Alpha"));
    await click(start("Alpha"));
    expect(api.setFollowUpActionStatus).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it("names the follow-up whose change failed", async () => {
    vi.mocked(api.setFollowUpActionStatus).mockRejectedValueOnce(locked);
    await open();
    await click(start("Beta"));
    expect(status()).toMatch(/Beta.*Database is locked/);
  });

  it("can be undone after a cancel", async () => {
    await open();
    await menuItem("Alpha", "Cancel follow-up");
    expect(row("Alpha")).toBeUndefined();
    expect(status()).toContain("Cancelled: Alpha");
    await click(button("Undo"));
    expect(api.setFollowUpActionStatus).toHaveBeenLastCalledWith("w1", "a", "open");
    expect(row("Alpha")).toBeDefined();
    expect(status()).toBe("");
  });

  it("can be completed without a summary, then the focus moves to the next row", async () => {
    await open();
    await complete("Alpha", "");
    expect(row("Alpha")).toBeUndefined();
    expect(status()).toContain("Completed: Alpha");
    expect(document.activeElement).toBe(row("Beta")!.querySelector(".fu-btn.is-primary"));
  });

  it("gives the summary back when a completed follow-up is undone and completed again", async () => {
    await open();
    await complete("Alpha", "They paid");
    await click(button("Undo"));
    await click(row("Alpha")!.querySelector<HTMLElement>(".fu-btn.is-primary")!);
    expect(dialog()!.querySelector("textarea")!.value).toBe("They paid");
  });
});

describe("deleting a follow-up", () => {
  it("shows an error in the dialog", async () => {
    vi.mocked(api.deleteFollowUpAction).mockRejectedValueOnce(locked);
    await open();
    await click(row("Alpha")!.querySelector<HTMLElement>(".fu-menu-wrap button")!);
    await click(button("Delete"));
    await click(dialog()!.querySelector<HTMLElement>(".btn-danger-solid")!);
    expect(dialog()!.querySelector("[role=alert]")!.textContent).toBe("Database is locked");
  });
});

describe("filters of the follow-ups page", () => {
  const blocker = {
    id: "x",
    itemKind: "problem_note",
    taskInstanceId: "t1",
    taskTitle: "Checkout",
    notes: "Gateway is down",
    importance: "high",
    taskImportance: "high",
    linkedFollowUpCount: 1,
    createdAt: "2026-06-01T08:00:00Z",
    resolvedAt: null,
    resolutionNotes: null,
  } as unknown as FlaggedBlockerItem;
  const filterButton = () => document.querySelector<HTMLElement>("[aria-controls=followups-filter-drawer]")!;
  const drawer = () => document.getElementById("followups-filter-drawer");
  const tab = (id: string) => document.getElementById(`followups-tab-${id}`)!;
  const choose = (value: string) =>
    act(async () => {
      const select = [...drawer()!.querySelectorAll("select")].find((node) =>
        [...node.options].some((option) => option.value === value),
      )!;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

  it("closes the filters while one is active, and tells how much is shown", async () => {
    await open();
    await click(filterButton());
    await typeInto(drawer()!.querySelector("input")!, "Alp");
    await click(filterButton());
    expect(drawer()).toBeNull();
    expect(filterButton().getAttribute("aria-label")).toContain("Showing 1 of 3");
  });

  it("does not apply a filter in a tab that does not offer it", async () => {
    stored.followUpActions.push(followUp("d", "Delta", { status: "completed" }));
    await open();
    await click(filterButton());
    await choose("overdue");
    expect(row("Alpha")).toBeUndefined();
    await click(tab("archive"));
    expect(row("Delta")).toBeDefined();
  });

  it("keeps the blockers and the view when the board is used", async () => {
    stored.flaggedBlockers = [blocker];
    await open();
    await click(document.querySelector<HTMLElement>(".fu-view-switch button:last-child")!);
    expect(document.querySelector(".followups-kanban-board")).not.toBeNull();
    expect(row("Gateway is down")).toBeDefined();
    await click(tab("blockers"));
    await click(tab("all"));
    expect(document.querySelector(".followups-kanban-board")).not.toBeNull();
  });

  it("opens the archive for a blocker whose follow-ups are all closed", async () => {
    stored.flaggedBlockers = [blocker];
    stored.followUpActions = [followUp("d", "Delta", { status: "completed", taskInstanceId: "t1" })];
    await open();
    await click(button("1 follow-up"));
    expect(tab("archive").getAttribute("aria-selected")).toBe("true");
    expect(row("Delta")).toBeDefined();
  });

  it("marks a follow-up as overdue while the page stays open", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date("2026-06-10T08:00:00Z") });
    try {
      stored.followUpActions = [followUp("a", "Alpha", { dueAt: "2026-06-10T08:01:30Z" })];
      await open();
      expect(row("Alpha")!.querySelector(".is-overdue")).toBeNull();
      await act(async () => vi.advanceTimersByTime(120_000));
      expect(row("Alpha")!.querySelector(".is-overdue")).not.toBeNull();
    } finally {
      await unmount();
      vi.useRealTimers();
    }
  });
});
