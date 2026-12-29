# 0020. Voices in an online meeting are separated by their source

- Status: accepted
- Date: 2026-12-29

## Context

A transcript did not say who spoke. In an online meeting the user speaks into
the microphone, and everyone else is played by the computer.

## Decision

- **Two sources, two recognizers.** The microphone is "me", the computer's sound
  is "others". Both share one model in memory and one clock; silence fills the
  gaps while the computer plays nothing.
- **The computer's sound comes from a Core Audio process tap** (macOS 14.4 and
  later), looked up at run time so that older systems still start the app. It
  needs the "System Audio Recording" permission, not screen recording.
- **It is on by default and has a switch** beside its live level, because every
  sound of the computer is included. The audio is not stored, as before.
- **The speaker is part of the line's text**, so no schema change is needed.

## Consequences

- With loudspeakers the microphone hears the others too, and their words can
  appear twice. The app recommends headphones. The system's echo cancellation is
  not used, because it lowers the volume of the meeting itself.
- macOS delivers silence when permission is missing and does not say so. The
  app shows a hint when nothing was heard for a while.
- Lines are marked by source. People are not recognized.
- An older version of TeamBin on a synced device shows the marker as text.
