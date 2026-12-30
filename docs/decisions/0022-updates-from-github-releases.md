# 0022. Updates from GitHub releases

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Users had to look for new versions themselves and install them by hand. Releases
are already built and published on GitHub, and most of them are betas.

## Decision

- **Tauri's updater plugin** downloads an update, checks its signature, and
  installs it. The signature must also name the version, so an old installer
  cannot be passed off as a new one.
- **Two channels.** Rust reads the release list from the GitHub API and picks the
  newest version of the channel. *Release* leaves out everything that GitHub or
  the version number calls a pre-release. *Pre-release* gets both. An installed
  beta starts on *Pre-release*, any other version on *Release*.
- **Never an older version,** also after a change of channel, because it could not
  open the migrated database.
- **The user agrees first.** The app checks at the start and once a day, and shows
  the notes. The download starts only after **Update and restart**. *Later* hides
  that version until the user opens it in the settings.
- **Before the restart** the app closes the database and unlocks the data folder,
  because the new process starts before the old one has ended.

## Alternatives considered

- **`releases/latest/download/latest.json`,** the usual address for the plugin:
  GitHub leaves pre-releases out of it, so betas would never update.
- **Download in the background before asking:** rejected, because the user should
  read what changed first.

## Consequences

- The app now contacts GitHub without a connected service. A switch turns it off.
- Losing the signing key ends updates for all installed apps.
- GitHub allows 60 unauthenticated requests an hour for each IP address. A large
  office behind one address could reach that; the check then fails quietly.
- macOS builds have no Apple Developer signature, so macOS may ask again for
  access to the microphone after an update.
