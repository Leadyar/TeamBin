import { describe, expect, it } from "vitest";
import { syncSourceStatus } from "./syncStatus";

const source = { lastSyncedAt: "2026-12-30T08:00:00Z", syncing: false, error: false, overdue: false };

describe("syncSourceStatus", () => {
  it("shows the state that needs attention first", () => {
    expect(syncSourceStatus(source)).toBe("ok");
    expect(syncSourceStatus({ ...source, lastSyncedAt: null })).toBe("never");
    expect(syncSourceStatus({ ...source, lastSyncedAt: null, overdue: true })).toBe("overdue");
    expect(syncSourceStatus({ ...source, overdue: true, error: true })).toBe("error");
    expect(syncSourceStatus({ ...source, error: true, syncing: true })).toBe("syncing");
  });
});
