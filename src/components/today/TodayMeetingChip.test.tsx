// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { CalendarEvent } from "../../lib/tauri/calendars";
import { button, click, mount, unmount } from "../../testing";
import { TodayMeetingChip } from "./TodayMeetingChip";

const event = {
  id: "e1",
  title: "Planning",
  startsAt: "2026-12-26T10:00:00Z",
  endsAt: "2026-12-26T11:00:00Z",
  allDay: false,
  controlStatus: "planned",
} as unknown as CalendarEvent;
const onSelectEvent = vi.fn();
const onOpenTranscript = vi.fn();
const show = (now: string) =>
  mount(
    createElement(TodayMeetingChip, {
      event,
      now: new Date(now),
      isCompact: false,
      isNext: false,
      swatchColor: "red",
      workspaceTimezone: "UTC",
      onSelectEvent,
      onOpenTranscript,
    }),
  );
afterEach(unmount);

it("opens the transcript of the meeting that is on now, not its drawer", async () => {
  await show("2026-12-26T10:30:00Z");
  await click(button("Transcript"));
  expect(onOpenTranscript).toHaveBeenCalledWith(event);
  expect(onSelectEvent).not.toHaveBeenCalled();
});

it("does not offer a transcript for a meeting that is over", async () => {
  await show("2026-12-26T12:00:00Z");
  expect(document.body.textContent).toContain("Planning");
  expect(document.body.textContent).not.toContain("Transcript");
});
