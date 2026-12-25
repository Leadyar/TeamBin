/** Helpers for the combined task and Jira search. */
import type { JiraIssuePreview, JiraIssueRecord, TaskJiraLink } from "./tauri/jira";

export type TextSegment = { text: string; match: boolean };

/** Splits `text` into plain and matching parts, for highlighting every searched word. */
export function highlightSegments(text: string, query: string): TextSegment[] {
  const words = query
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (words.length === 0 || !text) return [{ text, match: false }];
  const pattern = new RegExp(`(${words.join("|")})`, "gi");
  return text
    .split(pattern)
    .filter((part) => part.length > 0)
    .map((part) => ({ text: part, match: words.some((w) => new RegExp(`^${w}$`, "i").test(part)) }));
}

/** True when every word of `query` appears in one of the fields. */
export function matchesAllWords(query: string, ...fields: (string | null | undefined)[]): boolean {
  const haystack = fields.filter(Boolean).join(" ").toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

const ISSUE_KEY = /^[a-z][a-z0-9_]*-\d+$/i;

export function isJiraIssueKey(term: string): boolean {
  return ISSUE_KEY.test(term.trim());
}

/**
 * JQL for what the user typed: an exact key lookup for `ABC-12`, otherwise a
 * summary search where the last word may still be half typed.
 */
export function jiraSearchJql(term: string): string | null {
  const trimmed = term.trim();
  if (isJiraIssueKey(trimmed)) return `key = "${trimmed.toUpperCase()}"`;
  // Lucene reserved characters make Jira reject the query; they add nothing to a search.
  const words = trimmed
    .replace(/[+\-&|!(){}[\]^~*?\\:"/]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return null;
  const last = words[words.length - 1];
  const text = last.length >= 2 ? `${words.join(" ")}*` : words.join(" ");
  return `summary ~ "${text}" ORDER BY updated DESC`;
}

/** A Jira issue in the search, from the server or from issues already imported. */
export type JiraSearchHit = {
  connectionId: string;
  issue: JiraIssuePreview;
  /** Task already linked to this issue, if any. */
  taskId: string | null;
};

export function issuePreviewFromRecord(record: JiraIssueRecord): JiraIssuePreview {
  let labels: string[] = [];
  try {
    const parsed: unknown = record.labelsJson ? JSON.parse(record.labelsJson) : [];
    if (Array.isArray(parsed)) labels = parsed.filter((l): l is string => typeof l === "string");
  } catch {
    labels = [];
  }
  return {
    jiraIssueId: record.jiraIssueId,
    issueKey: record.issueKey,
    projectKey: record.projectKey,
    summary: record.summary,
    status: record.status,
    issueType: record.issueType,
    assigneeDisplayName: null,
    parentIssueKey: record.parentIssueKey,
    labels,
    jiraUpdatedAt: record.jiraUpdatedAt,
  };
}

/**
 * Live results first (they are fresher), then imported issues that match but the
 * server did not return; one entry per issue key, each with its linked task.
 */
export function mergeJiraHits(
  live: { connectionId: string; issues: JiraIssuePreview[] }[],
  imported: JiraIssueRecord[],
  links: TaskJiraLink[],
  query: string,
  limit = 30,
): JiraSearchHit[] {
  const taskByKey = new Map<string, string>();
  for (const link of links) taskByKey.set(link.issueKey.toUpperCase(), link.taskInstanceId);
  const seen = new Set<string>();
  const hits: JiraSearchHit[] = [];
  const add = (connectionId: string, issue: JiraIssuePreview) => {
    const key = issue.issueKey.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ connectionId, issue, taskId: taskByKey.get(key) ?? null });
  };
  for (const batch of live) for (const issue of batch.issues) add(batch.connectionId, issue);
  if (query.trim()) {
    for (const record of imported) {
      if (matchesAllWords(query, record.issueKey, record.summary))
        add(record.connectionId, issuePreviewFromRecord(record));
    }
  }
  return hits.slice(0, limit);
}
