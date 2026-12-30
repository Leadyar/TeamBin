# Data, backup, and privacy

## Where your data is

Everything is in one folder on your computer:

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/com.teambin.desktop/` |
| Windows | `%LOCALAPPDATA%\com.teambin.desktop\` |
| Linux | `~/.local/share/com.teambin.desktop/` |

It holds the database (`teambin.sqlite3`), attached files (`attachments/`),
backups (`backups/`), and the encrypted vault for tokens and passwords
(`.secrets.vault`, with its key in `.secrets.key`). The documents library is in
the folder you chose for it.

The database itself is not encrypted. Turn on disk encryption (FileVault,
BitLocker, or LUKS), because this folder holds notes about people.

## If you used TeamPulse

TeamBin was called TeamPulse up to its first beta, `v0.1.0-beta.1`. Quit
TeamPulse and start TeamBin. The first start copies your data, saved sign-ins,
paired devices, and backups. If TeamPulse is still open, TeamBin says so and
copies nothing.

- The theme, working hours, and automatic sync times are not copied. Set them
  again.
- The old folder, `com.teampulse.desktop`, stays as it was and keeps its size.
  Delete it when you are sure that nothing is missing.
- **Do not go on working in TeamPulse.** Later changes there do not arrive in
  TeamBin, and both apps would sync as the same device. Install TeamBin on your
  other devices, too.

## Create a backup

Open **More › Settings & Widgets › Data & backups**, choose a protection, and
press **Create verified backup**.

| Protection | Meaning |
| --- | --- |
| Plain | A readable folder. Anyone who can open it can read it. |
| Passphrase | Encrypted. If you lose the passphrase, the backup is lost. |
| Protected by this app | Encrypted with a key kept in the data folder. If that folder is lost, so is the key. The TeamPulse beta calls this "OS Keychain-protected". |

Each backup is checked with SHA-256 before a restore, and the app saves a copy
of the current data first. To undo a restore, restore that copy: it is at the
top of the backup history.

In the TeamPulse beta, a restore also replaces the backup history, so newer backups
and the copy are missing from the list. Their files are still in the `backups/`
folder.

A backup can be restored **only in the installation that made it**. It protects
you from mistakes and failed updates, not from a lost computer. For that, keep a
copy of the whole data folder, as described next.

## Move to another computer

1. Quit TeamBin on both computers.
2. Copy the whole data folder to the same place on the new computer.
3. Start TeamBin there.

The copy contains your vault and its key. Move it over a channel you trust and
delete leftovers.

## What leaves your computer

There is no TeamBin server, account, or telemetry. If you connect nothing and
pair no device, the app only asks GitHub for a newer version. In full:

| What | When | Turn it off |
| --- | --- | --- |
| A request to GitHub for the list of TeamBin releases, without any of your data | At the start and once a day | **More › Settings › General › Updates › Check automatically** |
| Device name, ID, platform, and port, sent on the local network every five seconds | While a device is paired, or for 15 minutes after you create a pairing code | Remove your paired devices |
| This device's public key and address, registered with n0's public servers so your devices can find each other | The same | **More › Sync & Devices › Advanced settings › Sync over the internet**: disabled |
| Requests to Jira, calendars, and mail | After you connect them | Remove the connection |
| A person's activity, or document titles and up to 1,500 characters of each document, sent to Anthropic | Only when you run the AI features, after you turn on a consent for each | Off by default |

**The TeamPulse beta is different:** it does both sync steps from the first start,
also without a paired device.

The AI features use the Claude Code command-line tool installed on your
computer and your own account.

Technical details: [Security model](../architecture/security.md).
