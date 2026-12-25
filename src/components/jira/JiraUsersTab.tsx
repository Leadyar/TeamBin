import { useMemo, useState } from "react";
import type { JiraConnection, JiraUser } from "../../lib/tauri/jira";
import type { Person, Team } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import {
  CheckCircleIcon,
  CheckIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  UsersIcon,
  XIcon,
} from "../shared/Icons";
import { getPersonDisplayName } from "../../lib/people";

export interface JiraUsersTabProps {
  activeJiraUsers: JiraUser[];
  people: Person[];
  teams: Team[];
  activeConnection: JiraConnection | null;
  discoveringUsers: boolean;
  autoMatching: boolean;
  onMapUser: (jiraUserId: string, personId: string) => Promise<void>;
  onDiscoverUsers: () => Promise<void>;
  onAutoMatchUsersByEmail: () => Promise<void>;
  onOpenAddCollaboratorModal: (user: JiraUser) => void;
}

export function JiraUsersTab({
  activeJiraUsers,
  people,
  teams,
  activeConnection,
  discoveringUsers,
  autoMatching,
  onMapUser,
  onDiscoverUsers,
  onAutoMatchUsersByEmail,
  onOpenAddCollaboratorModal,
}: JiraUsersTabProps) {
  const { t } = useI18n();
  const [userSearchQuery, setUserSearchQuery] = useState("");

  const personByLowerEmail = useMemo(() => {
    const map = new Map<string, Person>();
    for (const p of people) {
      if (p.email) map.set(p.email.trim().toLowerCase(), p);
    }
    return map;
  }, [people]);

  const filteredJiraUsers = useMemo(() => {
    if (!userSearchQuery.trim()) return activeJiraUsers;
    const q = userSearchQuery.trim().toLowerCase();
    return activeJiraUsers.filter((u) => {
      const name = (u.displayName ?? "").toLowerCase();
      const email = (u.email ?? "").toLowerCase();
      const accountId = (u.jiraAccountId ?? "").toLowerCase();
      const username = (u.jiraUsername ?? "").toLowerCase();
      return (
        name.includes(q) ||
        email.includes(q) ||
        accountId.includes(q) ||
        username.includes(q)
      );
    });
  }, [activeJiraUsers, userSearchQuery]);

  return (
    <div className="panel-card jira-tab-panel">
      <div className="jira-tab-head">
        <div className="jira-tab-head-titles">
          <h4>{t(($) => $.integrations.tabUsersShort)}</h4>
          <small>
            {activeConnection?.selectedProjectKey
              ? t(($) => $.integrations.usersTabHintProject, { projectKey: activeConnection.selectedProjectKey })
              : t(($) => $.integrations.usersTabHint)}
          </small>
        </div>

        <div className="jira-tab-head-actions">
          <button
            type="button"
            className="calendar-btn-action"
            onClick={() => void onAutoMatchUsersByEmail()}
            disabled={autoMatching || activeJiraUsers.length === 0}
            title={t(($) => $.integrations.autoMatchByEmail)}
          >
            <CheckCircleIcon size={14} />
            <span>{autoMatching ? "…" : t(($) => $.integrations.autoMatchByEmail)}</span>
          </button>

          <button
            type="button"
            className="calendar-btn-primary"
            onClick={() => void onDiscoverUsers()}
            disabled={discoveringUsers || !activeConnection}
          >
            <UsersIcon size={14} />
            <span>
              {discoveringUsers
                ? t(($) => $.integrations.discoveringUsers)
                : activeConnection?.selectedProjectKey
                ? `${t(($) => $.integrations.discoverUsersBtn)} (${activeConnection.selectedProjectKey})`
                : t(($) => $.integrations.discoverUsersBtn)}
            </span>
          </button>
        </div>
      </div>

      {/* User Search Bar */}
      {activeJiraUsers.length > 0 && (
        <div className="jira-user-search-wrap">
          <SearchIcon size={15} className="jira-user-search-icon" />
          <input
            type="search"
            className="jira-user-search-input"
            value={userSearchQuery}
            onChange={(e) => setUserSearchQuery(e.target.value)}
            placeholder={t(($) => $.integrations.searchUsersPlaceholder)}
            aria-label={t(($) => $.integrations.searchUsersPlaceholder)}
          />
          {userSearchQuery && (
            <button
              type="button"
              className="jira-user-search-clear"
              onClick={() => setUserSearchQuery("")}
              title={t(($) => $.common.clearSearch)}
            >
              <XIcon size={13} />
            </button>
          )}
          {userSearchQuery.trim() && (
            <span className="jira-user-search-count">
              {t(($) => $.integrations.showingUsersCount, { shown: filteredJiraUsers.length, total: activeJiraUsers.length })}
            </span>
          )}
        </div>
      )}

      {activeJiraUsers.length === 0 ? (
        <p className="jira-empty-line">
          {t(($) => $.integrations.noUsersYet)}
        </p>
      ) : filteredJiraUsers.length === 0 ? (
        <p className="jira-empty-line">
          {t(($) => $.integrations.noUsersMatchSearch)}
        </p>
      ) : (
        <div className="jira-users-grid">
          {filteredJiraUsers.map((ju) => {
            const initial = ju.displayName ? ju.displayName.charAt(0).toUpperCase() : "J";
            const normalizedEmail = ju.email ? ju.email.trim().toLowerCase() : null;
            const suggestedPerson =
              !ju.personId && normalizedEmail
                ? personByLowerEmail.get(normalizedEmail)
                : null;
            const mappedPerson = ju.personId
              ? people.find((p) => p.id === ju.personId)
              : null;
            const mappedTeam = mappedPerson?.teamId
              ? teams.find((tm) => tm.id === mappedPerson.teamId)
              : null;
            const avatarSrc =
              ju.avatarUrl && ju.avatarUrl.startsWith("data:image/")
                ? ju.avatarUrl
                : mappedPerson?.avatarUrl;

            return (
              <div
                key={ju.id}
                className={`jira-user-row ${ju.personId ? "is-mapped" : ""}`}
              >
                <div className="jira-user-info">
                  <div className="jira-user-avatar">
                    {avatarSrc ? (
                      <img
                        src={avatarSrc}
                        alt={ju.displayName}
                        className="jira-user-avatar-img"
                      />
                    ) : (
                      initial
                    )}
                  </div>
                  <div className="jira-user-name-group">
                    <div className="jira-user-title-row">
                      <strong>{ju.displayName}</strong>
                      {ju.personId && (
                        <span className="jira-user-mapped-status-badge">
                          <CheckIcon size={11} />
                          <span>{t(($) => $.integrations.linkedCollaboratorBadge)}</span>
                        </span>
                      )}
                    </div>
                    <small>{ju.email ?? ju.jiraUsername ?? ju.jiraAccountId ?? "—"}</small>

                    {suggestedPerson && (
                      <span
                        className="jira-suggested-match-pill"
                        title={suggestedPerson.email ?? ""}
                      >
                        <SparklesIcon size={11} />
                        <span>{t(($) => $.integrations.emailMatchSuggested)}: {getPersonDisplayName(suggestedPerson)}</span>
                      </span>
                    )}

                    {mappedPerson && (
                      <div className="jira-user-meta-pills">
                        {mappedTeam ? (
                          <span
                            className="jira-user-team-badge"
                            style={{
                              backgroundColor: `${mappedTeam.color}1f`,
                              borderColor: `${mappedTeam.color}55`,
                              color: mappedTeam.color,
                            }}
                          >
                            <span
                              className="jira-user-team-dot"
                              style={{ backgroundColor: mappedTeam.color }}
                            />
                            {mappedTeam.name}
                          </span>
                        ) : (
                          <span className="jira-user-team-badge is-none">
                            {t(($) => $.integrations.noTeamOption)}
                          </span>
                        )}

                        {mappedPerson.role && (
                          <span className="jira-user-role-badge">
                            {mappedPerson.role}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="jira-user-row-actions">
                  {!ju.personId && (
                    <button
                      type="button"
                      className="jira-user-add-collab-btn"
                      onClick={() => onOpenAddCollaboratorModal(ju)}
                      title={t(($) => $.integrations.addAsCollaboratorBtn)}
                    >
                      <PlusIcon size={13} />
                      <span>{t(($) => $.integrations.addAsCollaboratorBtn)}</span>
                    </button>
                  )}

                  <AssigneePicker
                    people={people}
                    teams={teams}
                    value={ju.personId ? [ju.personId] : []}
                    onChange={(ids) => void onMapUser(ju.id, ids[0] ?? "")}
                    label={t(($) => $.integrations.unmappedUser)}
                    compact
                    multiple={false}
                    className="jira-user-mapping-picker"
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
