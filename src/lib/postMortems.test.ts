import { describe, expect, it } from "vitest";
import { draftFrom, emptySections, incidentWindow, missingCore, newDraft, orderedTimeline, toSave } from "./postMortems";
import type { PostMortem } from "./tauri/postMortems";

describe("post-mortem template", () => {
  it("reads the incident window and flags times out of order", () => {
    expect(
      incidentWindow({ startedAt: "2026-12-09T08:00:00Z", detectedAt: "2026-12-09T08:45:00Z", resolvedAt: "2026-12-09T10:00:00Z" }),
    ).toEqual({ toDetect: 45, toResolve: 75, duration: 120, outOfOrder: false });
    const swapped = incidentWindow({ startedAt: "2026-12-09T08:00:00Z", detectedAt: "2026-12-09T07:00:00Z", resolvedAt: null });
    expect(swapped).toEqual({ toDetect: null, toResolve: null, duration: null, outOfOrder: true });
    expect(incidentWindow({ startedAt: null, detectedAt: null, resolvedAt: null }).outOfOrder).toBe(false);
  });

  it("lists the core sections still empty", () => {
    const sections = { ...emptySections(), summary: "Checkout failed", rootCauses: "  " };
    expect(missingCore(sections)).toEqual(["impact", "rootCauses", "lessons"]);
  });

  it("orders dated timeline rows and keeps undated ones after", () => {
    expect(
      orderedTimeline([
        { at: null, text: "Customer emails" },
        { at: "2026-12-09T09:00:00Z", text: "Rollback" },
        { at: "2026-12-09T08:00:00Z", text: "Alert" },
      ]).map((entry) => entry.text),
    ).toEqual(["Alert", "Rollback", "Customer emails"]);
  });

  it("round-trips a record through a draft and drops empty rows on save", () => {
    const record = {
      ...emptySections(),
      severity: "high",
      timeline: [{ at: null, text: "Alert" }],
      updatedAt: "2026-12-10T10:00:00Z",
      note: { id: "n1", title: "Outage", heldAt: "2026-12-10T10:00:00Z", calendarEventId: null, notes: "extra" },
    } as unknown as PostMortem;
    const draft = draftFrom(record);
    expect(draft).toMatchObject({ id: "n1", title: "Outage", notes: "extra", severity: "high" });
    expect("note" in draft).toBe(false);

    const save = toSave("w", {
      ...newDraft("2026-12-10T10:00:00Z"),
      title: "  Outage ",
      timeline: [{ at: null, text: " " }, { at: null, text: "Alert" }],
      documents: [{ title: "", url: null, documentId: null }, { title: "Runbook", url: null, documentId: null }],
    });
    expect(save.title).toBe("Outage");
    expect(save.timeline).toHaveLength(1);
    expect(save.documents).toHaveLength(1);
    expect(save.workspaceId).toBe("w");
  });
});
