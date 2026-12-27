import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getTranslator } from "../../lib/i18n";
import type { TaskStageTimes, TimeRepairPreview } from "../../lib/tauri/jira";
import { TimeRepairReport } from "./JiraTimeRepair";

const times = (minutes: Array<number | null>): TaskStageTimes => ({
  startAt: null,
  completedAt: null,
  waiting: minutes[0],
  development: minutes[1],
  testing: minutes[2],
  release: minutes[3],
});

const preview: TimeRepairPreview = {
  id: "repair-1",
  checkedCount: 12,
  stages: [
    { stage: "waiting", medianBefore: 5, measuredBefore: 4, medianAfter: 1080, measuredAfter: 9 },
    { stage: "development", medianBefore: 540, measuredBefore: 9, medianAfter: 540, measuredAfter: 9 },
    { stage: "testing", medianBefore: null, measuredBefore: 0, medianAfter: 540, measuredAfter: 7 },
    { stage: "release", medianBefore: 5, measuredBefore: 9, medianAfter: null, measuredAfter: 0 },
  ],
  tasks: [
    {
      taskId: "t-1",
      name: "Rotate API keys",
      issueKey: "OPS-1",
      before: times([null, 540, null, 5]),
      after: times([1080, 540, 540, null]),
      hasConflict: true,
    },
  ],
  needsSyncKeys: ["OPS-7"],
  unavailableKeys: [],
};

const render = (value: TimeRepairPreview, skipped: string[] = []) =>
  renderToStaticMarkup(
    createElement(TimeRepairReport, {
      preview: value,
      skipped: new Set(skipped),
      onToggle: () => {},
      t: getTranslator("en"),
      dayMinutes: 540,
    }),
  );

describe("TimeRepairReport", () => {
  it("shows the old and the new time of every changed stage", () => {
    const markup = render(preview);
    expect(markup).toContain("1 of 12 checked tasks has times to correct.");
    // Waiting was not measured and is two working days now.
    expect(markup).toContain("<td><del>Not measured</del> <span>2 working days</span></td>");
    // Development did not change, so it is shown once.
    expect(markup).toContain("<td><span>1 working day</span></td>");
    expect(markup).toContain('<span class="is-empty">Not measured</span>');
    expect(markup).toContain("A time recorded in TeamBin disagrees with Jira and stays.");
    expect(markup).toContain("OPS-7");
  });

  it("marks the tasks that were unticked", () => {
    expect(render(preview)).toContain("checked");
    const markup = render(preview, ["t-1"]);
    expect(markup).toContain("is-skipped");
    expect(markup).not.toContain('checked=""');
  });

  it("says when nothing needs a repair", () => {
    const markup = render({ ...preview, tasks: [], needsSyncKeys: [] });
    expect(markup).toContain("No invented times were found in 12 tasks.");
    expect(markup).not.toContain("<table");
  });
});
