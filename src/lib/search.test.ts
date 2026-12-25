import { describe, expect, it } from "vitest";
import { highlightSegments, jiraSearchJql, matchesAllWords, mergeJiraHits } from "./search";
import type { JiraIssueRecord, TaskJiraLink } from "./tauri/jira";

describe("highlightSegments", () => {
  it("marks every searched word, ignoring case", () => {
    expect(highlightSegments("Payment callback times out", "pay OUT")).toEqual([
      { text: "Pay", match: true },
      { text: "ment callback times ", match: false },
      { text: "out", match: true },
    ]);
  });

  it("treats regex characters literally", () => {
    expect(highlightSegments("Fix (urgent) bug", "(urgent)")).toEqual([
      { text: "Fix ", match: false },
      { text: "(urgent)", match: true },
      { text: " bug", match: false },
    ]);
    expect(highlightSegments("Anything", "  ")).toEqual([{ text: "Anything", match: false }]);
  });
});

describe("jiraSearchJql", () => {
  it("looks up issue keys exactly", () => {
    expect(jiraSearchJql(" snp-1432 ")).toBe('key = "SNP-1432"');
  });

  it("searches summaries with a prefix on the last word", () => {
    expect(jiraSearchJql("payment callb")).toBe('summary ~ "payment callb*" ORDER BY updated DESC');
    expect(jiraSearchJql("fix a")).toBe('summary ~ "fix a" ORDER BY updated DESC');
  });

  it("drops characters Jira rejects", () => {
    expect(jiraSearchJql('check-out "v2" (beta)')).toBe('summary ~ "check out v2 beta*" ORDER BY updated DESC');
    expect(jiraSearchJql("-- !!")).toBeNull();
  });
});

describe("mergeJiraHits", () => {
  const record = (key: string, summary: string): JiraIssueRecord => ({
    id: `local-${key}`,
    connectionId: "c-local",
    jiraIssueId: key,
    issueKey: key,
    projectKey: "SNP",
    summary,
    description: null,
    priority: null,
    status: "To Do",
    issueType: "Task",
    assigneeJiraUserId: null,
    parentIssueKey: null,
    labelsJson: '["backend"]',
    jiraUpdatedAt: null,
    createdAt: "",
    updatedAt: "",
  });
  const link = { issueKey: "snp-2", taskInstanceId: "task-2" } as TaskJiraLink;

  it("puts live results first, adds matching imported issues and links tasks", () => {
    const live = [
      {
        connectionId: "c1",
        issues: [{ ...record("SNP-1", "Payment retries"), assigneeDisplayName: "Reza" }].map((r) => ({
          jiraIssueId: r.jiraIssueId,
          issueKey: r.issueKey,
          projectKey: r.projectKey,
          summary: r.summary,
          status: "In Review",
          issueType: r.issueType,
          assigneeDisplayName: r.assigneeDisplayName,
          parentIssueKey: null,
          jiraUpdatedAt: null,
        })),
      },
    ];
    const hits = mergeJiraHits(
      live,
      [record("SNP-1", "Payment retries"), record("SNP-2", "Payment page"), record("SNP-3", "Search")],
      [link],
      "payment",
    );
    expect(hits.map((h) => [h.issue.issueKey, h.connectionId, h.taskId])).toEqual([
      ["SNP-1", "c1", null],
      ["SNP-2", "c-local", "task-2"],
    ]);
    expect(hits[0].issue.status).toBe("In Review");
    expect(hits[1].issue.labels).toEqual(["backend"]);
  });

  it("matches every word against key and summary", () => {
    expect(matchesAllWords("snp page", "SNP-2", "Payment page")).toBe(true);
    expect(matchesAllWords("snp search page", "SNP-2", "Payment page")).toBe(false);
  });
});
