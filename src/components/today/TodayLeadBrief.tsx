import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Person, Team } from "../../lib/tauri";
import type { FollowUpStats } from "../../lib/followups";
import { getAvailabilityOverview, type AvailabilityOverview } from "../../lib/tauri/availability";
import { oneOnOneOverview, type OneOnOneStatus } from "../../lib/tauri/meetings";
import { buildLeadBrief, summarizeNames, type LeadBriefItem } from "../../lib/leadBrief";
import { intlLocale, useI18n } from "../../lib/i18n";
import {
  AlertIcon,
  CalendarIcon,
  ChevronRightIcon,
  FlagIcon,
  MessageSquareIcon,
  UsersIcon,
} from "../shared/Icons";
import { PersonAvatar } from "../shared/PersonAvatar";
import type { ScreenId } from "../shared";

export type TodayLeadBriefProps = {
  workspaceId: string;
  todayKey: string;
  people: Person[];
  teams?: Team[];
  /** From the app shell's follow-up fetch; null until it loads. */
  followUpStats: FollowUpStats | null;
  onNavigate: (screen: ScreenId) => void;
  onOpenPerson: (personId: string) => void;
};

/**
 * "Needs you today": the people-side of a lead's morning in one card.
 * Each row opens the screen where the lead acts on it.
 */
export function TodayLeadBrief({
  workspaceId,
  todayKey,
  people,
  teams = [],
  followUpStats,
  onNavigate,
  onOpenPerson,
}: TodayLeadBriefProps) {
  const { t, locale } = useI18n();
  const [oneOnOnes, setOneOnOnes] = useState<OneOnOneStatus[] | null>(null);
  const [availability, setAvailability] = useState<AvailabilityOverview | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setOneOnOnes(null);
    setAvailability(null);
    setLoaded(false);
    const now = new Date().toISOString();
    // Either source may fail; the card shows whatever did load.
    void Promise.all([
      oneOnOneOverview(workspaceId).catch(() => null),
      getAvailabilityOverview(workspaceId, now, now).catch(() => null),
    ]).then(([nextOneOnOnes, nextAvailability]) => {
      if (cancelled) return;
      setOneOnOnes(nextOneOnOnes);
      setAvailability(nextAvailability);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, todayKey]);

  const items = useMemo(
    () => buildLeadBrief({ todayKey, people, followUpStats, oneOnOnes, availability }),
    [todayKey, people, followUpStats, oneOnOnes, availability],
  );
  const listFmt = useMemo(
    () => new Intl.ListFormat(intlLocale(locale), { style: "short", type: "conjunction" }),
    [locale],
  );

  // Nothing to say until the sources answer; avoids a flash of "all clear".
  if (!loaded || followUpStats === null) return null;

  const title = t(($) => $.today.leadBrief.title);

  function names(peopleList: Person[]): string {
    const { names: shown, more } = summarizeNames(peopleList);
    const joined = listFmt.format(shown);
    return more > 0 ? t(($) => $.today.leadBrief.namesAndMore, { names: joined, count: more }) : joined;
  }

  function row(item: LeadBriefItem): {
    key: string;
    tone: string;
    icon: ReactNode;
    label: string;
    detail?: string;
    avatars?: Person[];
    onOpen: () => void;
  } {
    switch (item.kind) {
      case "holiday":
        return {
          key: "holiday",
          tone: "is-holiday",
          icon: <CalendarIcon size={14} />,
          label: t(($) => $.today.leadBrief.holiday),
          detail: item.name,
          onOpen: () => onNavigate("schedule"),
        };
      case "blockers":
        return {
          key: "blockers",
          tone: "is-danger",
          icon: <AlertIcon size={14} />,
          label: t(($) => $.today.leadBrief.blockers, { count: item.count }),
          onOpen: () => onNavigate("followups"),
        };
      case "overdueFollowUps":
        return {
          key: "overdueFollowUps",
          tone: "is-warning",
          icon: <FlagIcon size={14} />,
          label: t(($) => $.today.leadBrief.overdueFollowUps, { count: item.count }),
          onOpen: () => onNavigate("followups"),
        };
      case "overdueOneOnOnes":
        return {
          key: "overdueOneOnOnes",
          tone: "is-accent",
          icon: <MessageSquareIcon size={14} />,
          label: t(($) => $.today.leadBrief.overdueOneOnOnes),
          detail: names(item.people),
          avatars: item.people,
          onOpen: () => onNavigate("meetings"),
        };
      case "awayToday":
        return {
          key: "awayToday",
          tone: "is-muted",
          icon: <UsersIcon size={14} />,
          label: t(($) => $.today.leadBrief.awayToday),
          detail: names(item.people),
          avatars: item.people,
          onOpen: () => (item.people.length === 1 ? onOpenPerson(item.people[0].id) : onNavigate("team")),
        };
    }
  }

  return (
    <section className="today-lead-brief" aria-label={title}>
      <div className="today-lead-brief-header">
        <span className="today-timeline-icon" aria-hidden="true">
          <FlagIcon size={14} />
        </span>
        <span className="today-timeline-title">{title}</span>
      </div>

      {items.length === 0 ? (
        <p className="today-lead-brief-clear">{t(($) => $.today.leadBrief.allClear)}</p>
      ) : (
        <ul className="today-lead-brief-list">
          {items.map((item) => {
            const r = row(item);
            return (
              <li key={r.key}>
                <button type="button" className={`today-lead-brief-row ${r.tone}`} onClick={r.onOpen}>
                  <span className="today-lead-brief-icon" aria-hidden="true">
                    {r.icon}
                  </span>
                  <span className="today-lead-brief-text">
                    <span className="today-lead-brief-label">{r.label}</span>
                    {r.detail && (
                      <bdi className="today-lead-brief-detail" dir="auto" title={r.detail}>
                        {r.detail}
                      </bdi>
                    )}
                  </span>
                  {r.avatars && (
                    <span className="today-lead-brief-avatars" aria-hidden="true">
                      {r.avatars.slice(0, 3).map((person) => (
                        <PersonAvatar key={person.id} person={person} teams={teams} size={20} showTooltip={false} />
                      ))}
                    </span>
                  )}
                  <ChevronRightIcon size={14} className="today-lead-brief-chevron rtl-flip" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
