import { useEffect, useId, useMemo, useState } from "react";
import type { Person } from "../../lib/tauri";
import type { FollowUpStats } from "../../lib/followups";
import { getAvailabilityOverview, type AvailabilityOverview } from "../../lib/tauri/availability";
import { oneOnOneOverview, type OneOnOneStatus } from "../../lib/tauri/meetings";
import { buildLeadBrief, suggestedOneOnOne, summarizeNames, type LeadBriefItem } from "../../lib/leadBrief";
import { intlLocale, useI18n } from "../../lib/i18n";
import { formatDateInWorkspaceTimezone } from "../../lib/format";
import { getPersonDisplayName } from "../../lib/people";
import { ChevronRightIcon } from "../shared/Icons";
import type { ScreenId } from "../shared";

export type TodayLeadBriefProps = {
  workspaceId: string;
  workspaceTimezone: string;
  todayKey: string;
  people: Person[];
  /** From the app shell's follow-up fetch; null until it loads. */
  followUpStats: FollowUpStats | null;
  onNavigate: (screen: ScreenId) => void;
  onOpenPerson: (personId: string) => void;
  /** Opens a new 1:1 with this person. */
  onPrepareOneOnOne: (personId: string) => void;
};

/**
 * "Needs you today": the people-side of a lead's morning in one card.
 * Each row opens the screen where the lead acts on it.
 */
export function TodayLeadBrief({
  workspaceId,
  workspaceTimezone,
  todayKey,
  people,
  followUpStats,
  onNavigate,
  onOpenPerson,
  onPrepareOneOnOne,
}: TodayLeadBriefProps) {
  const { t, locale, calendarSystem } = useI18n();
  const titleId = useId();
  const suggestionId = useId();
  const dismissKey = `teambin.todaySuggestionDismissed.${workspaceId}`;
  const [dismissedOn, setDismissedOn] = useState<string | null>(null);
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

  // "Not now" hides the suggestion until tomorrow, per workspace.
  useEffect(() => {
    try {
      setDismissedOn(localStorage.getItem(dismissKey));
    } catch {
      setDismissedOn(null);
    }
  }, [dismissKey]);
  const dismissSuggestion = () => {
    setDismissedOn(todayKey);
    try {
      localStorage.setItem(dismissKey, todayKey);
    } catch {
      // Storage is off: it stays hidden until Today is opened again.
    }
  };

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

  function names(peopleList: Person[]): string {
    const { names: shown, more } = summarizeNames(peopleList);
    const joined = listFmt.format(shown);
    return more > 0 ? t(($) => $.today.leadBrief.namesAndMore, { names: joined, count: more }) : joined;
  }

  function row(item: LeadBriefItem): { label: string; detail?: string; onOpen: () => void } {
    switch (item.kind) {
      case "holiday":
        return {
          label: t(($) => $.today.leadBrief.holiday),
          detail: item.name,
          onOpen: () => onNavigate("schedule"),
        };
      case "blockers":
        return {
          label: t(($) => $.today.leadBrief.blockers, { count: item.count }),
          onOpen: () => onNavigate("followups"),
        };
      case "overdueFollowUps":
        return {
          label: t(($) => $.today.leadBrief.overdueFollowUps, { count: item.count }),
          onOpen: () => onNavigate("followups"),
        };
      case "overdueOneOnOnes":
        return {
          label: t(($) => $.today.leadBrief.overdueOneOnOnes),
          detail: names(item.people),
          onOpen: () => onNavigate("meetings"),
        };
      case "awayToday":
        return {
          label: t(($) => $.today.leadBrief.awayToday),
          detail: names(item.people),
          onOpen: () => (item.people.length === 1 ? onOpenPerson(item.people[0].id) : onNavigate("team")),
        };
    }
  }

  const suggested = dismissedOn === todayKey ? null : suggestedOneOnOne(items);
  const suggestedDueAt = oneOnOnes?.find((status) => status.personId === suggested?.id)?.nextDueAt;

  return (
    <>
      {suggested && (
        <section className="today-suggestion" aria-labelledby={suggestionId}>
          <h2 id={suggestionId}>{t(($) => $.today.suggestion.title)}</h2>
          <p className="today-suggestion-text">
            {t(($) => $.today.suggestion.oneOnOne, { name: getPersonDisplayName(suggested) })}
          </p>
          <p className="today-suggestion-basis">
            {suggestedDueAt
              ? t(($) => $.today.suggestion.dueSince, {
                  date: formatDateInWorkspaceTimezone(suggestedDueAt, workspaceTimezone, locale, calendarSystem),
                })
              : t(($) => $.today.suggestion.basis)}
          </p>
          <div className="today-suggestion-actions">
            <button type="button" className="sx-btn today-suggestion-main" onClick={() => onPrepareOneOnOne(suggested.id)}>
              {t(($) => $.today.suggestion.prepare)}
            </button>
            <button type="button" className="sx-btn is-ghost" onClick={dismissSuggestion}>
              {t(($) => $.today.suggestion.notNow)}
            </button>
          </div>
        </section>
      )}

      <section className="today-lead-brief" aria-labelledby={titleId}>
        <h2 id={titleId}>{t(($) => $.today.leadBrief.title)}</h2>
        {items.length === 0 ? (
          <p className="today-lead-brief-clear">{t(($) => $.today.leadBrief.allClear)}</p>
        ) : (
          <ul className="today-lead-brief-list">
            {items.map((item) => {
              const r = row(item);
              return (
                <li key={item.kind}>
                  <button type="button" className="today-lead-brief-row" onClick={r.onOpen}>
                    <span className="today-lead-brief-label">{r.label}</span>
                    {r.detail && (
                      <bdi className="today-lead-brief-detail" dir="auto" title={r.detail}>
                        {r.detail}
                      </bdi>
                    )}
                    <ChevronRightIcon size={14} className="today-lead-brief-chevron rtl-flip" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
