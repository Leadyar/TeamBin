// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../lib/tauri/availability";
import { button, click, mount, unmount } from "../../testing";
import { PersonAvailabilityPanel } from "./PersonAvailabilityPanel";

vi.mock("../../lib/tauri/availability");

const base = { workspaceId: "w", personId: "p", note: "", createdAt: "", updatedAt: "" };
const availability: api.PersonAvailability = {
  personId: "p",
  workingDays: null,
  days: { scheduled: 5, holidays: 0, timeOff: 1, available: 4 },
  awayNow: null,
  nextTimeOff: null,
  remoteDays: [1],
  onSite: 3,
  remote: 1,
  locationToday: null,
  hourLeaveMinutes: 90,
};

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(api.listTimeOff).mockResolvedValue([{ ...base, id: "t", kind: "sick", startDate: "2026-12-10", endDate: "2026-12-11" }]);
  vi.mocked(api.listHourLeave).mockResolvedValue([{ ...base, id: "h", kind: "vacation", date: "2026-12-20", startTime: "09:00", endTime: "10:30" }]);
  vi.mocked(api.listWorkLocations).mockResolvedValue([{ ...base, id: "l", location: "remote", startDate: "2026-12-21", endDate: "2026-12-21" }]);
  await mount(
    <PersonAvailabilityPanel workspaceId="w" personId="p" availability={availability} workspaceWorkingDays={[6, 0, 1, 2, 3]} today="2026-12-20" onChanged={vi.fn()} />,
  );
});
afterEach(unmount);

it("switches a weekday between on site and remote, and the whole week", async () => {
  const days = [...document.querySelectorAll<HTMLButtonElement>(".av-place")];
  // Monday to Wednesday, Saturday, Sunday.
  expect(days.map((day) => day.classList.contains("is-remote"))).toEqual([true, false, false, false, false]);
  await click(days[0]);
  expect(api.setLocationPlan).toHaveBeenLastCalledWith("w", "p", []);
  await click(button("All remote"));
  expect(api.setLocationPlan).toHaveBeenLastCalledWith("w", "p", [0, 1, 2, 3, 4, 5, 6]);
  await click(button("Not set"));
  expect(api.setLocationPlan).toHaveBeenLastCalledWith("w", "p", null);
});

it("lists hourly leave in the leave log and edits it as hours", async () => {
  const row = [...document.querySelectorAll(".av-entry")].find((entry) => entry.textContent?.includes("09:00"))!;
  expect(row.textContent).toContain("1h 30m");
  // An hour off is not "away now".
  expect(row.textContent).not.toContain("Away now");
  await click(row.querySelector<HTMLButtonElement>('[aria-label="Edit time off"]')!);
  expect(button("Part of a day").getAttribute("aria-pressed")).toBe("true");
  await click(button("Save"));
  expect(api.saveHourLeave).toHaveBeenCalledWith(expect.objectContaining({ id: "h", date: "2026-12-20", startTime: "09:00", endTime: "10:30" }));
  expect(api.saveTimeOff).not.toHaveBeenCalled();
});
