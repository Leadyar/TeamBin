import { useState, useEffect, type CSSProperties, type FormEvent } from "react";
import type { Team } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { Modal } from "../shared/Modal";

export const PRESET_TEAM_COLORS = [
  "#3B82F6", // Blue
  "#10B981", // Emerald
  "#8B5CF6", // Purple
  "#F59E0B", // Amber
  "#EC4899", // Pink
  "#06B6D4", // Cyan
  "#EF4444", // Red
  "#84CC16", // Lime
  "#F97316", // Orange
  "#6366F1", // Indigo
  "#14B8A6", // Teal
  "#A855F7", // Violet
];

const HEX = /^#[0-9a-f]{6}$/i;

export interface TeamModalProps {
  isOpen: boolean;
  editingTeam: Team | null;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (data: { name: string; color: string }) => Promise<void>;
}

/** Create or edit a team: a name and a colour, with the team chip as a live preview. */
export function TeamModal({ isOpen, editingTeam, isSubmitting, onClose, onSubmit }: TeamModalProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [color, setColor] = useState(PRESET_TEAM_COLORS[0]);

  useEffect(() => {
    setName(editingTeam?.name ?? "");
    setColor(editingTeam?.color && HEX.test(editingTeam.color) ? editingTeam.color : PRESET_TEAM_COLORS[0]);
  }, [editingTeam, isOpen]);

  if (!isOpen) return null;

  const isCustom = !PRESET_TEAM_COLORS.some((preset) => preset.toLowerCase() === color.toLowerCase());
  const formId = "team-modal-form";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    await onSubmit({ name: name.trim(), color });
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      className="team-modal"
      title={editingTeam ? t(($) => $.team.editTeamModalTitle) : t(($) => $.team.createTeamModalTitle)}
      subtitle={t(($) => $.team.teamModalDesc)}
      closeOnBackdropClick={!isSubmitting}
      footer={
        <div className="calendar-modal-footer">
          <button type="button" className="btn-modal-cancel" onClick={onClose} disabled={isSubmitting}>
            {t(($) => $.common.cancel)}
          </button>
          <button type="submit" form={formId} className="btn-primary" disabled={isSubmitting || !name.trim()}>
            {isSubmitting
              ? t(($) => $.common.saving)
              : editingTeam
                ? t(($) => $.team.updateTeamBtn)
                : t(($) => $.team.createTeamBtn)}
          </button>
        </div>
      }
    >
      <form id={formId} className="docs-form" onSubmit={handleSubmit}>
        <label className="field-stack">
          <span>{t(($) => $.team.teamNameLabel)}</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t(($) => $.team.teamNamePlaceholder)}
            required
            autoFocus
          />
        </label>

        <div className="field-stack">
          <span id="team-color-label">{t(($) => $.team.teamColorLabel)}</span>
          <div className="workspace-color-presets team-color-presets" role="radiogroup" aria-labelledby="team-color-label">
            {PRESET_TEAM_COLORS.map((preset) => {
              const selected = preset.toLowerCase() === color.toLowerCase();
              return (
                <button
                  key={preset}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={preset}
                  title={preset}
                  className={`workspace-color-preset ${selected ? "is-selected" : ""}`}
                  style={{ "--swatch-color": preset } as CSSProperties}
                  onClick={() => setColor(preset)}
                />
              );
            })}
            <label
              className={`workspace-color-preset team-color-custom ${isCustom ? "is-selected" : ""}`}
              style={isCustom ? ({ "--swatch-color": color } as CSSProperties) : undefined}
              title={t(($) => $.team.customColorPickerAria)}
            >
              <input
                type="color"
                value={color}
                onChange={(event) => setColor(event.target.value)}
                aria-label={t(($) => $.team.customColorPickerAria)}
              />
            </label>
          </div>
        </div>

        <div className="team-modal-preview">
          <span className="tm-team-chip" style={{ "--team-color": color } as CSSProperties}>
            <span className="tm-dot" aria-hidden="true" />
            {name.trim() || t(($) => $.team.teamPreviewPill)}
          </span>
          <small>{t(($) => $.team.teamColorDesc)}</small>
        </div>
      </form>
    </Modal>
  );
}
