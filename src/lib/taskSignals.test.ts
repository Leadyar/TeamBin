import { describe, expect, it } from "vitest";
import { buildTaskSignals } from "./taskSignals";
import type { Evidence, Observation, Review } from "./tauri";

const review = (id: string, taskInstanceId: string, outcome: Review["outcome"], createdAt: string): Review => ({
  id, workspaceId: "w", taskInstanceId, reviewerPersonId: null, outcome, qualityScore: null, issueFlag: 0, notes: "n", createdAt,
});
const note = (id: string, taskInstanceId: string | null): Observation => ({
  id, workspaceId: "w", taskInstanceId, authorPersonId: null, subjectPersonId: null, entryKind: "note",
  importance: "medium", resolvedAt: null, title: "t", detail: "d", category: "", createdAt: "2026-01-01",
} as Observation);
const file = (id: string, taskInstanceId: string | null, observationId: string | null): Evidence => ({
  id, workspaceId: "w", taskInstanceId, observationId, evidenceKind: "file", title: null, url: null, textContent: null,
  sha256: null, relativePath: null, originalName: "a.png", mimeType: "image/png", sizeBytes: 1, createdAt: "2026-01-01",
} as Evidence);

describe("buildTaskSignals", () => {
  it("counts reviews, notes and attachments per task, including files on the task's notes", () => {
    const map = buildTaskSignals(
      [review("r1", "t1", "approved", "2026-01-01"), review("r2", "t1", "rejected", "2026-01-03")],
      [note("o1", "t1"), note("o2", null)],
      [file("e1", "t1", null), file("e2", null, "o1"), file("e3", null, "o2")],
    );
    expect(map.get("t1")).toEqual({
      reviewCount: 2,
      latestReviewOutcome: "rejected",
      noteCount: 1,
      attachmentCount: 2,
    });
    expect(map.size).toBe(1);
  });
});
