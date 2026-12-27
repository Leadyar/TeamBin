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
