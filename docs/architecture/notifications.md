# Notifications

TeamBin raises reminders for upcoming meetings and for Jira status changes
on linked tasks, on both desktop and Android. Notifications are stored in
SQLite, synced between paired devices, and delivered once per device.

## Components

| Layer | Location | Responsibility |
| --- | --- | --- |
| Domain | `src-tauri/src/domain/notifications.rs` | Group keys, platforms, statuses, OS-mode and importance validation. |
| Application | `src-tauri/src/application/notifications.rs` | List/count/read/cancel/reschedule, meeting reconciliation, Jira notifications, dispatch. |
| Infrastructure | `src-tauri/src/infrastructure/notifications.rs` | Desktop OS toasts; Android bridge via JNI (channels, alarms, permission). |
| Android | `src-tauri/gen/android/app/src/main/java/com/teambin/desktop/` | `NotificationBridge.kt`, `NotificationAlarmReceiver.kt`, `MainActivity.kt`. |
| Commands | `src-tauri/src/commands/notifications.rs` | 18 `notification_*` commands ([reference](commands.md)). |
| UI | `src/components/notifications/` | Notification center, header bell menu, per-group controls. |

## Model

- **Groups:** `calendar_meeting` and `jira_status`.
- **Sources:** `calendar_event`, `task_instance`, or `custom`.
- **Status:** `scheduled` → `notified`, or `cancelled`. Read state is tracked
  per item (`is_read`, `read_at`).
- **Preferences** (`notification_group_preferences`, one row per platform and
  group): `enabled`, `lead_minutes` (default 10), `delay_seconds`,
  `os_notification_mode` (`always`, `when_unfocused`, `never`), and
  `android_importance` (`high`, `default`, `low`). Defaults are seeded with
  deterministic IDs (`desktop:calendar_meeting`, …) so every device agrees.
- **Deliveries** (`notification_device_deliveries`) are device-local and not
  synced, so each device shows an OS notification at most once.

## Lifecycle

1. **Scheduling meeting reminders.** `reconcile_calendar_meeting_notifications`
   runs at startup, every 5 minutes, and after each applied sync. For each
   upcoming, non-all-day event it upserts `cal_meeting:<event-id>` with
   `alert_at = starts_at − lead_minutes`. It never creates a new reminder for a
   meeting that has already started, and cancels reminders for events marked
   skipped or done, removed events, or a disabled group.
2. **Jira notifications.** Jira sync records a notification when a linked
   issue's status changes or when the issue is deleted in Jira (404).
3. **Dispatch.** A 2-second loop in `lib.rs` (woken early by
   `notification_notify`) calls `dispatch_due_notifications`: due items become
   `notified`, a delivery row is written, and an OS notification is shown
   unless the group is disabled, the item is stale, or the OS mode suppresses
   it.
4. **Android.** Scheduled reminders are also registered as exact alarms so they
   fire while the app is in the background. Tapping a notification stores a
   pending open target that the UI reads with
   `notification_consume_pending_open`.

## App icon

Every OS finds the TeamBin icon in its own way:

- **macOS** takes the name and the icon from the app bundle that sends the
  notification. `tauri dev` runs a bare binary, so `src-tauri/src/main.rs` wraps
  it in `target/debug/TeamBin.app`, with the icon and the `Info.plist` of the
  real app. macOS asks for the microphone and camera in the name of the app that
  started `tauri dev` (the terminal or the IDE).
- **Windows** takes them from the app ID, `com.teambin.desktop`. The installer
  puts it on the Start menu shortcut, and each notification registers its name
  and icon under `HKCU\Software\Classes\AppUserModelId`, so it also works
  without the installer.
- **Linux** gets the icon as a file path in `notify-send --icon`.
- **Android** shows `ic_notification` (one colour) in the status bar and the
  launcher icon in the notification.

For Windows and Linux, the app writes `notification-icon.png` to its cache folder.

## Localization

Stored `title` and `body` are always English (the canonical locale), rendered
from `src/locales/en.json`, so paired devices using different languages never
rewrite each other's rows during sync. Text is localized when shown: the
frontend's `localizeNotification` (in-app lists) and Rust's
`localize_notification` (OS notifications and Android alarms) render title and
body from `payload_json` in the current UI language, reported by the frontend
through `app_locale_set`. Custom notifications keep their stored text. See
[Localization](../development/i18n.md#backend-text).

## Tests

`src-tauri/src/tests/notifications.rs` and
`src/components/notifications/notifications.test.ts`.
