// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { act, createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Person, Workspace } from "../../lib/tauri";
import { button, click, mount, unmount } from "../../testing";
import { MeetingsView, type MeetingsRequest } from "./MeetingsView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const ALI_LAST = "2026-12-02T09:00:00.000000+00:00";
const SARA_LAST = "2026-12-20T09:00:00.000000+00:00";
const note = (id: string, personId: string, heldAt: string) => ({
  id,
  kind: "one_on_one",
  personId,
  title: "1:1",
  heldAt,
  agenda: "",
  notes: "",
});
const NO_TASKS: [] = [];
const people = [
  { id: "ali", displayName: "Ali Rezaei", teamId: null },
  { id: "sara", displayName: "Sara Nouri", teamId: null },
] as unknown as Person[];

/** Clears the request once it is handled, as the app does. */
function Harness({ initial }: { initial: MeetingsRequest | null }) {
  const [request, setRequest] = useState(initial);
  return createElement(MeetingsView, {
    workspace: { id: "ws", name: "Platform", timezone: "UTC" } as Workspace,
    timezone: "UTC",
    people,
    teams: [],
    myTeamId: null,
    calendarEvents: [],
    taskNames: {},
    tasks: NO_TASKS,
    request,
    onRequestHandled: () => setRequest(null),
    onInspectTask: vi.fn(),
    onTaskCreated: vi.fn(),
  });
}
const open = (initial: MeetingsRequest | null) => mount(createElement(Harness, { initial }));
/** The arguments of the newest brief. */
const brief = () =>
  JSON.stringify(vi.mocked(invoke).mock.calls.filter(([command]) => command === "personal_kpi_analysis").at(-1)?.[1]);

beforeEach(() => {
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (command) =>
      command === "meeting_note_list" ? [note("n2", "sara", SARA_LAST), note("n1", "ali", ALI_LAST)] : [],
    );
});
afterEach(unmount);

describe("the brief of a new 1:1 starts at the previous 1:1", () => {
  it("when it is started from the list", async () => {
    await open(null);
    await click(button("Start 1:1"));
    expect(brief()).toContain(ALI_LAST);
  });

  it("when it is started from a profile, before the notes are loaded", async () => {
    await open({ kind: "person", personId: "ali" });
    expect(brief()).toContain(ALI_LAST);
  });

  it("when another person is chosen in the editor", async () => {
    await open(null);
    await click(button("Start 1:1"));
    const select = [...document.querySelectorAll("select")].find((node) => node.closest("label")?.textContent?.startsWith("With"))!;
    await act(async () => {
      select.value = "sara";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(brief()).toContain(SARA_LAST);
  });
});
