import type { MeetingActionItem } from "./tauri/meetings";
import type { PostMortem, PostMortemSave, PostMortemSections } from "./tauri/postMortems";

/**
 * The post-mortem template: its sections in order, and the rules that read
 * the incident window. Shared by the form, the list and the PDF.
 */

/** Free-text sections, grouped as the form and the PDF show them. */
export const TEXT_SECTION_GROUPS = [
  { key: "incident", sections: ["summary", "impact", "issues"] },
  { key: "response", sections: ["detection", "response"] },
  { key: "analysis", sections: ["rootCauses", "contributingFactors"] },
  { key: "review", sections: ["wentWell", "wentWrong", "lucky"] },
  { key: "learning", sections: ["lessons"] },
] as const;

export type TextSectionKey = (typeof TEXT_SECTION_GROUPS)[number]["sections"][number];

/** Sections a post-mortem needs before it is final. */
export const CORE_SECTIONS: TextSectionKey[] = ["summary", "impact", "rootCauses", "lessons"];

export function emptySections(): PostMortemSections {
  return {
    status: "draft",
    severity: null,
    facilitatorPersonId: null,
    participantIds: [],
    guests: "",
    affected: "",
    startedAt: null,
    detectedAt: null,
    resolvedAt: null,
    summary: "",
    impact: "",
    issues: "",
    timeline: [],
    detection: "",
    response: "",
    rootCauses: "",
    contributingFactors: "",
    wentWell: "",
    wentWrong: "",
    lucky: "",
    documents: [],
    lessons: "",
  };
}

export type PostMortemDraft = PostMortemSections & {
  id: string | null;
  title: string;
  heldAt: string | null;
  calendarEventId: string | null;
  notes: string;
};

export function draftFrom(record: PostMortem): PostMortemDraft {
  const { note, updatedAt: _updatedAt, ...sections } = record;
  return {
    ...emptySections(),
    ...sections,
    id: note.id,
    title: note.title,
    heldAt: note.heldAt,
    calendarEventId: note.calendarEventId,
    notes: note.notes,
  };
}

export function newDraft(heldAt: string): PostMortemDraft {
  return { ...emptySections(), id: null, title: "", heldAt, calendarEventId: null, notes: "" };
}

export function toSave(workspaceId: string, draft: PostMortemDraft): PostMortemSave {
  return {
    ...draft,
    workspaceId,
    title: draft.title.trim(),
    timeline: draft.timeline.filter((entry) => entry.text.trim() !== ""),
    documents: draft.documents.filter((doc) => doc.title.trim() !== "" || doc.url || doc.documentId),
  };
}

function minutesBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.round((end - start) / 60000);
}

export type IncidentWindow = {
  /** Start to detection, calendar minutes. */
  toDetect: number | null;
  /** Detection to resolution. */
  toResolve: number | null;
  /** Start to resolution: how long the incident lasted. */
  duration: number | null;
  /** Times out of order (detected before started, resolved before either). */
  outOfOrder: boolean;
};

export function incidentWindow(sections: Pick<PostMortemSections, "startedAt" | "detectedAt" | "resolvedAt">): IncidentWindow {
  const { startedAt, detectedAt, resolvedAt } = sections;
  const before = (a: string | null, b: string | null) => !!a && !!b && Date.parse(b) < Date.parse(a);
  return {
    toDetect: minutesBetween(startedAt, detectedAt),
    toResolve: minutesBetween(detectedAt, resolvedAt),
    duration: minutesBetween(startedAt, resolvedAt),
    outOfOrder: before(startedAt, detectedAt) || before(detectedAt, resolvedAt) || before(startedAt, resolvedAt),
  };
}

/** Core sections still empty; a final post-mortem should have none. */
export function missingCore(sections: PostMortemSections): TextSectionKey[] {
  return CORE_SECTIONS.filter((key) => sections[key].trim() === "");
}

/** Timeline with dated rows in time order and undated rows after, in entry order. */
export function orderedTimeline(timeline: PostMortemSections["timeline"]): PostMortemSections["timeline"] {
  const dated = timeline.filter((entry) => entry.at).sort((a, b) => Date.parse(a.at ?? "") - Date.parse(b.at ?? ""));
  return [...dated, ...timeline.filter((entry) => !entry.at)];
}

/**
 * Where a post-mortem action stands. Once it became a task, the task decides:
 * its follow-up is closed so the work is not tracked twice.
 */
export function actionState(item: MeetingActionItem) {
  const taskStatus = item.resultingTaskInstanceId ? (item.resultingTaskExecutionStatus ?? null) : null;
  return { taskStatus, done: (taskStatus ?? item.status) === "completed" };
}
