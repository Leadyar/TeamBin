import { describe, expect, it } from "vitest";
import { applyEdit, continueLine, toggleLines, wrapSelection } from "./markdownEditing";

describe("markdown editing", () => {
  it("wraps the selection and unwraps it again", () => {
    const edit = wrapSelection("a word", 2, 6, "**", "**", "text");
    const bold = applyEdit("a word", edit);
    expect(bold).toBe("a **word**");
    expect(applyEdit(bold, wrapSelection(bold, edit.start, edit.end, "**", "**", "text"))).toBe("a word");
  });

  it("turns lines into a list, changes its kind, and back", () => {
    const text = "یک\nدو";
    const bullets = applyEdit(text, toggleLines(text, 0, text.length, "bullet"));
    expect(bullets).toBe("- یک\n- دو");
    const numbers = applyEdit(bullets, toggleLines(bullets, 0, bullets.length, "ordered"));
    expect(numbers).toBe("1. یک\n2. دو");
    expect(applyEdit(numbers, toggleLines(numbers, 0, numbers.length, "ordered"))).toBe(text);
  });

  it("continues a list on Enter and ends it at an empty item", () => {
    const next = (text: string) => {
      const edit = continueLine(text, text.length);
      return edit && applyEdit(text, edit);
    };
    expect(next("  9. x")).toBe("  9. x\n  10. ");
    expect(next("- [x] done")).toBe("- [x] done\n- [ ] ");
    expect(next("- a\n- ")).toBe("- a\n");
    expect(next("plain")).toBeNull();
  });
});
