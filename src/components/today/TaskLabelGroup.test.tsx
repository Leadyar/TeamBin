// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { Person, TaskInstance } from "../../lib/tauri";
import { mount, unmount } from "../../testing";
import { TaskLabelGroup, type TaskLabelGroupProps } from "./TaskLabelGroup";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

const person: Partial<Person> = { id: "p-1", firstName: "Mina", lastName: "Karimi" };

function task(id: string, assigneeId: string | null): TaskInstance {
  return {
    id,
    templateId: `tpl-${id}`,
    workspaceId: "ws-1",
    assigneeId,
    originalDueAt: "2026-11-24T12:00:00Z",
    dueAt: "2026-11-24T12:00:00Z",
    executionStatus: "pending",
    verificationStatus: "unverified",
    importance: "medium",
    outcomeVisibility: "observable",
    sortOrder: 0,
    createdAt: "2026-11-24T08:00:00Z",
  } as TaskInstance;
}

function pointer(type: string, clientY: number) {
  return new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY });
}

afterEach(unmount);

it("moves the dragged row itself and keeps its space in the list", async () => {
  await mount(
    createElement(TaskLabelGroup, {
      group: {
        type: "group",
        status: "pending",
        groupKey: "g-1",
        labelName: "Design",
        labelColor: "#0d9488",
        tasks: [task("t-1", "p-1"), task("t-2", null)],
      },
      isOpen: true,
      onToggle: () => undefined,
      numFmt: new Intl.NumberFormat("en"),
      templateMap: new Map(),
      people: [person as Person],
      workspaceTimezone: "UTC",
      todayKey: "2026-11-24",
      observations: [],
      evidence: [],
      isReorderable: true,
      onInspectTask: () => undefined,
      onSetExecutionStatus: async () => undefined,
      onApproveVerification: async () => undefined,
      onPostpone: async () => undefined,
      countSuffix: "tasks",
      dragHint: "Drop here",
    } satisfies TaskLabelGroupProps),
  );
  const row = () => document.querySelector<HTMLElement>('[data-reorder-task-id="t-1"]')!;
  row().getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 64 }) as DOMRect;

  await act(async () => void row().dispatchEvent(pointer("pointerdown", 10)));
  await act(async () => void window.dispatchEvent(pointer("pointermove", 40)));
  expect(row().className).toContain("is-dragging");
  expect(row().style.position).toBe("fixed");
  expect(row().style.width).toBe("300px");
  expect(row().style.transform).toBe("translate3d(0px, 30px, 0)");
  expect(row().querySelector('[aria-label="Mina Karimi"]')).not.toBeNull();
  const list = document.querySelector(".task-reorder-placeholder")!.parentElement!;
  expect(list.style.getPropertyValue("--task-drag-height")).toBe("64px");

  await act(async () => void window.dispatchEvent(pointer("pointerup", 40)));
  expect(row().className).not.toContain("is-dragging");
  expect(row().style.position).toBe("");
});
