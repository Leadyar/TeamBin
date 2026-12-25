/**
 * The colour of a new workspace: the dark green of the logo. The Rust side has
 * the same value (`DEFAULT_WORKSPACE_COLOR` in `application/workspace.rs`), and
 * `--pine` in `tokens.css` is the CSS one.
 */
export const DEFAULT_WORKSPACE_COLOR = "#0f3b3a";

/** True when the workspace has a colour of its own, not the brand colour. */
export function hasOwnColor(color: string | null | undefined): color is string {
  return !!color && /^#[0-9a-f]{6}$/i.test(color) && color.toLowerCase() !== DEFAULT_WORKSPACE_COLOR;
}

/**
 * The CSS colour to draw a workspace with. The brand colour goes through its
 * token, because the dark green is not visible on the dark theme: there the
 * token is Mist.
 */
export function workspaceCssColor(color: string | null | undefined): string {
  return hasOwnColor(color) ? color : "var(--brand)";
}
