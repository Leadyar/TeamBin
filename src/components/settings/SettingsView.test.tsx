// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, mount, unmount } from "../../testing";
import { SettingsView } from "./SettingsView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const onDatabaseRestored = vi.fn(async () => {});
const restores = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "backup_restore");
const dialogButton = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === name)!;

beforeEach(async () => {
  onDatabaseRestored.mockClear();
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (command) => (command === "backup_restore" ? { restoredAttachments: 2 } : []));
  await mount(
    createElement(SettingsView, {
      activeWorkspace: null,
      initialTab: "data",
      migrationStatus: null,
      backups: [
        {
          id: "b1",
          workspaceId: null,
          backupPath: "backups/b1",
          databaseSha256: "abc",
          attachmentCount: 2,
          protectionMode: "plain",
          encrypted: 0,
          manifestSha256: null,
          createdAt: "2026-12-01T09:00:00Z",
        },
      ],
      onBackupCreated: vi.fn(),
      onDatabaseRestored,
    }),
  );
  await click(button("Restore"));
});
afterEach(unmount);

it("asks before a restore replaces the data", async () => {
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Restore the backup from");
  expect(restores()).toHaveLength(0);
  await click(dialogButton("Restore"));
  expect(restores()).toHaveLength(1);
  expect(onDatabaseRestored).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("Backup restored with 2 attachments.");
});

it("keeps the data when the restore is cancelled", async () => {
  await click(dialogButton("Cancel"));
  expect(restores()).toHaveLength(0);
  expect(onDatabaseRestored).not.toHaveBeenCalled();
});
