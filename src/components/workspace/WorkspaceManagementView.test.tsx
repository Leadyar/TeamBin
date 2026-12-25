// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../lib/tauri";
import { button, click, mount, type, unmount } from "../../testing";
import { WorkspaceManagementView } from "./WorkspaceManagementView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const workspace = (id: string, name: string): Workspace => ({
  id,
  name,
  timezone: "UTC",
  color: "#0d9488",
  createdAt: "2026-12-01T00:00:00Z",
});
const onWorkspaceDeleted = vi.fn();
const calls = (command: string) => vi.mocked(invoke).mock.calls.filter(([name]) => name === command);
const confirmDelete = () => button("Permanently Delete Workspace");
const nameInput = () => document.querySelector<HTMLInputElement>("#workspace-delete-confirm-input")!;

beforeEach(async () => {
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  onWorkspaceDeleted.mockReset();
  await mount(
    createElement(WorkspaceManagementView, {
      workspaces: [workspace("a", "Platform"), workspace("b", "Mobile")],
      activeWorkspaceId: "a",
      defaultTimezone: "UTC",
      onSelectWorkspace: vi.fn(),
      onWorkspaceCreated: vi.fn(),
      onWorkspaceUpdated: vi.fn(),
      onWorkspaceDeleted,
    }),
  );
});

afterEach(unmount);

describe("deleting a workspace", () => {
  beforeEach(() => click(button("Delete this workspace...")));

  it("needs both the exact name and the checkbox", async () => {
    expect(confirmDelete().disabled).toBe(true);
    await type(nameInput(), "Mobile");
    await click(document.querySelector<HTMLInputElement>('.workspace-delete-checkbox-label input')!);
    expect(confirmDelete().disabled).toBe(true);

    await type(nameInput(), "Platform");
    expect(confirmDelete().disabled).toBe(false);
    await click(confirmDelete());
    expect(calls("workspace_delete")).toHaveLength(1);
    expect(onWorkspaceDeleted).toHaveBeenCalledWith("a");
  });

  it("changes nothing when it is cancelled", async () => {
    await type(nameInput(), "Platform");
    await click(button("Cancel"));
    expect(nameInput()).toBeNull();
    expect(calls("workspace_delete")).toHaveLength(0);
    expect(onWorkspaceDeleted).not.toHaveBeenCalled();
  });
});
