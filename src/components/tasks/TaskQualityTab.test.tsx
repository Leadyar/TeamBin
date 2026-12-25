// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { button, click, mount, type, unmount } from "../../testing";
import { TaskQualityTab } from "./TaskQualityTab";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

afterEach(unmount);

it("keeps the text of a note that could not be saved", async () => {
  const onAddObservation = vi.fn(async () => false);
  await mount(
    createElement(TaskQualityTab, {
      workspaceTimezone: "UTC",
      people: [],
      reviews: [],
      taskObservations: [],
      followUpActions: [],
      onAddReview: vi.fn(async () => true),
      onAddObservation,
      onSaveReviewEdit: vi.fn(async () => true),
      onDeleteReview: vi.fn(async () => {}),
      onCreateFollowUp: vi.fn(async () => true),
      onFollowUpStatus: vi.fn(async () => {}),
    }),
  );
  await click(document.querySelectorAll<HTMLElement>('[role="tab"]')[1]);
  const title = () => document.querySelector<HTMLInputElement>('input[placeholder="Note headline"]')!;
  const detail = () => document.querySelector<HTMLTextAreaElement>("form textarea")!;
  await type(title(), "Late handover");
  await type(detail(), "The handover came a day late.");

  await click(button("Save note"));
  expect(onAddObservation).toHaveBeenCalledOnce();
  expect(title().value).toBe("Late handover");
  expect(detail().value).toBe("The handover came a day late.");

  onAddObservation.mockResolvedValue(true);
  await click(button("Save note"));
  expect(title().value).toBe("");
});
