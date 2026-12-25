import { describe, expect, it } from "vitest";
import { mergeSyncSources, type SyncSourceState } from "./syncStatus";

function source(overrides: Partial<SyncSourceState> = {}): SyncSourceState {
  return {
    lastSyncedAt: "2026-12-22T08:00:00Z",
    syncing: false,
    error: false,
    overdue: false,
    manual: false,
    percent: 40,
    ...overrides,
  };
}

describe("mergeSyncSources", () => {
  it("shows the older sync time and the auto-sync that comes next", () => {
    expect(
      mergeSyncSources([
        source({ lastSyncedAt: "2026-12-22T08:24:00Z", percent: 30 }),
        source({ lastSyncedAt: "2026-12-22T08:14:00Z", percent: 70 }),
      ]),
    ).toEqual({ state: "ok", lastSyncedAt: "2026-12-22T08:14:00Z", percent: 70 });
  });

  it("lets the worst state win", () => {
    expect(mergeSyncSources([source({ overdue: true }), source({ error: true })]).state).toBe("error");
    expect(mergeSyncSources([source({ error: true }), source({ syncing: true })]).state).toBe("syncing");
    expect(mergeSyncSources([source(), source({ overdue: true })]).state).toBe("overdue");
  });

  it("reports never synced when either source has not synced yet", () => {
    expect(mergeSyncSources([source(), source({ lastSyncedAt: null })])).toMatchObject({ state: "never", lastSyncedAt: null });
  });

  it("is manual only when every source is manual", () => {
    expect(mergeSyncSources([source({ manual: true, percent: null }), source()]).state).toBe("ok");
    expect(mergeSyncSources([source({ manual: true, percent: null }), source({ manual: true, percent: null })])).toMatchObject({
      state: "manual",
      percent: null,
    });
  });

  it("ignores the progress of a source stopped on an error", () => {
    expect(mergeSyncSources([source({ error: true, percent: 90 }), source({ percent: 20 })]).percent).toBe(20);
  });
});
