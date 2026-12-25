# Calendar integration

Calendar connections import meetings into a workspace so they appear in
Today's meetings timeline, the Calendar screen, and meeting reminders. Import
is read-only: TeamBin never writes to a calendar.

## Code

| Layer | Location |
| --- | --- |
| Adapter trait | `CalendarClient` in `src-tauri/src/infrastructure/calendars.rs` (`HttpCalendarClient` implementation) |
| Use cases | `src-tauri/src/application/calendars.rs` |
| Commands | `src-tauri/src/commands/calendars.rs` (`calendar_*`) |
| Frontend client | `src/lib/tauri/calendars.ts` |
| UI | `src/components/calendar/` (connections panel, calendar views), `src/components/today/useCalendarSync.ts` (auto-sync) |
| Tables | `calendar_connections`, `calendar_events` |

## Providers

| `provider` | Source | Authentication |
| --- | --- | --- |
| `ics` | ICS/iCal feed URL (`https://`, `http://`, `webcal://`), or a one-off file import via `calendar_import_ics` (`local://ics`) | Optional username/password |
| `caldav` | CalDAV calendar URL, fetched as ICS | Optional username/password |
| `google` | Google Calendar ID (Calendar API v3 events) | Access token |
| `outlook` | Microsoft Graph `me/calendarView` | Access token |
| `exchange` | Exchange Web Services (`FindItem`); defaults to `https://outlook.office365.com/EWS/Exchange.asmx` | Username/password |

The dialog for a new connection offers `ics`, `exchange`, `activesync`, and
`imap`. `caldav`, `google`, and `outlook` exist only in the backend; for Google
and Outlook users paste the calendar's private iCal link. Nothing renews an
access token, so `google` and `outlook` need a sign-in flow before they can be
offered.

Credentials are stored in the credential vault and referenced by
`calendar_connections.credential_ref` (see [Security](../architecture/security.md)).

## Behavior

- `calendar_connection_sync` fetches events within a time window and upserts
  them by `(connection, external_uid)`. Recurring instances are flagged
  `is_recurring`; attendees and organizer are stored when available.
- A meeting that the calendar cancelled moves to `skipped`, and
  `calendar_events.cancelled_at` records that sync did it. It counts as cancelled
  when the calendar marks it so, or when it has not ended yet and is missing from
  a complete answer. A cut-off answer never cancels by absence, and neither does
  IMAP, which only reads invitations.
- If the calendar lists the meeting again, it goes back to `planned`. Sync does
  not touch `done`, a meeting the user skipped, or one the user reopened after
  the calendar cancelled it. Meetings that only came from an imported file
  (`is_imported`) are never cancelled by absence.
- Auto-sync runs from the frontend at a user-chosen interval (minutes).
- Each event has a `control_status` the user can set from the UI:
  `planned`, `attending`, `prepared`, `done`, or `skipped`. `done` and
  `skipped` cancel the meeting reminder. The calendar and Today show `skipped`
  meetings as cancelled, apart from the live ones and outside their count.
- `calendar_event_create_task` turns a meeting into a TeamBin task.
- Errors are classified as invalid source, unauthorized, firewall/VPN blocked,
  remote HTTP status, request failure, or parse failure.

## Tests

ICS and EWS parsing have fixture tests in
`src-tauri/src/infrastructure/calendars.rs`; what a sync does to stored meetings
is covered by `src-tauri/src/tests/calendars.rs`; UI behavior is covered by
`CalendarView.test.tsx`, `TodayMeetingsTimeline.test.tsx`, and
`TodayTimelineSyncBar.test.tsx`.
