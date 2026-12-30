// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { SettingsUpdatesSection } from "../components/settings/SettingsUpdatesSection";
import * as updates from "../lib/tauri/updates";
import { button, click, mount, unmount } from "../testing";
import { UpdateDialog } from "./UpdateDialog";

vi.mock("../lib/tauri/updates");
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("0.2.0") }));

afterEach(unmount);

it("shows what is new, then the progress, then a failure with a way out", async () => {
  vi.mocked(updates.checkUpdate).mockResolvedValue({ version: "0.3.0", notes: "- A new thing", url: "https://github.com" });
  let progress!: (percent: number) => void;
  let fail!: (error: unknown) => void;
  vi.mocked(updates.installUpdate).mockImplementation((_version, onPercent) => {
    progress = onPercent;
    return new Promise((_resolve, reject) => (fail = reject));
  });
  await mount(createElement("div", null, createElement(SettingsUpdatesSection, { onError: vi.fn() }), createElement(UpdateDialog)));

  await click(button("Check for updates"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("A new thing"));
  expect(updates.installUpdate).not.toHaveBeenCalled();

  await click(button("Update and restart"));
  await act(async () => progress(40));
  expect(document.querySelector("progress")?.value).toBe(40);
  expect(button("Later").hasAttribute("disabled")).toBe(true);

  await act(async () => fail("no space"));
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(button("Update and restart").hasAttribute("disabled")).toBe(false);
});
