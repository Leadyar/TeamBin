// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchResult } from "../../lib/tauri";
import { mount, press, unmount } from "../../testing";
import { SearchPalette } from "./SearchPalette";

// The document search starts 150 ms after typing stops, so on a slow machine its
// answer arrives while a test still runs. It is an object, not a list.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) => (command === "documents_search" ? { items: [], total: 0 } : [])),
}));

const people: SearchResult[] = [
  { kind: "person", id: "sara", title: "Sara", detail: "" },
  { kind: "person", id: "samir", title: "Samir", detail: "" },
];
const onSelectResult = vi.fn();
const onClose = vi.fn();

const show = (open: boolean, results = people, query = "sa") =>
  mount(
    createElement(SearchPalette, {
      open,
      scope: "all",
      onScopeChange: vi.fn(),
      workspaceId: "ws",
      workspaceTimezone: "UTC",
      query,
      onQueryChange: vi.fn(),
      results,
      tasks: [],
      taskTitles: new Map(),
      taskJiraLinks: [],
      jiraConnections: [],
      jiraIssues: [],
      onClose,
      onOpenTask: vi.fn(),
      onSelectResult,
      onCreateTaskFromJira: vi.fn(),
      onNavigate: vi.fn(),
      onOpenIntegrations: vi.fn(),
      onOpenDocument: vi.fn(),
    }),
  );
const input = () => document.querySelector<HTMLInputElement>('[role="combobox"]')!;
const activeRow = () => document.querySelector(".search-palette-row.is-active")?.textContent;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  onSelectResult.mockReset();
  onClose.mockReset();
});
afterEach(unmount);

describe("SearchPalette with the keyboard", () => {
  it("moves with the arrows, wraps around, and opens with Enter", async () => {
    await show(true);
    expect(document.activeElement).toBe(input());
    expect(activeRow()).toContain("Sara");
    await press(input(), "ArrowDown");
    expect(activeRow()).toContain("Samir");
    await press(input(), "ArrowUp");
    await press(input(), "Enter");
    expect(onSelectResult).toHaveBeenCalledWith(people[0]);
  });

  it("does nothing on Enter when nothing was found", async () => {
    await show(true, [], "zzzz");
    await press(input(), "ArrowDown");
    await press(input(), "Enter");
    expect(activeRow()).toBeUndefined();
    expect(onSelectResult).not.toHaveBeenCalled();
  });

  it("closes with Esc and gives the focus back", async () => {
    await show(false);
    const before = document.body.appendChild(document.createElement("button"));
    before.focus();
    await show(true);
    await press(input(), "Escape");
    expect(onClose).toHaveBeenCalled();
    await show(false);
    expect(document.activeElement).toBe(before);
  });
});
