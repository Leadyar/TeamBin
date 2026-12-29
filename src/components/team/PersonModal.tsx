import { FileSelectButton } from "../shared/FileSelectButton";
import { useState, useEffect, type CSSProperties, type FormEvent, type ChangeEvent } from "react";
import type { Person, Team } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { UploadIcon } from "../shared/Icons";
import { DatePicker } from "../shared/DatePicker";
import { Modal } from "../shared/Modal";

export interface PersonModalProps {
  isOpen: boolean;
  editingPerson: Person | null;
  teams: Team[];
  isSubmitting: boolean;
  avatarUrlInput: string;
  onAvatarUrlChange: (url: string) => void;
  onAvatarFileUpload: (file: File) => void;
  onClose: () => void;
  onSubmit: (data: {
    firstName: string;
    lastName: string;
    role: string;
    email: string;
    phone: string;
    dateOfBirth: string;
    teamId: string;
    avatarUrl: string;
  }) => Promise<void>;
  onError: (msg: string | null) => void;
}

/** Add or edit a person, in the same frame as the other create modals. */
export function PersonModal({
  isOpen,
  editingPerson,
  teams,
  isSubmitting,
  avatarUrlInput,
  onAvatarUrlChange,
  onAvatarFileUpload,
  onClose,
  onSubmit,
  onError,
}: PersonModalProps) {
  const { t } = useI18n();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [teamId, setTeamId] = useState("");

  useEffect(() => {
    setFirstName(editingPerson?.firstName || "");
    setLastName(editingPerson?.lastName || "");
    setRole(editingPerson?.role || "");
    setEmail(editingPerson?.email || "");
    setPhone(editingPerson?.phone || "");
    setDateOfBirth(editingPerson?.dateOfBirth || "");
    setTeamId(editingPerson?.teamId || "");
    onAvatarUrlChange(editingPerson?.avatarUrl || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingPerson, isOpen]);

  if (!isOpen) return null;

  const teamColor = teams.find((team) => team.id === teamId)?.color;
  const initials =
    (firstName.trim().slice(0, 1) + lastName.trim().slice(0, 1)).toUpperCase() || t(($) => $.common.unknownInitial);
  const canSubmit = Boolean(firstName.trim() || lastName.trim());
  const formId = "person-modal-form";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    await onSubmit({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      role: role.trim(),
      email: email.trim(),
      phone: phone.trim(),
      dateOfBirth: dateOfBirth.trim(),
      teamId,
      avatarUrl: avatarUrlInput.trim(),
    });
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      className="person-modal"
      title={editingPerson ? t(($) => $.team.editPersonModalTitle) : t(($) => $.team.addPersonModalTitle)}
      subtitle={t(($) => $.team.personModalDesc)}
      closeOnBackdropClick={!isSubmitting}
      footer={
        <div className="calendar-modal-footer">
          <button type="button" className="btn-modal-cancel" onClick={onClose} disabled={isSubmitting}>
            {t(($) => $.common.cancel)}
          </button>
          <button type="submit" form={formId} className="btn-primary" disabled={isSubmitting || !canSubmit}>
            {isSubmitting
              ? t(($) => $.common.saving)
              : editingPerson
                ? t(($) => $.team.updatePersonBtn)
                : t(($) => $.team.addPersonSubmitBtn)}
          </button>
        </div>
      }
    >
      <form id={formId} className="docs-form" onSubmit={handleSubmit}>
        {/* Photo: the avatar wears the team colour, as it does in task lists. */}
        <div className="person-modal-photo">
          <span
            className={`person-modal-avatar ${teamColor ? "has-team" : ""}`}
            style={teamColor ? ({ "--team-color": teamColor } as CSSProperties) : undefined}
            title={t(($) => $.team.avatarPreviewTitle)}
          >
            {avatarUrlInput ? (
              <img
                src={avatarUrlInput}
                alt={t(($) => $.team.avatarPreviewTitle)}
                onError={() => onError(t(($) => $.team.invalidImageError))}
              />
            ) : (
              <span>{initials}</span>
            )}
          </span>
          <div className="person-modal-photo-controls">
            <div className="person-modal-photo-actions">
              <FileSelectButton className="sx-btn is-sm" accept="image/*" onFiles={([file]) => onAvatarFileUpload(file)}>
                <UploadIcon size={13} />
                <span>{t(($) => $.team.chooseFileBtn)}</span>
              </FileSelectButton>
              {avatarUrlInput && (
                <button type="button" className="sx-btn is-sm is-ghost" onClick={() => onAvatarUrlChange("")}>
                  {t(($) => $.team.removePhotoBtn)}
                </button>
              )}
            </div>
            <label className="field-stack">
              <input
                type="url"
                dir="ltr"
                aria-label={t(($) => $.team.avatarUrlPlaceholder)}
                placeholder={t(($) => $.team.avatarUrlPlaceholder)}
                value={avatarUrlInput}
                onChange={(event) => onAvatarUrlChange(event.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="docs-form-row">
          <label className="field-stack">
            <span>{t(($) => $.team.firstNameLabel)}</span>
            <input
              value={firstName}
              onChange={(event) => setFirstName(event.target.value)}
              placeholder={t(($) => $.team.firstNamePlaceholder)}
              required
              autoFocus
            />
          </label>
          <label className="field-stack">
            <span>{t(($) => $.team.lastNameLabel)}</span>
            <input
              value={lastName}
              onChange={(event) => setLastName(event.target.value)}
              placeholder={t(($) => $.team.lastNamePlaceholder)}
            />
          </label>
        </div>

        <div className="docs-form-row">
          <label className="field-stack">
            <span>{t(($) => $.team.roleLabel)}</span>
            <input value={role} onChange={(event) => setRole(event.target.value)} placeholder={t(($) => $.team.rolePlaceholder)} />
          </label>
          <label className="field-stack">
            <span>{t(($) => $.team.teamSelectLabel)}</span>
            <select value={teamId} onChange={(event) => setTeamId(event.target.value)}>
              <option value="">{t(($) => $.team.teamSelectNone)}</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="field-stack">
          <span>{t(($) => $.team.emailJiraLabel)}</span>
          <input
            type="email"
            dir="ltr"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@company.com"
          />
          <small className="person-modal-hint">{t(($) => $.team.emailJiraDesc)}</small>
        </label>

        <div className="docs-form-row">
          <label className="field-stack">
            <span>{t(($) => $.common.phoneNumber)}</span>
            <input
              type="tel"
              dir="ltr"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder={t(($) => $.team.phonePlaceholder)}
            />
          </label>
          <div className="field-stack">
            <span>{t(($) => $.common.dateOfBirth)}</span>
            <DatePicker
              mode="date"
              yearSelect
              clearable
              ariaLabel={t(($) => $.common.dateOfBirth)}
              placeholder={t(($) => $.team.dateOfBirthPlaceholder)}
              value={dateOfBirth}
              onChange={setDateOfBirth}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}
