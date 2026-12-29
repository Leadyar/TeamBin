// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Person } from "../../lib/tauri";
import type { MeetingNote } from "../../lib/tauri/meetings";
import { mount, unmount } from "../../testing";
import { MeetingNoteEditor } from "./MeetingNoteEditor";

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn(),
}));

const analysis = {
  id: "a1",
  meetingNoteId: "n1",
  personId: "p1",
  periodStart: "2026-12-02T00:00:00Z",
  periodEnd: "2026-12-25T00:00:00Z",
  model: "model",
  costUsd: 0.01,
  taskRefs: {},
  createdAt: "2026-12-25T00:00:00Z",
  result: {
    summary: "One task finished on time.",
    strengths: [],
    concerns: [],
    dataIssues: [],
    talkingPoints: ["Onboarding guide", "Walkthrough date"],
    questions: [],
    followUps: [],
    dateChecks: [],
    taskCount: 1,
    tasksSent: 1,
  },
};
const answers: Record<string, unknown> = {
  one_on_one_analysis_list: [analysis],
  one_on_one_analysis_progress: null,
  documents_agent_settings_get: { peopleConsentedAt: "2026-12-01T00:00:00Z" },
};

const person = { id: "p1", displayName: "Ali Rezaei", firstName: "Ali", lastName: "Rezaei" } as unknown as Person;
const note = {
  id: "n1",
  kind: "one_on_one",
  personId: "p1",
  calendarEventId: null,
  title: "1:1 with Ali",
  heldAt: "2026-12-25T10:30:00Z",
  agenda: "My own topic\n",
  notes: "",
  actionItemCount: 0,
  openActionItemCount: 0,
} as unknown as MeetingNote;

const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.getAttribute("aria-label") === name || node.textContent?.trim() === name,
  )!;
const press = (name: string) => act(async () => button(name).click());
const agenda = () => document.querySelector<HTMLTextAreaElement>(".mt-agenda")!.value;

describe("MeetingNoteEditor for a 1:1", () => {
  beforeEach(async () => {
    vi.mocked(invoke).mockReset().mockImplementation(async (command) => {
      if (command in answers) return answers[command];
      throw new Error(`not mocked: ${command}`);
    });
    await mount(
      createElement(MeetingNoteEditor, {
        workspaceId: "w",
        timezone: "UTC",
        people: [person],
        taskNames: {},
        note,
        draft: { kind: "one_on_one", personId: "p1", calendarEventId: null, title: note.title, heldAt: note.heldAt },
        previousOneOnOne: () => null,
        onClose: vi.fn(),
        onSaved: vi.fn(),
        onDeleted: vi.fn(),
      }),
    );
  });
  afterEach(() => unmount());

  it("never starts the AI analysis by itself", async () => {
    await press("AI analysis");
    await press("Preparation");
    await press("Preparation");
    expect(vi.mocked(invoke).mock.calls.map((call) => call[0])).not.toContain("one_on_one_analysis_run");
  });

  it("adds one talking point to the agenda and takes it back out", async () => {
    await press("Add to agenda: Walkthrough date");
    expect(agenda()).toBe("My own topic\n- Walkthrough date\n");
    expect(button("Add to agenda: Walkthrough date").getAttribute("aria-pressed")).toBe("true");
    await press("Add to agenda: Walkthrough date");
    expect(agenda()).toBe("My own topic\n");
  });

  it("hides the preparation panel without unmounting it", async () => {
    await press("Preparation");
    expect(document.querySelector<HTMLElement>(".mt-side")!.hidden).toBe(true);
    expect(document.querySelector(".mt-ai-result")).not.toBeNull();
  });
});
