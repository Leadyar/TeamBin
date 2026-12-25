# Troubleshooting

| Problem | What to do |
| --- | --- |
| macOS or Windows refuses to open the app | See [Get past the first-start warning](install.md#get-past-the-first-start-warning). |
| "TeamBin is already running" | Open it from its icon in the menu bar or system tray. An installed app and `npm run desktop` share one data folder, so only one can run. |
| "This data was last used by a newer version" | Install the newest version. Nothing was changed. |
| Data from a build before the first beta does not open | Only databases that reached version 31 can be opened. |
| A server's certificate was blocked | Compare the fingerprint with your IT team, then trust it under **Settings & Widgets › Certificates**. |
| A calendar link stops working | The owner may have reset it. Copy the private iCal link again from the calendar's settings. |
| The `5` key does not open the Inbox | A bug in the TeamPulse beta; it is fixed in later versions. |
| Two devices do not find each other | Use the same version on both and try the same Wi-Fi network first. Sync between separate networks has not been fully tested. |
| An attached file is missing on the second device | Files are not synced, only their details. Open it on the device where you added it. |
| `npm run dev` opens but every action fails | That starts only the interface. Use `npm run desktop`. |

## Start fresh

Quit the app and move the [data folder](data-and-backup.md#where-your-data-is)
somewhere else. The next start shows the welcome screen. Move the folder back
to return to your data.

## Report a problem

[Open a bug report](https://github.com/Leadyar/TeamBin/issues/new/choose) with
your system, the version at the bottom of the **More** menu, and the steps.

Do not attach your database, a backup, or screenshots with real people's names.
Repeat the problem in the sample workspace if you can.
