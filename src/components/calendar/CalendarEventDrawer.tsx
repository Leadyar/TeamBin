import { useEffect, useState } from "react";
import { openExternalUrl, type QuickCreatedTask } from "../../lib/tauri";
import {
  controlCalendarEvent,
  createTaskFromCalendarEvent,
  type CalendarConnection,
  type CalendarControlStatus,
  type CalendarEvent,
} from "../../lib/tauri/calendars";
import { formatCommandError, formatMeetingTimeRange } from "../../lib/format";
import { formatMeetingDuration, parseAttendees } from "../../lib/timeline";
import { useI18n } from "../../lib/i18n";
import {
  CheckIcon,
  ClockIcon,
  EditIcon,
  MicIcon,
  FileTextIcon,
  LinkIcon,
  MapPinIcon,
  PlusIcon,
  RepeatIcon,
  UserIcon,
  UsersIcon,
  VideoIcon,
  XIcon,
} from "../shared/Icons";

type CalendarEventDrawerProps = {
  workspaceId: string;
  workspaceTimezone: string;
  event: CalendarEvent;
  connection?: CalendarConnection;
  onClose: () => void;
  onEventUpdated: (event: CalendarEvent) => void;
  onTaskCreated: (created: QuickCreatedTask) => void;
  onOpenLinkedTask: (taskId: string) => void;
  /** Opens the meeting's notes and action items on the Meetings screen. */
  onOpenMeetingNotes?: (event: CalendarEvent, transcript?: boolean) => void;
};

const CONTROL_STATUSES: CalendarControlStatus[] = [
  "planned",
  "attending",
  "prepared",
  "done",
  "skipped",
];

export function CalendarEventDrawer({
  workspaceId,
  workspaceTimezone,
  event,
  connection,
  onClose,
  onEventUpdated,
  onTaskCreated,
  onOpenLinkedTask,
  onOpenMeetingNotes,
}: CalendarEventDrawerProps) {
  const { locale, calendarSystem, t } = useI18n();
  const [status, setStatus] = useState<CalendarControlStatus>(event.controlStatus);
  const [notes, setNotes] = useState(event.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    setStatus(event.controlStatus);
    setNotes(event.notes ?? "");
    setError(null);
    setSavedNotice(null);
  }, [event]);

  async function handleSaveControl(nextStatus = status, showSuccess = true) {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await controlCalendarEvent({
        workspaceId,
        eventId: event.id,
        controlStatus: nextStatus,
        notes: notes.trim() || null,
      });
      onEventUpdated(updated);
      if (showSuccess) {
        setSavedNotice(t(($) => $.schedule.savedStatusSuccess));
        setTimeout(() => setSavedNotice(null), 3000);
      }
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateFollowup() {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await createTaskFromCalendarEvent({
        workspaceId,
        eventId: event.id,
        importance: "medium",
      });
      onEventUpdated(res.event);
      onTaskCreated(res.createdTask);
      setSavedNotice(t(($) => $.schedule.savedStatusSuccess));
      setTimeout(() => setSavedNotice(null), 3000);
    } catch (err) {
      setError(formatCommandError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={event.title}
      onClick={onClose}
    >
      <aside
        className="drawer-panel meeting-drawer-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="drawer-top meeting-drawer-header">
          <div className="drawer-title-row">
            <div className="drawer-title-main">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="meeting-drawer-eyebrow">
                  {connection && (
                    <span
                      className="calendar-conn-swatch"
                      style={{ backgroundColor: connection.color }}
                    />
                  )}
                  <span className="meeting-conn-name">
                    {connection?.name ?? t(($) => $.schedule.meetingDetailTitle)}
                  </span>
                  {Boolean(event.allDay) && (
                    <span className="meeting-allday-chip">
                      {t(($) => $.common.allDay)}
                    </span>
                  )}
                  {Boolean(event.isRecurring) && (
                    <span className="meeting-recurring-chip" title={t(($) => $.today.recurringMeetingTooltip)}>
                      <RepeatIcon size={12} />
                      <span>{t(($) => $.today.recurringBadge)}</span>
                    </span>
                  )}
                </div>
                <h2 className="meeting-drawer-h2" dir="auto">
                  {event.title}
                </h2>
              </div>
            </div>
            <button
              type="button"
              className="modal-close-btn meeting-drawer-close"
              onClick={onClose}
              aria-label={t(($) => $.common.close)}
            >
              <XIcon size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="drawer-body meeting-drawer-body">
          {error && <div className="alert alert-error">{error}</div>}
          {savedNotice && <div className="alert alert-success">{savedNotice}</div>}

          {/* Time, Location & Video CTA */}
          <div className="drawer-card meeting-overview-card">
            <div className="meeting-overview-top">
              <div className="meeting-overview-time-group">
                <span className="meeting-time-icon-wrap" aria-hidden="true">
                  <ClockIcon size={16} />
                </span>
                <div className="meeting-time-details">
                  <span className="meeting-time-text">
                    {formatMeetingTimeRange(
                      event.startsAt,
                      event.endsAt,
                      Boolean(event.allDay),
                      workspaceTimezone,
                      locale,
                      calendarSystem,
                    )}
                  </span>
                  {!Boolean(event.allDay) && (
                    <span className="meeting-duration-chip">
                      {formatMeetingDuration(event.startsAt, event.endsAt, locale)}
                    </span>
                  )}
                </div>
              </div>

              {event.meetingUrl && (
                <a
                  href={event.meetingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-primary btn-sm meeting-join-btn"
                  onClick={(e) => {
                    e.preventDefault();
                    if (event.meetingUrl) {
                      void openExternalUrl(event.meetingUrl);
                    }
                  }}
                >
                  <VideoIcon size={14} />
                  <span>{t(($) => $.schedule.joinMeeting)}</span>
                </a>
              )}
            </div>

            {(event.location || event.organizer) && (
              <div className="meeting-overview-secondary">
                {event.location && (
                  <div className="meeting-sec-row" title={event.location}>
                    {/^https?:\/\//i.test(event.location.trim()) ? (
                      <LinkIcon size={13} className="meeting-sec-icon" />
                    ) : (
                      <MapPinIcon size={13} className="meeting-sec-icon" />
                    )}
                    <span className="meeting-sec-label">{t(($) => $.schedule.locationLabel)}:</span>
                    {/^https?:\/\//i.test(event.location.trim()) ? (
                      <a
                        href={event.location.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className="meeting-sec-val meeting-link"
                        dir="ltr"
                        onClick={(e) => {
                          e.preventDefault();
                          void openExternalUrl(event.location!);
                        }}
                      >
                        {event.location}
                      </a>
                    ) : (
                      <strong className="meeting-sec-val" dir="auto">
                        {event.location}
                      </strong>
                    )}
                  </div>
                )}
                {event.organizer && (
                  <div className="meeting-sec-row" title={event.organizer}>
                    <UserIcon size={13} className="meeting-sec-icon" />
                    <span className="meeting-sec-label">{t(($) => $.schedule.organizerLabel)}:</span>
                    <strong className="meeting-sec-val" dir="auto">
                      {event.organizer}
                    </strong>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Description & Agenda */}
          {event.description && (
            <div className="drawer-card meeting-desc-card">
              <div className="drawer-card-head">
                <span className="drawer-card-label">
                  <FileTextIcon size={14} />
                  <span>{t(($) => $.schedule.agendaLabel)}</span>
                </span>
              </div>
              <div className="meeting-desc-text" dir="auto">
                {event.description}
              </div>
            </div>
          )}

          {/* Attendees */}
          {parseAttendees(event.attendees).length > 0 && (
            <div className="drawer-card meeting-attendees-card">
              <div className="drawer-card-head">
                <span className="drawer-card-label">
                  <UsersIcon size={14} />
                  <span>
                    {t(($) => $.common.attendees)} ({parseAttendees(event.attendees).length})
                  </span>
                </span>
              </div>
              <div className="meeting-attendees-drawer-list">
                {parseAttendees(event.attendees).map((attendee, idx) => (
                  <div key={idx} className="meeting-attendee-drawer-item">
                    <span className="meeting-attendee-drawer-avatar">
                      {attendee.trim().charAt(0).toUpperCase()}
                    </span>
                    <span className="meeting-attendee-drawer-name" dir="auto">
                      {attendee}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Attendance Status Controls */}
          <div className="drawer-card meeting-status-card">
            <div className="drawer-card-head">
              <span className="drawer-card-label">
                <CheckIcon size={14} />
                <span>{t(($) => $.schedule.meetingControlLabel)}</span>
              </span>
              <span className={`meeting-status-current-badge status-${status}`}>
                {t(($) => $.schedule.meetingStatuses[status])}
              </span>
            </div>
            <div className="meeting-status-selector">
              {CONTROL_STATUSES.map((key) => {
                const isActive = status === key;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={saving}
                    className={`meeting-status-toggle-btn status-${key} ${isActive ? "active" : ""}`}
                    onClick={() => {
                      setStatus(key);
                      void handleSaveControl(key, false);
                    }}
                  >
                    {isActive && <CheckIcon size={12} />}
                    <span>{t(($) => $.schedule.meetingStatuses[key])}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Notes */}
          <div className="drawer-card meeting-notes-card">
            <div className="drawer-card-head">
              <span className="drawer-card-label">
                <EditIcon size={14} />
                <span>{t(($) => $.schedule.meetingNotesLabel)}</span>
              </span>
              {onOpenMeetingNotes && (
                <span className="mt-event-actions">
                  <button type="button" className="sx-btn is-sm" onClick={() => onOpenMeetingNotes(event, true)}>
                    <MicIcon size={14} />
                    <span>{t(($) => $.meetingsPage.transcript.title)}</span>
                  </button>
                  <button type="button" className="sx-btn is-sm" onClick={() => onOpenMeetingNotes(event)}>
                    {t(($) => $.meetingsPage.openMeetingNotes)}
                  </button>
                </span>
              )}
            </div>
            <div className="meeting-notes-input-box">
              <textarea
                id="meeting-prep-notes"
                rows={4}
                dir="auto"
                className="meeting-notes-textarea"
                value={notes}
                placeholder={t(($) => $.schedule.meetingNotesPlaceholder)}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Sticky Drawer Footer */}
        <div className="meeting-drawer-footer">
          {event.linkedTaskId ? (
            <button
              type="button"
              className="meeting-footer-btn-secondary"
              onClick={() => {
                onClose();
                onOpenLinkedTask(event.linkedTaskId!);
              }}
            >
              <LinkIcon size={14} />
              <span>{t(($) => $.schedule.openFollowupBtn)}</span>
            </button>
          ) : (
            <button
              type="button"
              className="meeting-footer-btn-secondary"
              disabled={saving}
              onClick={() => void handleCreateFollowup()}
            >
              <PlusIcon size={14} />
              <span>{t(($) => $.schedule.createFollowupBtn)}</span>
            </button>
          )}

          <button
            type="button"
            className="btn-primary meeting-footer-btn-primary"
            disabled={saving}
            onClick={() => void handleSaveControl(status, true)}
          >
            <CheckIcon size={14} />
            <span>{saving ? "…" : t(($) => $.schedule.saveMeetingBtn)}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
