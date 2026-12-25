import { describe, expect, it } from "vitest";
import { getTranslator } from "./i18n";
import type { MeetingActionItem } from "./tauri/meetings";
import type { PostMortem } from "./tauri/postMortems";
import { buildPostMortemPdf, pdfLines } from "./postMortemPdf";
import { emptySections } from "./postMortems";

const record = (patch: Partial<PostMortem> = {}): PostMortem =>
  ({
    ...emptySections(),
    status: "final",
    severity: "high",
    facilitatorPersonId: "p1",
    participantIds: ["p1", "p2"],
    startedAt: "2026-12-09T08:00:00Z",
    detectedAt: "2026-12-09T08:14:00Z",
    resolvedAt: "2026-12-09T09:32:00Z",
    summary: "Checkout failed.",
    rootCauses: "No staged rollout.\n- Config skips canary",
    timeline: [
      { at: "2026-12-09T08:20:00Z", text: "Rolled back" },
      { at: null, text: "Customer emails" },
      { at: "2026-12-09T08:14:00Z", text: "Alert fired" },
    ],
    documents: [{ title: "", url: "https://grafana.example.com", documentId: null }],
    updatedAt: "2026-12-10T10:00:00Z",
    note: { id: "n1", title: "Checkout outage", heldAt: "2026-12-10T10:00:00Z", notes: "", calendarEventId: null },
    ...patch,
  }) as PostMortem;

const items = [
  { title: "Staged rollout", assigneePersonId: "p2", dueAt: "2026-12-20T17:00:00Z", status: "open" },
  { title: "Retry alert", assigneePersonId: null, dueAt: "2026-12-15T17:00:00Z", status: "completed" },
] as MeetingActionItem[];

const names: Record<string, string> = { p1: "Sara", p2: "Reza" };
const input = (value: PostMortem) => ({
  record: value,
  items,
  formatDate: (iso: string) => iso.slice(0, 16),
  personName: (id: string | null) => (id ? names[id] ?? "" : "Me"),
});

describe("pdfLines", () => {
  it("drops blank lines and marks bullets", () => {
    expect(pdfLines("First\n\n- one\n* two\n  • three\n")).toEqual([
      { text: "First", bullet: false },
      { text: "one", bullet: true },
      { text: "two", bullet: true },
      { text: "three", bullet: true },
    ]);
  });
});

describe("buildPostMortemPdf", () => {
  it("translates the cover, window and sections", () => {
    const pdf = buildPostMortemPdf(getTranslator("en"), "en", input(record()));
    expect(pdf.dir).toBe("ltr");
    expect(pdf.cover.title).toBe("Checkout outage");
    expect(pdf.cover.status).toBe("Final");
    expect(pdf.cover.severity).toEqual({ label: "High", level: "high" });
    expect(pdf.cover.meta.find((row) => row.label === "Participants")?.value).toBe("Sara and Reza");
    expect(pdf.cover.stats.map((stat) => stat.label)).toEqual(["Time to detect", "Time to resolve", "Duration", "Action items"]);
    expect(pdf.cover.stats[0].value).toContain("14");
    const analysis = pdf.groups.find((group) => group.title === "Analysis");
    expect(analysis?.entries[0]).toEqual({
      label: "Root causes",
      lines: [
        { text: "No staged rollout.", bullet: false },
        { text: "Config skips canary", bullet: true },
      ],
    });
    // Empty sections still appear, so the reader sees what was not covered.
    expect(pdf.groups.flatMap((group) => group.entries)).toHaveLength(11);
  });

  it("orders the timeline, labels documents and lists actions", () => {
    const pdf = buildPostMortemPdf(getTranslator("en"), "en", input(record()));
    expect(pdf.timeline.rows.map((row) => row.text)).toEqual(["Alert fired", "Rolled back", "Customer emails"]);
    expect(pdf.documents.rows[0]).toEqual({
      title: "https://grafana.example.com",
      url: "https://grafana.example.com",
      note: "",
      documentId: null,
    });
    expect(pdf.actions.rows.map((row) => [row.owner, row.done])).toEqual([
      ["Reza", false],
      ["Me", true],
    ]);
    expect(pdf.notes).toBeNull();
  });

  it("hides window stats when the times are out of order", () => {
    const pdf = buildPostMortemPdf(getTranslator("en"), "en", input(record({ resolvedAt: "2026-12-09T07:00:00Z" })));
    expect(pdf.cover.stats.map((stat) => stat.label)).toEqual(["Action items"]);
  });

  it("uses Persian digits and right-to-left in Persian", () => {
    const pdf = buildPostMortemPdf(getTranslator("fa"), "fa", input(record({ severity: null })));
    expect(pdf.dir).toBe("rtl");
    expect(pdf.cover.severity).toBeNull();
    expect(pdf.cover.stats.at(-1)?.value).toBe("۲");
    expect(pdf.numbering).toBe("۱");
  });

  it("shows an action that became a task with the task's status", () => {
    const base = { assigneePersonId: null, dueAt: "2026-12-20T17:00:00Z", status: "completed", resultingTaskInstanceId: "t1" };
    const actions = [
      { ...base, title: "Canary stage", resultingTaskExecutionStatus: "in_progress" },
      { ...base, title: "Alert rule", resultingTaskExecutionStatus: "completed" },
    ] as MeetingActionItem[];
    const pdf = buildPostMortemPdf(getTranslator("en"), "en", { ...input(record()), items: actions });
    expect(pdf.actions.rows.map((row) => [row.done, row.status])).toEqual([
      [false, "In progress"],
      [true, "Done"],
    ]);
  });
});
