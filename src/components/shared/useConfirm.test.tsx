// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { button, click, mount, press, unmount } from "../../testing";
import { useConfirm } from "./useConfirm";

const remove = vi.fn();

function Harness() {
  const { confirm, confirmDialog } = useConfirm();
  const onClick = async () => {
    if (await confirm("Delete Sara?", "Delete")) remove();
  };
  return createElement("div", null, createElement("button", { onClick }, "Remove"), confirmDialog);
}

const dialog = () => document.querySelector('[role="dialog"]');

beforeEach(async () => {
  remove.mockReset();
  await mount(createElement(Harness));
  button("Remove").focus();
  await click(button("Remove"));
});
afterEach(unmount);

describe("useConfirm", () => {
  it("waits for the answer and starts on the safe button", async () => {
    expect(dialog()?.textContent).toContain("Delete Sara?");
    expect(document.activeElement).toBe(button("Cancel"));
    expect(remove).not.toHaveBeenCalled();
    await click(button("Delete"));
    expect(remove).toHaveBeenCalledOnce();
    expect(dialog()).toBeNull();
  });

  it.each([
    ["Cancel", () => click(button("Cancel"))],
    ["Esc", () => press(document.body, "Escape")],
  ])("does nothing after %s and gives the focus back", async (_name, dismiss) => {
    await dismiss();
    expect(dialog()).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button("Remove"));
  });
});
