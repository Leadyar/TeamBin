import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Person, Team } from "../lib/tauri";
import { getAvailabilityOverview, type TimeOff } from "../lib/tauri/availability";
import { oneOnOneOverview } from "../lib/tauri/meetings";
import { useI18n } from "../lib/i18n";
import { getPersonDisplayName } from "../lib/people";
import { formatDateKeyShort } from "../lib/jalali";
import { PersonAvatar } from "../components/shared/PersonAvatar";
import { MessageSquareIcon, UsersIcon } from "../components/shared/Icons";

type Props = {
  workspaceId: string;
  team: Team;
  members: Person[];
  onOpenProfile: (personId: string) => void;
  onOpenTeamPage: () => void;
  onOpenOneOnOnes: () => void;
  onBeforeOpen?: () => void;
};

/**
 * A small top-bar entry to My team: one icon button that opens the members,
 * each a click away from their profile. Away and overdue-1:1 status load when
 * it opens.
 */
export function MyTeamMenu({ workspaceId, team, members, onOpenProfile, onOpenTeamPage, onOpenOneOnOnes, onBeforeOpen }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [open, setOpen] = useState(false);
  const [away, setAway] = useState<Map<string, TimeOff>>(new Map());
  const [overdue, setOverdue] = useState<Set<string>>(new Set());
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const now = new Date().toISOString();
    void Promise.all([
      getAvailabilityOverview(workspaceId, now, now).catch(() => null),
      oneOnOneOverview(workspaceId).catch(() => []),
    ]).then(([availability, status]) => {
      if (cancelled) return;
      setAway(new Map((availability?.people ?? []).flatMap((row) => (row.awayNow ? [[row.personId, row.awayNow] as const] : []))));
      setOverdue(new Set(status.filter((row) => row.overdue).map((row) => row.personId)));
    });
    return () => {
      cancelled = true;
    };
  }, [open, workspaceId]);

  const label = t(($) => $.nav.myTeam.aria, { team: team.name, count: members.length });
  const go = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div className="birthday-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`search-pill my-team-btn ${open ? "active" : ""}`}
        style={{ "--team-color": team.color } as CSSProperties}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        data-tooltip={label}
        onClick={() => {
          if (!open) onBeforeOpen?.();
          setOpen((value) => !value);
        }}
      >
        <UsersIcon size={15} />
        <span className="my-team-dot" aria-hidden="true" />
      </button>

      {open && (
        <div className="birthday-popover my-team-popover" role="dialog" aria-label={label}>
          <div className="birthday-popover-head">
            <span className="my-team-swatch" style={{ "--team-color": team.color } as CSSProperties} aria-hidden="true" />
            <strong>{team.name}</strong>
            <small className="muted">{t(($) => $.nav.myTeam.members, { count: members.length })}</small>
          </div>
          {members.length === 0 ? (
            <p className="sx-hint my-team-empty">{t(($) => $.nav.myTeam.empty)}</p>
          ) : (
            <div className="birthday-popover-list my-team-list">
              {members.map((person) => {
                const awayEntry = away.get(person.id);
                return (
                  <button key={person.id} type="button" className="birthday-popover-item" onClick={() => go(() => onOpenProfile(person.id))}>
                    <PersonAvatar person={person} size={26} showTooltip={false} />
                    <span className="birthday-popover-copy">
                      <strong>{getPersonDisplayName(person)}</strong>
                      {person.role && <small>{person.role}</small>}
                    </span>
                    {awayEntry ? (
                      <span className="tm-away-chip">
                        {t(($) => $.availability.awayUntil, { date: formatDateKeyShort(awayEntry.endDate, locale, calendarSystem) })}
                      </span>
                    ) : overdue.has(person.id) ? (
                      <span className="my-team-overdue">{t(($) => $.nav.myTeam.oneOnOneDue)}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
          <div className="my-team-foot">
            <button type="button" className="sx-btn is-sm is-ghost" onClick={() => go(onOpenTeamPage)}>
              <UsersIcon size={13} />
              <span>{t(($) => $.nav.myTeam.teamPage)}</span>
            </button>
            <button type="button" className="sx-btn is-sm is-ghost" onClick={() => go(onOpenOneOnOnes)}>
              <MessageSquareIcon size={13} />
              <span>{t(($) => $.nav.myTeam.oneOnOnes)}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
