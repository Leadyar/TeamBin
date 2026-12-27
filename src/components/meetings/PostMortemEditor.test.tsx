// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../lib/i18n";
import * as api from "../../lib/tauri";
import * as meetings from "../../lib/tauri/meetings";
import type { PostMortem } from "../../lib/tauri/postMortems";
import { emptySections } from "../../lib/postMortems";
import { PostMortemEditor } from "./PostMortemEditor";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (command: string) => (command === "meeting_transcript_get" ? "[00:00:01] We lost checkout." : [])), convertFileSrc: (path: string) => path, Channel: class {} }));
vi.mock("../../lib/tauri", async (original) => ({
  ...(await original<typeof api>()),
  createFollowUpAction: vi.fn(),
  setFollowUpActionStatus: vi.fn(),
}));
vi.mock("../../lib/tauri/meetings", async (original) => ({
  ...(await original<typeof meetings>()),
  listMeetingActionItems: vi.fn(),
}));

const record = { ...emptySections(), updatedAt: "", note: { id: "n1", title: "Checkout outage", heldAt: "2026-12-10T10:00:00Z", notes: "" } } as unknown as PostMortem;
const item = (patch: Partial<meetings.MeetingActionItem>) =>
  ({
    id: "a1",
    title: "Canary stage",
    description: "Action item from Checkout outage",
    status: "open",
    priority: "high",
    assigneePersonId: "p1",
    dueAt: "2026-12-20T17:00:00Z",
    ...patch,
  }) as meetings.MeetingActionItem;

let root: Root;
const props = { onTaskCreated: vi.fn(), onOpenTask: vi.fn() };
const button = (text: string) => [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === text)!;

async function open(items: meetings.MeetingActionItem[]) {
  vi.mocked(meetings.listMeetingActionItems).mockResolvedValue(items);
  await act(async () =>
    root.render(
      createElement(
        I18nProvider,
        null,
        createElement(PostMortemEditor, { workspaceId: "ws", timezone: "UTC", people: [], teams: [], record, tasks: [], onClose: vi.fn(), onSaved: vi.fn(), onDeleted: vi.fn(), ...props }),
      ),
    ),
  );
  await act(async () => document.getElementById("pm-tab-follow")!.click());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("teambin.locale", "en");
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("post-mortem actions", () => {
  it("makes a follow-up a task with its owner, due date and priority", async () => {
    await open([item({})]);
    await act(async () => button("Make a task").click());
    expect(api.setFollowUpActionStatus).toHaveBeenCalledWith("ws", "a1", "completed", null, {
      title: "Canary stage",
      description: "Action item from Checkout outage",
      importance: "high",
      dueAt: "2026-12-20T17:00:00Z",
      assigneePersonId: "p1",
    });
    expect(props.onTaskCreated).toHaveBeenCalledOnce();
  });

  it("opens the task of an action and leaves its state to the task", async () => {
    await open([item({ status: "completed", resultingTaskInstanceId: "t1", resultingTaskExecutionStatus: "in_progress" })]);
    expect(document.querySelector(".mt-item.is-completed")).toBeNull();
    expect(document.querySelector("button.mt-item-check")).toBeNull();
    await act(async () => button("Task: In progress").click());
    expect(props.onOpenTask).toHaveBeenCalledWith("t1");
  });

  it("adds a new action as a task when asked", async () => {
    vi.mocked(api.createFollowUpAction).mockResolvedValue(item({ id: "new", title: "Alert rule", priority: "medium" }));
    await open([]);
    const setValue = (node: HTMLInputElement | HTMLSelectElement, value: string) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")!.set!.call(node, value);
      node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    };
    await act(async () => setValue(document.querySelector<HTMLSelectElement>('select[aria-label="Track as"]')!, "task"));
    await act(async () => setValue(document.querySelector<HTMLInputElement>('.mt-item-add input[aria-label="Add an action item"]')!, "Alert rule"));
    await act(async () => button("Add").click());
    expect(api.createFollowUpAction).toHaveBeenCalledWith(expect.objectContaining({ title: "Alert rule", meetingNoteId: "n1" }));
    expect(api.setFollowUpActionStatus).toHaveBeenCalledWith("ws", "new", "completed", null, expect.objectContaining({ title: "Alert rule" }));
  });
});

describe("the transcript of a post-mortem", () => {
  it("has its own tab and stays mounted behind the others", async () => {
    await open([]);
    const section = () => document.querySelector(".mt-transcript")!;
    expect(section().closest("[hidden]")).not.toBeNull();
    await act(async () => document.getElementById("pm-tab-transcript")!.click());
    expect(section().closest("[hidden]")).toBeNull();
    expect(section().textContent).toContain("We lost checkout.");
  });
});
