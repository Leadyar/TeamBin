# Install TeamBin

TeamBin is in beta. Installers are on the
[releases page](https://github.com/Leadyar/TeamBin/releases).

## Pick a file

| System | File | Notes |
| --- | --- | --- |
| macOS 11 or newer (Apple Silicon and Intel) | `.dmg` (universal) | |
| Windows 10 or newer (x64) | `.exe` or `.msi` | |
| Linux (x86_64) | `.deb`, `.rpm`, or `.AppImage` | Make the `.AppImage` executable first. |
| Android 7 or newer | none | [Build it from source](../development/android.md). |

There are no ARM builds for Windows or Linux.

## Get past the first-start warning

The installers are not signed with a paid certificate, so the system warns you
once.

| System | What to do |
| --- | --- |
| macOS | Open the app once, then choose **System Settings › Privacy & Security › Open Anyway**. |
| Windows | In the SmartScreen window choose **More info › Run anyway**. |

If you would rather not run an unsigned installer,
[build from source](../development/setup.md).

## Check the download (optional)

On the releases page, open **Assets**: GitHub shows a `sha256` value next to each
file. Compare it with your copy:

| System | Command |
| --- | --- |
| macOS | `shasum -a 256 <file>` |
| Windows (PowerShell) | `Get-FileHash <file>` |
| Linux | `sha256sum <file>` |

A match means that the download is complete and unchanged. It does not replace a
signature.

## Know before you start

- **Updates.** TeamBin tells you about a new version and what changed in it. If
  you agree, it installs the version and restarts. Your data stays, but
  [create a backup](data-and-backup.md#create-a-backup) first. Versions up to
  `0.1.0-beta.3` cannot do this: install the next one by hand.
- **Release or pre-release.** Choose in **More › Settings › General › Updates**
  whether you also get beta versions. If you installed a beta, you do.
- **Backups are not portable yet.** A backup can be restored only in the
  installation that made it. To change computers,
  [copy the data folder](data-and-backup.md#move-to-another-computer).
- **Sync does not carry files.** Files attached to tasks, meetings, and
  post-mortems stay on the device where you added them. The documents library
  is not synced.
- **Use the same version on all your devices.**
- **The TeamPulse beta, `v0.1.0-beta.1`, uses the network from the first start** to look for your
  other devices, even if you never pair one. Later versions wait until you pair.
  See [what leaves your computer](data-and-backup.md#what-leaves-your-computer).

Next: [First steps](first-steps.md).
