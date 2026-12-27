import { invoke } from "@tauri-apps/api/core";
import type { FollowUpAction, TaskInstance } from "../tauri";

export type MeetingNoteKind = "one_on_one" | "meeting";

/** A meeting note; a 1:1 is a note with kind `one_on_one` and a person. */
/** An action item, with the status of the task it became (if it did). */
export type MeetingActionItem = FollowUpAction & {
  resultingTaskExecutionStatus?: TaskInstance["executionStatus"] | null;
};

export type MeetingNote = {
  id: string;
  workspaceId: string;
  kind: MeetingNoteKind;
  personId: string | null;
  calendarEventId: string | null;
  title: string;
  heldAt: string;
  agenda: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  actionItemCount: number;
  openActionItemCount: number;
  /** A post-mortem; its sections load with `getPostMortem`. */
  isPostMortem?: boolean;
  hasTranscript?: boolean;
};

export type MeetingNoteSave = {
  workspaceId: string;
  id?: string | null;
  kind: MeetingNoteKind;
  personId?: string | null;
  calendarEventId?: string | null;
  title?: string | null;
  heldAt?: string | null;
  agenda: string;
  notes: string;
};

export type OneOnOneStatus = {
  personId: string;
  cadenceDays: number | null;
  oneOnOneCount: number;
  lastHeldAt: string | null;
  nextDueAt: string | null;
  overdue: boolean;
  openActionItems: number;
};

export function listMeetingNotes(
  workspaceId: string,
  filters: { personId?: string | null; kind?: MeetingNoteKind | null; calendarEventId?: string | null; limit?: number } = {},
) {
  return invoke<MeetingNote[]>("meeting_note_list", {
    input: {
      workspaceId,
      personId: filters.personId ?? null,
      kind: filters.kind ?? null,
      calendarEventId: filters.calendarEventId ?? null,
      limit: filters.limit ?? null,
    },
  });
}

export function getMeetingNote(workspaceId: string, id: string) {
  return invoke<MeetingNote>("meeting_note_get", { input: { workspaceId, id } });
}

export function saveMeetingNote(input: MeetingNoteSave) {
  return invoke<MeetingNote>("meeting_note_save", {
    input: {
      ...input,
      id: input.id ?? null,
      personId: input.personId ?? null,
      calendarEventId: input.calendarEventId ?? null,
      title: input.title ?? null,
      heldAt: input.heldAt ?? null,
    },
  });
}

export function deleteMeetingNote(workspaceId: string, id: string) {
  return invoke<void>("meeting_note_delete", { input: { workspaceId, id } });
}

export function listMeetingActionItems(workspaceId: string, noteId: string) {
  return invoke<MeetingActionItem[]>("meeting_note_action_items", { input: { workspaceId, id: noteId } });
}

/** Open action items from earlier 1:1s with this person. */
export function listOneOnOneOpenItems(workspaceId: string, personId: string) {
  return invoke<FollowUpAction[]>("one_on_one_open_items", { input: { workspaceId, id: personId } });
}

export function oneOnOneOverview(workspaceId: string) {
  return invoke<OneOnOneStatus[]>("one_on_one_overview", { input: { workspaceId } });
}

export function setOneOnOneCadence(workspaceId: string, personId: string, cadenceDays: number | null) {
  return invoke<void>("one_on_one_cadence_set", { input: { workspaceId, personId, cadenceDays } });
}

// ---------------------------------------------------------------------------
// AI analysis of a team member for a 1:1 (the shared Claude Code connection)
// ---------------------------------------------------------------------------

export type DateCheckKind =
  | "completed_before_start"
  | "ready_before_start"
  | "completed_before_ready"
  | "start_before_created"
  | "completed_before_created"
  | "in_future"
  | "instant_completion"
  | "very_long_span"
  | "missing_completion_time"
  | "completion_time_mismatch"
  | "start_time_mismatch"
  | "bulk_closed";

export type AnalysisConfidence = "high" | "medium" | "low";

export type OneOnOneAnalysisResult = {
  summary: string;
  strengths: string[];
  concerns: string[];
  dataIssues: { taskRef: string; issue: string; effectOnScore: string; confidence: AnalysisConfidence }[];
  talkingPoints: string[];
  questions: string[];
  followUps: { title: string; detail: string }[];
  /** Checks TeamBin ran on the stored dates before asking Claude. */
  dateChecks: { taskRef: string; kind: DateCheckKind; detail: string }[];
  taskCount: number;
  tasksSent: number;
  /** What was read; null on analyses stored before this was recorded. */
  coverage?: AnalysisCoverage | null;
};

/** How much of the member's activity an analysis read. */
export type AnalysisCoverage = {
  tasks: number;
  tasksSent: number;
  statusChanges: number;
  dueDateChanges: number;
  reviews: number;
  postponements: number;
  leadNotes: number;
  followUps: number;
  previousOneOnOnes: number;
  dateFindings: number;
};

export type AnalysisStep = "reading" | "asking" | "saving";

/** The step a running analysis is on. */
export type AnalysisProgress = {
  meetingNoteId: string;
  step: AnalysisStep;
  startedAt: string;
  stepStartedAt: string;
  coverage: AnalysisCoverage | null;
};

export type OneOnOneAnalysis = {
  id: string;
  meetingNoteId: string;
  personId: string | null;
  periodStart: string;
  periodEnd: string;
  model: string;
  costUsd: number;
  result: OneOnOneAnalysisResult;
  /** T1, T2, ... to task ids. */
  taskRefs: Record<string, string>;
  createdAt: string;
};

export function runOneOnOneAnalysis(input: {
  workspaceId: string;
  meetingNoteId: string;
  periodStart: string;
  periodEnd: string;
  locale: string;
}) {
  return invoke<OneOnOneAnalysis>("one_on_one_analysis_run", { input });
}

export function listOneOnOneAnalyses(workspaceId: string, meetingNoteId: string) {
  return invoke<OneOnOneAnalysis[]>("one_on_one_analysis_list", { input: { workspaceId, meetingNoteId } });
}

export function deleteOneOnOneAnalysis(workspaceId: string, id: string) {
  return invoke<void>("one_on_one_analysis_delete", { input: { workspaceId, id } });
}

export function cancelOneOnOneAnalysis(workspaceId: string, meetingNoteId: string) {
  return invoke<void>("one_on_one_analysis_cancel", { input: { workspaceId, meetingNoteId } });
}

/** The running analysis' step, or null when none runs for this note. */
export function getOneOnOneAnalysisProgress(workspaceId: string, meetingNoteId: string) {
  return invoke<AnalysisProgress | null>("one_on_one_analysis_progress", { input: { workspaceId, meetingNoteId } });
}
