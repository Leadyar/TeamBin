// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskInstance, TaskTemplate } from "../../lib/tauri";
import { button, click, mount, type, unmount } from "../../testing";
import { ArchiveView } from "./ArchiveView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

const task = (id: string, executionStatus: TaskInstance["executionStatus"]) =>
  ({
    id,
    templateId: id,
    workspaceId: "ws",
    checklistInstanceId: null,
    assigneeId: null,
    originalDueAt: "2026-12-01T12:00:00Z",
    dueAt: "2026-12-01T12:00:00Z",
    deadlineAt: null,
    completedAt: executionStatus === "completed" ? "2026-12-02T09:00:00Z" : null,
    executionStatus,
    verificationStatus: "unverified",
    importance: "medium",
    outcomeVisibility: "observable",
    sortOrder: 0,
    createdAt: "2026-11-20T08:00:00Z",
  }) as TaskInstance;

const open = (tasks: TaskInstance[]) =>
  mount(
    createElement(ArchiveView, {
      workspaceName: "Platform",
      workspaceTimezone: "UTC",
      todayKey: "2026-12-10",
      tasks,
      taskTemplates: [
        { id: "backup", name: "Check the backup" },
        { id: "release", name: "Plan the release" },
      ] as TaskTemplate[],
      people: [],
      observations: [],
      evidence: [],
      onInspectTask: vi.fn(),
      onSetExecutionStatus: vi.fn(),
      onApproveVerification: vi.fn(),
      onPostpone: vi.fn(),
    }),
  );
const list = () => document.getElementById("archive-list")!.textContent;
const search = async (value: string) => {
  await click(button("Filter"));
  await type(document.querySelector<HTMLInputElement>('input[type="search"]')!, value);
};

afterEach(unmount);

describe("ArchiveView", () => {
  it("explains an empty archive", async () => {
    await open([task("backup", "pending")]);
    expect(list()).toContain("Nothing archived yet");
  });

  it("keeps finished and cancelled tasks apart", async () => {
    await open([task("backup", "completed"), task("release", "cancelled")]);
    expect(list()).toContain("Check the backup");
    expect(list()).not.toContain("Plan the release");
  });

  it("offers a way out when no task matches the filter", async () => {
    await open([task("backup", "completed")]);
    await search("nothing like this");
    expect(list()).not.toContain("Check the backup");
    await click(button("Clear filters"));
    expect(list()).toContain("Check the backup");
  });
});
