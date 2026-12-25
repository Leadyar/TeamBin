import { invoke } from "@tauri-apps/api/core";

/** A competency scored in every 1:1. Built-in ones take their text from the language files. */
export type Competency = {
  id: string;
  workspaceId: string;
  builtinKey: string | null;
  /** The lead's own wording; `null` uses the built-in text. */
  name: string | null;
  definition: string | null;
  /** What a score of 1-3, 4-6, 7-8 and 9-10 looks like. */
  bandLow: string | null;
  bandMid: string | null;
  bandGood: string | null;
  bandTop: string | null;
  enabled: boolean;
  position: number;
  archivedAt: string | null;
  updatedAt: string;
};

export type CompetencySave = {
  workspaceId: string;
  /** Omit to add a competency. */
  id?: string | null;
  name?: string | null;
  definition?: string | null;
  bandLow?: string | null;
  bandMid?: string | null;
  bandGood?: string | null;
  bandTop?: string | null;
  enabled: boolean;
};

export type CompetencyScore = {
  meetingNoteId: string;
  competencyId: string;
  selfScore: number | null;
  leadScore: number | null;
  note: string;
  updatedAt: string;
};

export type OneOnOneScores = {
  scores: CompetencyScore[];
  /** The person's most recent earlier 1:1 with scores. */
  previousNoteId: string | null;
  previousHeldAt: string | null;
  previous: CompetencyScore[];
};

export function listCompetencies(workspaceId: string): Promise<Competency[]> {
  return invoke<Competency[]>("competency_list", { input: { workspaceId } });
}

export function saveCompetency(input: CompetencySave): Promise<Competency> {
  return invoke<Competency>("competency_save", { input });
}

export function reorderCompetencies(workspaceId: string, ids: string[]): Promise<void> {
  return invoke<void>("competency_reorder", { input: { workspaceId, ids } });
}

/** Hides it from new 1:1s; earlier scores stay. */
export function archiveCompetency(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("competency_archive", { input: { workspaceId, id } });
}

export function resetCompetencies(workspaceId: string): Promise<Competency[]> {
  return invoke<Competency[]>("competency_reset_defaults", { input: { workspaceId } });
}

export function getOneOnOneScores(workspaceId: string, meetingNoteId: string): Promise<OneOnOneScores> {
  return invoke<OneOnOneScores>("one_on_one_scores_get", { input: { workspaceId, id: meetingNoteId } });
}

/** Saves one competency's scores; clearing both scores and the note removes the row. */
export function saveOneOnOneScore(input: {
  workspaceId: string;
  meetingNoteId: string;
  competencyId: string;
  selfScore: number | null;
  leadScore: number | null;
  note: string;
}): Promise<CompetencyScore | null> {
  return invoke<CompetencyScore | null>("one_on_one_score_save", { input });
}
