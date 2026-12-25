import { useState, useEffect, type FormEvent } from "react";
import type { Team } from "../../lib/tauri";
import type { JiraUser } from "../../lib/tauri/jira";
import { useI18n } from "../../lib/i18n";
import { DatePicker } from "../shared/DatePicker";
import { UserPlusIcon, UsersIcon, XIcon } from "../shared/Icons";

export interface JiraCollaboratorModalProps {
  user: JiraUser | null;
  teams: Team[];
  isCreating: boolean;
  error: string | null;
  avatarUrl: string | null;
  isLoadingAvatar: boolean;
  onClose: () => void;
  onSubmit: (data: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    dateOfBirth: string;
    teamId: string;
    role: string;
  }) => Promise<void>;
}

export function JiraCollaboratorModal({
  user,
  teams,
  isCreating,
  error,
  avatarUrl,
  isLoadingAvatar,
  onClose,
  onSubmit,
}: JiraCollaboratorModalProps) {
  const { t } = useI18n();

  const [collabFirstName, setCollabFirstName] = useState("");
  const [collabLastName, setCollabLastName] = useState("");
  const [collabEmail, setCollabEmail] = useState("");
  const [collabPhone, setCollabPhone] = useState("");
  const [collabDateOfBirth, setCollabDateOfBirth] = useState("");
  const [collabTeamId, setCollabTeamId] = useState("");
  const [collabRole, setCollabRole] = useState("");

  useEffect(() => {
    if (user) {
      const parts = (user.displayName ?? "").trim().split(/\s+/);
      if (parts.length > 1) {
        setCollabFirstName(parts[0]);
        setCollabLastName(parts.slice(1).join(" "));
      } else {
        setCollabFirstName(user.displayName ?? "");
        setCollabLastName("");
      }
      setCollabEmail(user.email ?? "");
      setCollabPhone("");
      setCollabDateOfBirth("");
      setCollabTeamId("");
      setCollabRole("");
    }
  }, [user]);

  if (!user) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!collabFirstName.trim() && !collabLastName.trim()) return;
    await onSubmit({
      firstName: collabFirstName.trim(),
      lastName: collabLastName.trim(),
      email: collabEmail.trim(),
      phone: collabPhone.trim(),
      dateOfBirth: collabDateOfBirth.trim(),
      teamId: collabTeamId,
      role: collabRole.trim(),
    });
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!isCreating) onClose();
      }}
    >
      <div
        className="modal-card jira-collaborator-modal"
        style={{ width: "min(36rem, 95vw)" }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="jira-add-collab-title"
      >
        <div className="modal-header">
          <div className="modal-title-with-icon">
            <div className="modal-icon-badge" aria-hidden="true">
              <UsersIcon size={20} />
            </div>
            <div>
              <h3 id="jira-add-collab-title">{t(($) => $.integrations.addCollaboratorModalTitle)}</h3>
              <p className="modal-subtitle">
                {t(($) => $.integrations.addCollaboratorModalDesc, { name: user.displayName })}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={isCreating}
            aria-label={t(($) => $.common.close)}
          >
            <XIcon size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="calendar-modal-body">
            {/* Jira Source Info Card */}
            <div className="jira-source-info-card">
              <div className="jira-source-avatar">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={user.displayName}
                    className="jira-source-avatar-img"
                  />
                ) : isLoadingAvatar ? (
                  <span
                    className="jira-avatar-loading-spinner"
                    title={t(($) => $.integrations.loadingAvatar)}
                  >
                    ...
                  </span>
                ) : user.displayName ? (
                  user.displayName.charAt(0).toUpperCase()
                ) : (
                  "J"
                )}
              </div>
              <div className="jira-source-meta">
                <span className="jira-source-name">{user.displayName}</span>
                <span className="jira-source-sub">
                  {user.email ?? user.jiraUsername ?? user.jiraAccountId ?? "—"}
                </span>
              </div>
              <span className="jira-source-tag">
                {t(($) => $.integrations.jiraAccount)}
              </span>
            </div>

            {/* Display Name */}
            {/* First and Last Name row */}
            <div
              className="form-row-two"
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "0.85rem",
                width: "100%",
              }}
            >
              <div
                className="form-group"
                style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}
              >
                <label
                  className="form-label"
                  htmlFor="collab-first-name"
                  style={{ display: "block", width: "100%", textAlign: "start" }}
                >
                  {t(($) => $.integrations.collaboratorFirstNameLabel)}
                </label>
                <input
                  id="collab-first-name"
                  type="text"
                  className="form-input"
                  value={collabFirstName}
                  onChange={(e) => setCollabFirstName(e.target.value)}
                  placeholder={t(($) => $.team.firstNamePlaceholder)}
                  autoFocus
                />
              </div>
              <div
                className="form-group"
                style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}
              >
                <label
                  className="form-label"
                  htmlFor="collab-last-name"
                  style={{ display: "block", width: "100%", textAlign: "start" }}
                >
                  {t(($) => $.integrations.collaboratorLastNameLabel)}
                </label>
                <input
                  id="collab-last-name"
                  type="text"
                  className="form-input"
                  value={collabLastName}
                  onChange={(e) => setCollabLastName(e.target.value)}
                  placeholder={t(($) => $.team.lastNamePlaceholder)}
                />
              </div>
            </div>

            {/* Email */}
            <div
              className="form-group"
              style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}
            >
              <label
                className="form-label"
                htmlFor="collab-email"
                style={{ display: "block", width: "100%", textAlign: "start" }}
              >
                {t(($) => $.integrations.collaboratorEmailLabel)}
              </label>
              <input
                id="collab-email"
                type="email"
                className="form-input"
                value={collabEmail}
                onChange={(e) => setCollabEmail(e.target.value)}
                placeholder="user@company.com"
                dir="ltr"
              />
            </div>

            {/* Phone Number */}
            <div
              className="form-group"
              style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}
            >
              <label
                className="form-label"
                htmlFor="collab-phone"
                style={{ display: "block", width: "100%", textAlign: "start" }}
              >
                {t(($) => $.common.phoneNumber)}
              </label>
              <input
                id="collab-phone"
                type="tel"
                className="form-input"
                value={collabPhone}
                onChange={(e) => setCollabPhone(e.target.value)}
                placeholder={t(($) => $.team.phonePlaceholder)}
                dir="ltr"
              />
            </div>

            {/* Date of Birth */}
            <div
              className="form-group"
              style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}
            >
              <label
                className="form-label"
                style={{ display: "block", width: "100%", textAlign: "start" }}
              >
                {t(($) => $.common.dateOfBirth)}
              </label>
              <DatePicker
                mode="date"
                yearSelect
                clearable
                ariaLabel={t(($) => $.common.dateOfBirth)}
                placeholder={t(($) => $.team.dateOfBirthPlaceholder)}
                value={collabDateOfBirth}
                onChange={setCollabDateOfBirth}
              />
            </div>

            {/* Team Selection */}
            <div
              className="form-group"
              style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}
            >
              <label
                className="form-label"
                htmlFor="collab-team-select"
                style={{ display: "block", width: "100%", textAlign: "start" }}
              >
                {t(($) => $.integrations.collaboratorTeamLabel)}
              </label>
              <select
                id="collab-team-select"
                className="form-select"
                value={collabTeamId}
                onChange={(e) => setCollabTeamId(e.target.value)}
              >
                <option value="">{t(($) => $.integrations.noTeamOption)}</option>
                {teams.map((tm) => (
                  <option key={tm.id} value={tm.id}>
                    {tm.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Role with chips */}
            <div
              className="form-group"
              style={{ display: "flex", flexDirection: "column", gap: "0.45rem", width: "100%" }}
            >
              <label
                className="form-label"
                htmlFor="collab-role"
                style={{ display: "block", width: "100%", textAlign: "start" }}
              >
                {t(($) => $.integrations.collaboratorRoleLabel)}
              </label>
              <input
                id="collab-role"
                type="text"
                className="form-input"
                value={collabRole}
                onChange={(e) => setCollabRole(e.target.value)}
                placeholder={t(($) => $.integrations.collaboratorRolePlaceholder)}
              />

              {/* Suggestion Chips */}
              <div className="jira-role-suggestions-wrap">
                <span className="jira-role-suggestions-title">
                  {t(($) => $.integrations.quickRoleSuggestions)}
                </span>
                <div className="jira-role-chips">
                  {t(($) => $.integrations.roleSuggestions, { returnObjects: true }).map((roleChip) => (
                    <button
                      key={roleChip}
                      type="button"
                      className={`jira-role-chip ${collabRole === roleChip ? "is-selected" : ""}`}
                      onClick={() => setCollabRole(roleChip)}
                    >
                      {roleChip}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {error && <div className="error-banner">{error}</div>}
          </div>

          <div className="calendar-modal-footer">
            <button
              type="button"
              className="btn-modal-cancel"
              onClick={onClose}
              disabled={isCreating}
            >
              {t(($) => $.common.cancel)}
            </button>
            <button
              type="submit"
              className="btn-submit-jira-collab"
              disabled={isCreating || (!collabFirstName.trim() && !collabLastName.trim())}
            >
              <UserPlusIcon size={15} />
              <span>
                {isCreating
                  ? t(($) => $.integrations.addingCollaborator)
                  : t(($) => $.integrations.collaboratorSubmitBtn)}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
