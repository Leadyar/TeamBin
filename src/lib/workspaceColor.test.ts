import { describe, expect, it } from "vitest";
import { DEFAULT_WORKSPACE_COLOR, hasOwnColor, workspaceCssColor } from "./workspaceColor";

describe("workspaceCssColor", () => {
  it("draws the brand colour through its theme-aware token", () => {
    expect(workspaceCssColor(DEFAULT_WORKSPACE_COLOR)).toBe("var(--brand)");
    expect(workspaceCssColor("#0F3B3A")).toBe("var(--brand)");
  });

  it("keeps a colour the user picked, including the earlier teal default", () => {
    expect(workspaceCssColor("#0d9488")).toBe("#0d9488");
    expect(hasOwnColor("#0d9488")).toBe(true);
  });

  it("falls back to the brand colour for a missing or invalid value", () => {
    expect(workspaceCssColor(undefined)).toBe("var(--brand)");
    expect(workspaceCssColor("teal")).toBe("var(--brand)");
  });
});
