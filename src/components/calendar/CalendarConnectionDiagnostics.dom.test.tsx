// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getCalendarDiagnostics } from "../../lib/tauri/calendars";
import { mount, unmount } from "../../testing";
import { CalendarConnectionDiagnostics } from "./CalendarConnectionDiagnostics";

vi.mock("../../lib/tauri/calendars");

const show = () => mount(<CalendarConnectionDiagnostics workspaceId="w" connectionId="c" workspaceTimezone="UTC" refresh={null} />);
beforeEach(() => vi.clearAllMocks());
afterEach(unmount);

it("shows the sync error and what the server sees", async () => {
  vi.mocked(getCalendarDiagnostics).mockResolvedValue({
    deviceId: "A1B2",
    deviceType: "TeamBin",
    userAgents: ["TeamBin/0.1"],
    lastError: { error: { code: "validation", message: "Attack ID: 20000008" }, failedAt: "2026-12-29T10:00:00Z" },
  });
  await show();
  expect(document.querySelector(".cal-conn-error")?.textContent).toContain("Attack ID: 20000008");
  expect([...document.querySelectorAll("code")].map((code) => code.textContent)).toEqual(["A1B2", "TeamBin", "TeamBin/0.1"]);
});

it("shows nothing for a file import that never failed", async () => {
  vi.mocked(getCalendarDiagnostics).mockResolvedValue({ deviceId: null, deviceType: null, userAgents: [], lastError: null });
  await show();
  expect(document.querySelector(".cal-conn-diagnostics")).toBeNull();
});
