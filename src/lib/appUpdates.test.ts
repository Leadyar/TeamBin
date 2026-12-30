import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ version: vi.fn(), check: vi.fn(), install: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: mocks.version }));
vi.mock("./tauri/updates", () => ({ checkUpdate: mocks.check, installUpdate: mocks.install }));

const update = { version: "0.3.0", notes: "- New", url: "https://github.com/Leadyar/TeamBin/releases" };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A fresh module per test, as after a start of the app. */
async function start(isBusy = () => false) {
  vi.resetModules();
  const updates = await import("./appUpdates");
  const stop = updates.startUpdateChecks(isBusy);
  await flush();
  stop();
  return { updates, read: updates.getAppUpdates };
}

const saved = new Map<string, string>();
vi.stubGlobal("window", globalThis);
vi.stubGlobal("localStorage", {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
});

beforeEach(() => {
  saved.clear();
  vi.resetAllMocks();
  mocks.version.mockResolvedValue("0.2.0");
  mocks.check.mockResolvedValue(update);
});

describe("app updates", () => {
  it("follows releases, or pre-releases when the app itself is one", async () => {
    await start();
    expect(mocks.check).toHaveBeenLastCalledWith("stable");
    mocks.version.mockResolvedValue("0.2.0-beta.1");
    await start();
    expect(mocks.check).toHaveBeenLastCalledWith("prerelease");
    saved.set("teambin.updateChannel", "stable");
    await start();
    expect(mocks.check).toHaveBeenLastCalledWith("stable");
  });

  it("does not contact GitHub when automatic checks are off", async () => {
    saved.set("teambin.updateAutomatic", "off");
    await start();
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it("shows the notes first and installs only after the user agrees", async () => {
    const { updates, read } = await start();
    expect(read().dialogOpen).toBe(true);
    expect(mocks.install).not.toHaveBeenCalled();
    await updates.runUpdate();
    expect(mocks.install).toHaveBeenCalledWith("0.3.0", expect.any(Function));
  });

  it("does not open by itself after Later or over another dialog", async () => {
    const first = await start();
    first.updates.postponeUpdate();
    expect((await start()).read()).toMatchObject({ dialogOpen: false, update });
    saved.clear();
    expect((await start(() => true)).read()).toMatchObject({ dialogOpen: false, update });
  });

  it("stays quiet when an automatic check fails, and can retry a failed install", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.check.mockRejectedValueOnce("offline");
    expect((await start()).read()).toMatchObject({ phase: "idle", error: null, dialogOpen: false });
    const { updates, read } = await start();
    mocks.install.mockRejectedValueOnce("broken");
    await updates.runUpdate();
    expect(read()).toMatchObject({ phase: "idle", error: "broken", dialogOpen: true });
  });
});
