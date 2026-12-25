// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reporting, useNotifications } from "./useNotifications";
import * as api from "../../lib/tauri/notifications";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../../lib/tauri/notifications");

const opened = { id: "n1", isRead: true };
const counts = { total: 1, unread: 0, scheduled: 0, notified: 1, cancelled: 0 };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // New objects on every call, as the real commands return.
  vi.mocked(api.listNotificationGroupPreferences).mockImplementation(async () => []);
  vi.mocked(api.getNotificationPlatformStatus).mockImplementation(async () => ({}) as never);
  vi.mocked(api.listNotifications).mockImplementation(async () => [{ ...opened }] as never);
  vi.mocked(api.getNotificationCounts).mockImplementation(async () => ({ ...counts }));
  vi.mocked(api.consumePendingOpenedNotification).mockImplementation(async () => null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function settle() {
  for (let i = 0; i < 20; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

it("loads once although the caller passes a new callback on every render", async () => {
  const seen: string[] = [];
  let rerender = () => {};
  let refresh = async () => {};

  function Harness() {
    const [round, setRound] = useState(0);
    rerender = () => setRound((current) => current + 1);
    ({ refresh } = useNotifications("ws", vi.fn(), (item) => seen.push(`${round}:${item.id}`)));
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await settle();
  expect(api.listNotifications).toHaveBeenCalledTimes(1);

  await act(async () => rerender());
  await settle();
  expect(api.listNotifications).toHaveBeenCalledTimes(1);

  // An opened notification still reaches the callback of the latest render.
  vi.mocked(api.consumePendingOpenedNotification).mockResolvedValueOnce("n1");
  await act(async () => refresh());
  expect(seen).toEqual(["1:n1"]);

  await act(async () => root.unmount());
});

it("reports a failed action and says that it did not work", async () => {
  const onError = vi.fn();
  const action = vi.fn(async (_id: string) => {});
  action.mockRejectedValueOnce(new Error("database is locked"));
  const run = reporting(onError, action);

  expect(await run("n1")).toBe(false);
  expect(onError).toHaveBeenLastCalledWith(expect.stringContaining("database is locked"));
  expect(await run("n1")).toBe(true);
  expect(onError).toHaveBeenLastCalledWith(null);
});
