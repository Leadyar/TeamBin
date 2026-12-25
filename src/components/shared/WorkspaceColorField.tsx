import type { CSSProperties } from "react";
import { DEFAULT_WORKSPACE_COLOR, workspaceCssColor } from "../../lib/workspaceColor";

const WORKSPACE_COLOR_PRESETS = [
  DEFAULT_WORKSPACE_COLOR,
  "#0d9488",
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#ea580c",
  "#d97706",
  "#059669",
  "#475569",
];

export function WorkspaceColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const normalizedValue = /^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULT_WORKSPACE_COLOR;

  return (
    <div className="workspace-color-field">
      <label className="small-field workspace-color-picker">
        <span>{label}</span>
        <input
          type="color"
          value={normalizedValue}
          onChange={(event) => onChange(event.target.value)}
          aria-label={label}
        />
      </label>
      <div className="workspace-color-presets" aria-label={label}>
        {WORKSPACE_COLOR_PRESETS.map((color) => (
          <button
            key={color}
            type="button"
            className={`workspace-color-preset ${normalizedValue.toLowerCase() === color ? "is-selected" : ""}`}
            style={{ "--swatch-color": workspaceCssColor(color) } as CSSProperties}
            aria-label={color}
            aria-pressed={normalizedValue.toLowerCase() === color}
            title={color}
            onClick={() => onChange(color)}
          />
        ))}
      </div>
    </div>
  );
}
