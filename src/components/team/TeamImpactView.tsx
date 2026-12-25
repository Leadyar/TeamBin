import { useEffect, useMemo, useState, type ChangeEvent, type CSSProperties, type ReactNode } from "react";
import {
  createPerson,
  createTeam,
  deletePerson,
  deleteTeam,
  updatePerson,
  updateTeam,
  type Person,
  type Team,
} from "../../lib/tauri";
import { formatCommandError } from "../../lib/format";
import { useTeamChoice } from "../../lib/myTeam";
import { formatDateKeyShort } from "../../lib/jalali";
import { getAvailabilityOverview, type TimeOff } from "../../lib/tauri/availability";
import { calculateAge, getPersonDisplayName } from "../../lib/people";
import { PersonAvatar } from "../shared/PersonAvatar";
import { useConfirm } from "../shared/useConfirm";
import { AvatarCropper } from "../shared/AvatarCropper";
import { TeamModal } from "./TeamModal";
import { PersonModal } from "./PersonModal";
import {
  AlertCircleIcon,
  ArrowForwardIcon,
  CakeIcon,
  EditIcon,
  LayoutGridIcon,
  MailIcon,
  PhoneIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from "../shared/Icons";
import { SettingsGroup } from "../shared/SettingsLayout";
import { intlLocale, useI18n } from "../../lib/i18n";
import { PageHeader } from "../shared/PageHeader";

const PRESET_TEAM_COLORS = [
  "#0d9488", // Teal
  "#0284c7", // Sky
  "#2563eb", // Blue
  "#7c3aed", // Purple
  "#c026d3", // Fuchsia
  "#e11d48", // Rose
  "#ea580c", // Orange
  "#d97706", // Amber
  "#16a34a", // Green
  "#059669", // Emerald
  "#4f46e5", // Indigo
  "#64748b", // Slate
];
const MAX_AVATAR_UPLOAD_BYTES = 20 * 1024 * 1024;

type TeamImpactViewProps = {
  workspaceId: string;
  teams: Team[];
  people: Person[];
  onTeamCreated: (team: Team) => void;
  onTeamUpdated?: (team: Team) => void;
  onTeamDeleted: (id: string) => void;
  onPersonCreated: (person: Person) => void;
  onPersonUpdated?: (person: Person) => void;
  onPersonDeleted: (id: string) => void;
  /** Opens a person's profile. */
  onOpenProfile?: (personId: string) => void;
  /** My team; undefined while it loads. The people list opens on it. */
  myTeamId?: string | null;
};

export function TeamImpactView({
  workspaceId,
  teams,
  people,
  onTeamCreated,
  onTeamUpdated,
  onTeamDeleted,
  onPersonCreated,
  onPersonUpdated,
  onPersonDeleted,
  onOpenProfile,
  myTeamId,
}: TeamImpactViewProps) {
  const { locale, calendarSystem, t } = useI18n();
  const { confirm, confirmDialog } = useConfirm();
  const numFmt = useMemo(
    () => new Intl.NumberFormat(intlLocale(locale), { useGrouping: false }),
    [locale],
  );

  const [activeTab, setActiveTab] = useState<"people" | "teams">("people");

  // Filter & Search
  const { value: teamFilter, choose: setTeamFilter } = useTeamChoice(myTeamId, teams, "all", (id) => id ?? "all", workspaceId);
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Time off covering today, by person.
  const [awayToday, setAwayToday] = useState<Map<string, TimeOff>>(new Map());
  useEffect(() => {
    let cancelled = false;
    const now = new Date().toISOString();
    getAvailabilityOverview(workspaceId, now, now)
      .then((overview) => {
        if (cancelled) return;
        setAwayToday(new Map(overview.people.flatMap((row) => (row.awayNow ? [[row.personId, row.awayNow] as const] : []))));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [workspaceId, people]);

  // Modals state
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [editingTeam, setEditingTeam] = useState<Team | null>(null);
  const [teamNameInput, setTeamNameInput] = useState("");
  const [teamColorInput, setTeamColorInput] = useState(PRESET_TEAM_COLORS[0]);
  const [teamSubmitting, setTeamSubmitting] = useState(false);

  const [isPersonModalOpen, setIsPersonModalOpen] = useState(false);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [firstNameInput, setFirstNameInput] = useState("");
  const [lastNameInput, setLastNameInput] = useState("");
  const [roleInput, setRoleInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [personTeamIdInput, setPersonTeamIdInput] = useState("");
  const [avatarUrlInput, setAvatarUrlInput] = useState("");
  const [avatarCropSource, setAvatarCropSource] = useState<string | null>(null);
  const [personSubmitting, setPersonSubmitting] = useState(false);

  useEffect(() => {
    return () => {
      if (avatarCropSource) URL.revokeObjectURL(avatarCropSource);
    };
  }, [avatarCropSource]);

  // Team counts
  const teamMemberCounts = useMemo(() => {
    const counts = new Map<string, number>();
    people.forEach((p) => {
      if (p.teamId) {
        counts.set(p.teamId, (counts.get(p.teamId) || 0) + 1);
      }
    });
    return counts;
  }, [people]);

  const noTeamCount = useMemo(
    () => people.filter((p) => !p.teamId).length,
    [people],
  );

  // Filtered people
  const filteredPeople = useMemo(() => {
    let list = people;

    if (teamFilter === "none") {
      list = list.filter((p) => !p.teamId);
    } else if (teamFilter !== "all") {
      list = list.filter((p) => p.teamId === teamFilter);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter((p) => {
        const full = `${p.firstName || ""} ${p.lastName || ""} ${getPersonDisplayName(p) || ""}`.toLowerCase();
        const email = (p.email || "").toLowerCase();
        const phone = (p.phone || "").toLowerCase();
        const role = (p.role || "").toLowerCase();
        return full.includes(q) || email.includes(q) || phone.includes(q) || role.includes(q);
      });
    }

    return list;
  }, [people, teamFilter, searchQuery]);

  // Open Team Modal
  function openAddTeamModal() {
    setEditingTeam(null);
    setTeamNameInput("");
    setTeamColorInput(PRESET_TEAM_COLORS[Math.floor(Math.random() * PRESET_TEAM_COLORS.length)]);
    setError(null);
    setIsTeamModalOpen(true);
  }

  function openEditTeamModal(team: Team) {
    setEditingTeam(team);
    setTeamNameInput(team.name);
    setTeamColorInput(team.color || PRESET_TEAM_COLORS[0]);
    setError(null);
    setIsTeamModalOpen(true);
  }

  async function handleSaveTeam(data: { name: string; color: string }) {
    if (!data.name.trim()) return;
    setTeamSubmitting(true);
    setError(null);
    try {
      if (editingTeam) {
        const updated = await updateTeam(workspaceId, editingTeam.id, data.name.trim(), data.color);
        if (onTeamUpdated) onTeamUpdated(updated);
        else onTeamCreated(updated);
      } else {
        const created = await createTeam(workspaceId, data.name.trim(), data.color);
        onTeamCreated(created);
      }
      setIsTeamModalOpen(false);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setTeamSubmitting(false);
    }
  }

  async function handleDeleteTeam(team: Team) {
    const count = teamMemberCounts.get(team.id) || 0;
    const confirmMsg =
      count > 0
        ? t(($) => $.team.confirmDeleteTeamWithMembers, { name: team.name, count })
        : t(($) => $.team.confirmDeleteTeam, { name: team.name });

    if (!(await confirm(confirmMsg, t(($) => $.common.delete)))) return;

    setError(null);
    try {
      await deleteTeam(workspaceId, team.id);
      onTeamDeleted(team.id);
      if (teamFilter === team.id) {
        setTeamFilter("all");
      }
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  // Open Person Modal
  function openAddPersonModal() {
    setEditingPerson(null);
    setFirstNameInput("");
    setLastNameInput("");
    setRoleInput("");
    setEmailInput("");
    setPersonTeamIdInput(teamFilter !== "all" && teamFilter !== "none" ? teamFilter : "");
    setAvatarUrlInput("");
    setError(null);
    setIsPersonModalOpen(true);
  }

  function openEditPersonModal(person: Person) {
    setEditingPerson(person);
    setFirstNameInput(person.firstName || "");
    setLastNameInput(person.lastName || "");
    setRoleInput(person.role || "");
    setEmailInput(person.email || "");
    setPersonTeamIdInput(person.teamId || "");
    setAvatarUrlInput(person.avatarUrl || "");
    setError(null);
    setIsPersonModalOpen(true);
  }

  function handleAvatarFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
      setError(t(($) => $.avatarCropper.fileTooLarge, { maxMb: 20 }));
      return;
    }
    if (!file.type.startsWith("image/")) {
      setError(t(($) => $.avatarCropper.invalidFile));
      return;
    }
    setError(null);
    setAvatarCropSource(URL.createObjectURL(file));
  }

  function handleAvatarCropCancel() {
    setAvatarCropSource(null);
  }

  function handleAvatarCropApply(optimizedImage: string) {
    setAvatarUrlInput(optimizedImage);
    setAvatarCropSource(null);
  }

  async function handleSavePerson(data: {
    firstName: string;
    lastName: string;
    role: string;
    email: string;
    phone: string;
    dateOfBirth: string;
    teamId: string;
    avatarUrl: string;
  }) {
    if (!data.firstName.trim() && !data.lastName.trim()) {
      setError(t(($) => $.team.nameRequiredError));
      return;
    }

    setPersonSubmitting(true);
    setError(null);

    const cleanRole = data.role.trim() || null;
    const cleanEmail = data.email.trim() || null;
    const cleanPhone = data.phone.trim() || null;
    const cleanDateOfBirth = data.dateOfBirth.trim() || null;
    const cleanTeamId = data.teamId.trim() || null;
    const cleanAvatar = data.avatarUrl.trim() || null;

    try {
      if (editingPerson) {
        const updated = await updatePerson({
          workspaceId,
          id: editingPerson.id,
          firstName: data.firstName.trim() || null,
          lastName: data.lastName.trim() || null,
          role: cleanRole,
          email: cleanEmail,
          phone: cleanPhone,
          dateOfBirth: cleanDateOfBirth,
          teamId: cleanTeamId,
          avatarUrl: cleanAvatar,
        });
        if (onPersonUpdated) onPersonUpdated(updated);
      } else {
        const created = await createPerson({
          workspaceId,
          firstName: data.firstName.trim() || null,
          lastName: data.lastName.trim() || null,
          role: cleanRole,
          email: cleanEmail,
          phone: cleanPhone,
          dateOfBirth: cleanDateOfBirth,
          teamId: cleanTeamId,
          avatarUrl: cleanAvatar,
        });
        onPersonCreated(created);
      }
      setIsPersonModalOpen(false);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setPersonSubmitting(false);
    }
  }

  async function handleDeletePerson(person: Person) {
    const question = t(($) => $.team.confirmDeletePerson, { name: getPersonDisplayName(person) });
    if (!(await confirm(question, t(($) => $.common.delete)))) return;
    setError(null);
    try {
      await deletePerson(workspaceId, person.id);
      onPersonDeleted(person.id);
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  const membersByTeam = useMemo(() => {
    const map = new Map<string, Person[]>();
    people.forEach((p) => {
      if (!p.teamId) return;
      map.set(p.teamId, [...(map.get(p.teamId) ?? []), p]);
    });
    return map;
  }, [people]);

  const personName = (person: Person) =>
    person.firstName || person.lastName
      ? `${person.firstName || ""} ${person.lastName || ""}`.trim()
      : getPersonDisplayName(person);

  const filterOptions: Array<{ id: string; label: string; count: number; color?: string }> = [
    { id: "all", label: t(($) => $.common.all), count: people.length },
    ...teams.map((team) => ({
      id: team.id,
      label: team.name,
      count: teamMemberCounts.get(team.id) || 0,
      color: team.color,
    })),
    { id: "none", label: t(($) => $.common.noTeam), count: noTeamCount },
  ];

  const tabs: Array<{ id: "people" | "teams"; label: string; count: number; icon: ReactNode }> = [
    { id: "people", label: t(($) => $.team.collaboratorsHeading), count: people.length, icon: <UsersIcon size={15} /> },
    { id: "teams", label: t(($) => $.team.teamsHeading), count: teams.length, icon: <LayoutGridIcon size={15} /> },
  ];

  return (
    <section className="panel-card app-page sx-page tm-page" aria-labelledby="team-page-title">
      <PageHeader
        titleId="team-page-title"
        title={t(($) => $.team.pageTitle)}
        subtitle={t(($) => $.team.pageSubtitle)}
        actions={
          <>
            <button type="button" className="sx-btn" onClick={openAddTeamModal}>
              <PlusIcon size={14} />
              <span>{t(($) => $.team.newTeamBtn)}</span>
            </button>
            <button type="button" className="sx-btn is-primary" onClick={openAddPersonModal}>
              <UserPlusIcon size={15} />
              <span>{t(($) => $.team.addPersonModalBtn)}</span>
            </button>
          </>
        }
      />

      <div className="sx-tabs" role="tablist" aria-label={t(($) => $.team.pageTitle)}>
        {tabs.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`team-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls="team-tabpanel"
              tabIndex={selected ? 0 : -1}
              className={`sx-tab ${selected ? "is-active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const next = tab.id === "people" ? "teams" : "people";
                setActiveTab(next);
                document.getElementById(`team-tab-${next}`)?.focus();
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
              <span className="tm-tab-count">{numFmt.format(tab.count)}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="sx-msg is-error tm-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
          <button
            type="button"
            className="tm-icon-btn"
            aria-label={t(($) => $.common.close)}
            onClick={() => setError(null)}
          >
            <XIcon size={14} />
          </button>
        </div>
      )}

      <div className="sx-panel" role="tabpanel" id="team-tabpanel" aria-labelledby={`team-tab-${activeTab}`} key={activeTab}>
        {activeTab === "people" ? (
          <section className="sx-group tm-people">
            <div className="sx-group-info">
              <div className="sx-group-title">
                <h3 id="team-filter-title">{t(($) => $.team.filterTitle)}</h3>
              </div>
              <p>{t(($) => $.team.filterDesc)}</p>
              <div className="tm-filter" role="group" aria-labelledby="team-filter-title">
                {filterOptions.map((option) => {
                  const selected = teamFilter === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={selected}
                      className={`tm-filter-item ${selected ? "is-active" : ""}`}
                      onClick={() => setTeamFilter(option.id)}
                    >
                      <span
                        className={`tm-dot ${option.color ? "" : "is-neutral"}`}
                        style={option.color ? ({ "--team-color": option.color } as CSSProperties) : undefined}
                        aria-hidden="true"
                      />
                      <span className="tm-filter-label">{option.label}</span>
                      <span className="tm-filter-count">{numFmt.format(option.count)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="sx-group-body">
              <div className="tm-search">
                <SearchIcon size={15} />
                <input
                  type="search"
                  placeholder={t(($) => $.team.searchPeoplePlaceholder)}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label={t(($) => $.team.searchAria)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="tm-icon-btn"
                    onClick={() => setSearchQuery("")}
                    aria-label={t(($) => $.common.clearSearch)}
                  >
                    <XIcon size={13} />
                  </button>
                )}
              </div>

              {filteredPeople.length === 0 ? (
                <div className="sx-empty">
                  <UsersIcon size={32} className="muted" />
                  <p className="tm-empty-title">
                    {searchQuery || teamFilter !== "all"
                      ? t(($) => $.team.noMatchingPeople)
                      : t(($) => $.team.noPeopleYet)}
                  </p>
                  <p>{t(($) => $.team.emptyPeoplePrompt)}</p>
                  <button type="button" className="sx-btn is-primary" onClick={openAddPersonModal}>
                    <UserPlusIcon size={15} />
                    <span>{t(($) => $.team.addPersonModalBtn)}</span>
                  </button>
                </div>
              ) : (
                <ul className="sx-card tm-people-list">
                  {filteredPeople.map((person) => {
                    const team = teams.find((tm) => tm.id === person.teamId) || null;
                    const fullName = personName(person);
                    const age = calculateAge(person.dateOfBirth);
                    return (
                      <li key={person.id} className="tm-person">
                        <PersonAvatar person={person} team={team} size={40} showTooltip={false} />
                        <div className="tm-person-main">
                          {onOpenProfile ? (
                            <button
                              type="button"
                              className="tm-person-name tm-person-link"
                              title={t(($) => $.profile.open, { name: fullName })}
                              onClick={() => onOpenProfile(person.id)}
                            >
                              {fullName}
                            </button>
                          ) : (
                            <span className="tm-person-name" title={fullName}>
                              {fullName}
                            </span>
                          )}
                          <span className="tm-person-sub">
                            {awayToday.has(person.id) && (
                              <span className="tm-away-chip">
                                {t(($) => $.availability.awayUntil, {
                                  date: formatDateKeyShort(awayToday.get(person.id)!.endDate, locale, calendarSystem),
                                })}
                              </span>
                            )}
                            {person.role && <span className="tm-role">{person.role}</span>}
                            <span
                              className={`tm-team-chip ${team ? "" : "is-neutral"}`}
                              style={team ? ({ "--team-color": team.color } as CSSProperties) : undefined}
                            >
                              <span className="tm-dot" aria-hidden="true" />
                              {team?.name || t(($) => $.common.noTeam)}
                            </span>
                          </span>
                        </div>
                        <dl className="tm-contact">
                          <div className={person.email ? "" : "is-empty"} title={person.email || t(($) => $.team.noEmail)}>
                            <dt>
                              <MailIcon size={13} />
                            </dt>
                            <dd>{person.email || t(($) => $.team.noEmail)}</dd>
                          </div>
                          <div className={person.phone ? "" : "is-empty"}>
                            <dt>
                              <PhoneIcon size={13} />
                            </dt>
                            <dd>
                              <bdi dir="ltr">{person.phone || t(($) => $.team.noPhone)}</bdi>
                            </dd>
                          </div>
                          <div className={person.dateOfBirth ? "" : "is-empty"}>
                            <dt>
                              <CakeIcon size={13} />
                            </dt>
                            <dd>
                              {person.dateOfBirth
                                ? formatDateKeyShort(person.dateOfBirth, locale, calendarSystem)
                                : t(($) => $.team.noDateOfBirth)}
                              {age !== null && <span className="tm-age">{t(($) => $.team.ageLabel, { age })}</span>}
                            </dd>
                          </div>
                        </dl>
                        <div className="tm-actions">
                          <button
                            type="button"
                            className="tm-icon-btn"
                            title={t(($) => $.team.editPerson)}
                            onClick={() => openEditPersonModal(person)}
                            aria-label={`${t(($) => $.team.editPerson)} ${fullName}`}
                          >
                            <EditIcon size={14} />
                          </button>
                          <button
                            type="button"
                            className="tm-icon-btn is-danger"
                            title={t(($) => $.team.deletePerson)}
                            onClick={() => void handleDeletePerson(person)}
                            aria-label={`${t(($) => $.team.deletePerson)} ${fullName}`}
                          >
                            <TrashIcon size={14} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        ) : (
          <SettingsGroup
            title={t(($) => $.team.teamsHeading)}
            description={t(($) => $.team.teamsGroupDesc)}
            aside={<span className="sx-count">{numFmt.format(teams.length)}</span>}
          >
            {teams.length === 0 ? (
              <div className="sx-empty">
                <LayoutGridIcon size={32} className="muted" />
                <p className="tm-empty-title">{t(($) => $.team.emptyTeamsTitle)}</p>
                <p>{t(($) => $.team.emptyTeamsDesc)}</p>
                <button type="button" className="sx-btn is-primary" onClick={openAddTeamModal}>
                  <PlusIcon size={14} />
                  <span>{t(($) => $.team.newTeamBtn)}</span>
                </button>
              </div>
            ) : (
              <ul className="sx-card tm-team-list">
                {teams.map((team) => {
                  const members = membersByTeam.get(team.id) ?? [];
                  return (
                    <li
                      key={team.id}
                      className="tm-team"
                      style={{ "--team-color": team.color } as CSSProperties}
                    >
                      <span className="tm-team-swatch" aria-hidden="true" />
                      <div className="tm-team-main">
                        <span className="tm-person-name" title={team.name}>
                          {team.name}
                        </span>
                        <span className="tm-person-sub">
                          <span>{t(($) => $.team.peopleCount, { count: members.length })}</span>
                          <code dir="ltr" title={t(($) => $.team.colorCode, { color: team.color })}>
                            {team.color}
                          </code>
                        </span>
                      </div>
                      {members.length > 0 && (
                        <div className="tm-avatar-stack" aria-hidden="true">
                          {members.slice(0, 4).map((member) => (
                            <PersonAvatar key={member.id} person={member} team={team} size={28} showTooltip={false} />
                          ))}
                          {members.length > 4 && (
                            <span className="tm-avatar-more">+{numFmt.format(members.length - 4)}</span>
                          )}
                        </div>
                      )}
                      <div className="tm-actions is-visible">
                        <button
                          type="button"
                          className="sx-btn is-sm"
                          disabled={members.length === 0}
                          onClick={() => {
                            setTeamFilter(team.id);
                            setSearchQuery("");
                            setActiveTab("people");
                          }}
                        >
                          <span>{t(($) => $.team.viewMembers)}</span>
                          <ArrowForwardIcon size={13} className="rtl-flip" />
                        </button>
                        <button
                          type="button"
                          className="tm-icon-btn"
                          title={t(($) => $.team.editTeam)}
                          onClick={() => openEditTeamModal(team)}
                          aria-label={`${t(($) => $.team.editTeam)} ${team.name}`}
                        >
                          <EditIcon size={14} />
                        </button>
                        <button
                          type="button"
                          className="tm-icon-btn is-danger"
                          title={t(($) => $.team.deleteTeam)}
                          onClick={() => void handleDeleteTeam(team)}
                          aria-label={`${t(($) => $.team.deleteTeam)} ${team.name}`}
                        >
                          <TrashIcon size={14} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SettingsGroup>
        )}
      </div>

      {/* MODAL 1: Add / Edit Team */}
      <TeamModal
        isOpen={isTeamModalOpen}
        editingTeam={editingTeam}
        isSubmitting={teamSubmitting}
        onClose={() => setIsTeamModalOpen(false)}
        onSubmit={handleSaveTeam}
      />

      {/* MODAL 2: Add / Edit Person */}
      <PersonModal
        isOpen={isPersonModalOpen}
        editingPerson={editingPerson}
        teams={teams}
        isSubmitting={personSubmitting}
        avatarUrlInput={avatarUrlInput}
        onAvatarUrlChange={setAvatarUrlInput}
        onAvatarFileUpload={handleAvatarFileUpload}
        onClose={() => setIsPersonModalOpen(false)}
        onSubmit={handleSavePerson}
        onError={setError}
      />

      {avatarCropSource && (
        <AvatarCropper
          source={avatarCropSource}
          onCancel={handleAvatarCropCancel}
          onApply={handleAvatarCropApply}
        />
      )}
      {confirmDialog}
    </section>
  );
}
