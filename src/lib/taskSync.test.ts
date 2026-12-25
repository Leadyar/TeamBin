import { getTranslator } from "./i18n";
import { describe, expect, it } from "vitest";
import {
  calculateTasksSyncProgress,
  formatTasksAutoSyncTooltip,
} from "./taskSync";

describe("calculateTasksSyncProgress", () => {
  it("returns zero progress if autoSyncMinutes is <= 0", () => {
    const res = calculateTasksSyncProgress(Date.now(), 0);
    expect(res.percent).toBe(0);
    expect(res.isOverdue).toBe(false);
  });

  it("marks as overdue if no lastSyncMs is provided", () => {
    const res = calculateTasksSyncProgress(null, 15);
    expect(res.percent).toBe(100);
    expect(res.isOverdue).toBe(true);
    expect(res.remainingSec).toBe(0);
  });

  it("calculates correct progress mid-interval", () => {
    const now = 1_000_000;
    // 7.5 minutes elapsed out of 15 minutes = 50%
    const lastSync = now - 7.5 * 60 * 1000;
    const res = calculateTasksSyncProgress(lastSync, 15, now);
    expect(res.percent).toBeCloseTo(50, 1);
    expect(res.isOverdue).toBe(false);
    expect(res.remainingSec).toBeCloseTo(450, 1);
  });

  it("marks as overdue when elapsed exceeds totalSec", () => {
    const now = 1_000_000;
    // 16 minutes elapsed out of 15 minutes
    const lastSync = now - 16 * 60 * 1000;
    const res = calculateTasksSyncProgress(lastSync, 15, now);
    expect(res.percent).toBe(100);
    expect(res.isOverdue).toBe(true);
    expect(res.remainingSec).toBe(0);
  });
});

describe("formatTasksAutoSyncTooltip", () => {
  const t = getTranslator("en");

  it("returns syncing tooltip when isSyncing is true", () => {
    expect(formatTasksAutoSyncTooltip(true, 15, 300, t)).toBe(t(($) => $.integrations.tasksAutoSyncSyncingTooltip));
  });

  it("returns disabled tooltip when autoSyncMinutes is 0", () => {
    expect(formatTasksAutoSyncTooltip(false, 0, 0, t)).toBe(t(($) => $.integrations.tasksAutoSyncDisabled));
  });

  it("formats countdown in english", () => {
    const text = formatTasksAutoSyncTooltip(false, 15, 125, t);
    expect(text).toContain("2m 5s");
    expect(text).toContain("15");
  });
});
