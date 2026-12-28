import { useState } from "react";
import { dateKeyInTimezone, formatDayHeading, formatTimeInTimezone, formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n, translateValue } from "../../lib/i18n";
import type { PostponementEvent, TaskEvent } from "../../lib/tauri";
import { ArrowForwardIcon, ClockIcon, ExecutionStatusIcon, EyeIcon, FlagIcon, HistoryIcon, PlusCircleIcon, SkipForwardIcon, SlidersIcon, TrashIcon } from "../shared/Icons";

function extractCancellationReason(metadataJson?: string | null): string | null {
  if (!metadataJson) return null;
  try {
    const parsed = JSON.parse(metadataJson) as { cancellationReason?: unknown };
    return typeof parsed?.cancellationReason === "string" && parsed.cancellationReason.trim()
      ? parsed.cancellationReason.trim()
      : null;
  } catch {
    return null;
  }
}

function timelineTone(ev: TaskEvent) {
  if (ev.toExecutionStatus === "completed" || ev.toVerificationStatus === "approved") return "green";
  if (
    ev.toExecutionStatus === "blocked" ||
    ev.toExecutionStatus === "cancelled" ||
    ev.toVerificationStatus === "rejected"
  ) {
    return "red";
  }
  if (ev.toExecutionStatus === "ready_for_deploy") return "amber";
  if (ev.toDueAt || ev.eventType.toLowerCase().includes("postpon") || ev.eventType === "deadline_updated") {
    return "amber";
  }
  if (ev.toExecutionStatus === "in_progress" || ev.eventType === "created") return "teal";
  return "neutral";
}

function statusPillClass(kind: "execution" | "verification", status: string): string {
  if (kind === "execution") {
    if (status === "completed") return "pill-success";
    if (status === "in_progress") return "pill-info";
    if (status === "ready_for_qa") return "badge-purple";
    if (status === "ready_for_deploy") return "badge-warn";
    if (status === "blocked" || status === "cancelled") return "badge-critical";
    return "pill-subtle";
  }
  if (status === "approved") return "pill-success";
  if (status === "rejected") return "badge-critical";
  return "pill-subtle";
}

type TaskHistoryTabProps = {
  events: TaskEvent[];
  postponements: PostponementEvent[];
  workspaceTimezone: string;
  onDeleteHistoryEvent?: (eventId: string, postponementId?: string | null) => Promise<void>;
  onClearHistory?: () => Promise<void>;
};

export function TaskHistoryTab({
  events,
  postponements,
  workspaceTimezone,
  onDeleteHistoryEvent,
  onClearHistory,
}: TaskHistoryTabProps) {
  const { t, locale, calendarSystem } = useI18n();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  const execLabel = (value: string) => translateValue(t, "badges.execution", value);
  const verLabel = (value: string) => translateValue(t, "badges.verification", value);

  const matchedPostponementIds = new Set<string>();
  const normalizedEvents: Array<
    TaskEvent & { postponeReason?: string | null; matchedPostponementId?: string | null }
  > = events.map((ev) => {
    if (ev.eventType === "postponed") {
      const match = postponements.find(
        (p) => p.occurredAt === ev.occurredAt || (ev.toDueAt && p.newDueAt === ev.toDueAt),
      );
      if (match) {
        matchedPostponementIds.add(match.id);
        return { ...ev, postponeReason: match.reason, matchedPostponementId: match.id };
      }
    }
    return ev;
  });

  for (const p of postponements) {
    if (!matchedPostponementIds.has(p.id)) {
      normalizedEvents.push({
        id: `post-${p.id}`,
        workspaceId: p.workspaceId,
        taskInstanceId: p.taskInstanceId,
        eventType: "postponed",
        fromExecutionStatus: null,
        toExecutionStatus: null,
        fromVerificationStatus: null,
        toVerificationStatus: null,
        fromDueAt: p.previousDueAt,
        toDueAt: p.newDueAt,
        metadataJson: "{}",
        occurredAt: p.occurredAt,
        postponeReason: p.reason,
      });
    }
  }

  normalizedEvents.sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
  );

  const dayGroups: Array<{
    dateKey: string;
    label: string;
    items: Array<
      TaskEvent & { postponeReason?: string | null; matchedPostponementId?: string | null }
    >;
  }> = [];
  for (const ev of normalizedEvents) {
    const dateKey = dateKeyInTimezone(ev.occurredAt, workspaceTimezone);
    const existing = dayGroups.find((g) => g.dateKey === dateKey);
    if (existing) {
      existing.items.push(ev);
    } else {
      dayGroups.push({
        dateKey,
        label: formatDayHeading(dateKey, locale, calendarSystem),
        items: [ev],
      });
    }
  }

  return (
    <>
      <div className="drawer-card">
        <div className="drawer-card-head">
          <h3 className="drawer-card-label">
            <HistoryIcon size={14} />
            <span>{t(($) => $.drawer.auditEvents)}</span>
          </h3>
          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
            {postponements.length > 0 && (
              <span className="pill badge-warn">
                <ClockIcon size={11} />
                <span>
                  {postponements.length} {t(($) => $.drawer.eventTypes.postponed)}
                </span>
              </span>
            )}
            {onClearHistory && dayGroups.length > 0 && (
              confirmClear ? (
                <div style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                  <button
                    type="button"
                    className="btn-danger btn-sm"
                    disabled={isClearing}
                    onClick={async () => {
                      setIsClearing(true);
                      try {
                        await onClearHistory();
                        setConfirmClear(false);
                      } finally {
                        setIsClearing(false);
                      }
                    }}
                  >
                    <TrashIcon size={12} />
                    <span>{t(($) => $.drawer.confirmClearHistory)}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    disabled={isClearing}
                    onClick={() => setConfirmClear(false)}
                  >
                    {t(($) => $.common.cancel)}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => setConfirmClear(true)}
                  title={t(($) => $.drawer.clearHistory)}
                >
                  <TrashIcon size={12} />
                  <span>{t(($) => $.drawer.clearHistory)}</span>
                </button>
              )
            )}
          </div>
        </div>

        {dayGroups.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {t(($) => $.drawer.emptyHistory)}
          </p>
        ) : (
          <div className="history-chat-stream">
            {dayGroups.map((group) => (
              <div key={group.dateKey} className="history-day-group">
                <div className="history-day-divider">
                  <span className="history-day-pill">{group.label}</span>
                </div>
                <ul className="history-bubble-list">
                  {group.items.map((ev) => {
                    const tone = timelineTone(ev);
                    const eventTypeKey =
                      ev.eventType === "execution_status_change"
                        ? "execution_status_changed"
                        : ev.eventType;
                    const label = translateValue(
                      t,
                      "drawer.eventTypes",
                      eventTypeKey,
                      t(($) => $.drawer.eventTypes.metadata_updated),
                    );
                    const timeLabel = formatTimeInTimezone(ev.occurredAt, workspaceTimezone, locale);
                    const fullTitle = formatInWorkspaceTimezone(
                      ev.occurredAt,
                      workspaceTimezone,
                      locale,
                      calendarSystem,
                    );
                    return (
                      <li key={ev.id} className={`history-bubble tone-${tone}`}>
                        <div className="history-bubble-head">
                          <span className="history-bubble-title">
                            {eventTypeKey === "postponed" ? (
                              <SkipForwardIcon size={12} className="rtl-flip" />
                            ) : eventTypeKey === "deadline_updated" ? (
                              <FlagIcon size={12} />
                            ) : eventTypeKey === "verification_status_changed" ? (
                              <EyeIcon size={12} />
                            ) : eventTypeKey === "created" ? (
                              <PlusCircleIcon size={12} />
                            ) : eventTypeKey === "metadata_updated" ? (
                              <SlidersIcon size={12} />
                            ) : (
                              <ExecutionStatusIcon
                                status={ev.toExecutionStatus ?? "completed"}
                                size={12}
                              />
                            )}
                            <span>{label}</span>
                          </span>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                            <time
                              className="history-bubble-time"
                              dateTime={ev.occurredAt}
                              title={fullTitle}
                            >
                              {timeLabel}
                            </time>
                            {onDeleteHistoryEvent && (
                              <button
                                type="button"
                                className="btn-ghost btn-icon btn-sm"
                                disabled={deletingId === ev.id || isClearing}
                                onClick={async () => {
                                  setDeletingId(ev.id);
                                  try {
                                    await onDeleteHistoryEvent(ev.id, ev.matchedPostponementId);
                                  } finally {
                                    setDeletingId(null);
                                  }
                                }}
                                aria-label={t(($) => $.drawer.deleteHistoryItem)}
                                title={t(($) => $.drawer.deleteHistoryItem)}
                              >
                                <TrashIcon size={12} />
                              </button>
                            )}
                          </div>
                        </div>

                        {(ev.toExecutionStatus || ev.fromExecutionStatus) && (
                          <div className="history-diff-row">
                            {ev.fromExecutionStatus && (
                              <>
                                <span className={`pill ${statusPillClass("execution", ev.fromExecutionStatus)}`}>
                                  {execLabel(ev.fromExecutionStatus)}
                                </span>
                                <span className="history-diff-arrow" aria-hidden="true">
                                  <ArrowForwardIcon size={12} className="rtl-flip" />
                                </span>
                              </>
                            )}
                            {ev.toExecutionStatus && (
                              <span className={`pill ${statusPillClass("execution", ev.toExecutionStatus)}`}>
                                {execLabel(ev.toExecutionStatus)}
                              </span>
                            )}
                          </div>
                        )}

                        {(ev.toVerificationStatus || ev.fromVerificationStatus) && (
                          <div className="history-diff-row">
                            {ev.fromVerificationStatus && (
                              <>
                                <span className={`pill ${statusPillClass("verification", ev.fromVerificationStatus)}`}>
                                  {verLabel(ev.fromVerificationStatus)}
                                </span>
                                <span className="history-diff-arrow" aria-hidden="true">
                                  <ArrowForwardIcon size={12} className="rtl-flip" />
                                </span>
                              </>
                            )}
                            {ev.toVerificationStatus && (
                              <span className={`pill ${statusPillClass("verification", ev.toVerificationStatus)}`}>
                                {verLabel(ev.toVerificationStatus)}
                              </span>
                            )}
                          </div>
                        )}

                        {(ev.fromDueAt || ev.toDueAt) && eventTypeKey !== "created" && (
                          <div className="history-diff-row">
                            {ev.fromDueAt && (
                              <>
                                <span className="pill pill-subtle">
                                  {formatInWorkspaceTimezone(
                                    ev.fromDueAt,
                                    workspaceTimezone,
                                    locale,
                                    calendarSystem,
                                  )}
                                </span>
                                <span className="history-diff-arrow" aria-hidden="true">
                                  <ArrowForwardIcon size={12} className="rtl-flip" />
                                </span>
                              </>
                            )}
                            {ev.toDueAt && (
                              <span className="pill badge-warn">
                                {formatInWorkspaceTimezone(
                                  ev.toDueAt,
                                  workspaceTimezone,
                                  locale,
                                  calendarSystem,
                                )}
                              </span>
                            )}
                          </div>
                        )}

                        {ev.postponeReason && (
                          <p className="history-reason-note">{ev.postponeReason}</p>
                        )}
                        {extractCancellationReason(ev.metadataJson) && (
                          <p className="history-reason-note">
                            {extractCancellationReason(ev.metadataJson)}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
