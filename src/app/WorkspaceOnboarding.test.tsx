// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { button, mount, unmount } from "../testing";
import { WorkspaceOnboarding } from "./WorkspaceOnboarding";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

const open = () =>
  mount(
    createElement(WorkspaceOnboarding, {
      theme: "light",
      workspaceName: "",
      timezone: "UTC",
      workspaceColor: "#0d9488",
      seedingSample: false,
      onThemeChange: vi.fn(),
      onNameChange: vi.fn(),
      onTimezoneChange: vi.fn(),
      onColorChange: vi.fn(),
      onCreate: vi.fn(),
      onSeedSample: vi.fn(),
    }),
  );

afterEach(unmount);

describe("WorkspaceOnboarding", () => {
  it("opens on the sample workspace on a computer", async () => {
    await open();
    expect(button("Load Sample Workspace")).toBeTruthy();
  });

  it("opens on pairing on a phone", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 15)");
    await open();
    expect(() => button("Load Sample Workspace")).toThrow();
  });
});
