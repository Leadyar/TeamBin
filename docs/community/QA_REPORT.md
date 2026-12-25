# QA report

Checks on 2026-12-25 for the unreleased changes after `v0.1.0-beta.1`. The list
of changes is in the [changelog](../../CHANGELOG.md).

## Results

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build`, `npm run i18n:check` | Pass |
| `npm run test` | 440 passed in 76 files (415 in 67 before) |
| `cargo test` (macOS) | 287 passed, 1 ignored (278 before) |
| `npm run docs:check` | No broken links or headings |
| External links in the Markdown | All answered |
| Issue forms and workflows | Valid YAML; form fields checked |
| Interface names used in the guides | Compared with `src/locales/en.json` |
| Secrets and private data in the documentation change | None found by a pattern search |
| Published macOS installer | Downloaded and inspected, not started: universal, macOS 11 or newer, ad hoc signature |

## Tried in the running app

A development build with its own identifier and data folder, on macOS:

- The welcome screen, the sample workspace, Today, Follow-ups, Calendar, 1:1s,
  post-mortems, and both reports open and show data.
- A new installation has no open network socket.

## Problems found and fixed

All of these are in `v0.1.0-beta.1`, too.

| Problem | Effect |
| --- | --- |
| A restore replaced the backup history | The safety copy made just before could not be found, so a restore could not be undone |
| A restore that failed closed the database | The app did not work until a restart |
| Deleting a team, a person, or a saved report did not ask first | One click deleted it |
| A review, note, or follow-up that could not be saved emptied its form | The text was lost |
| A task completed without a start counted as done, open, and reopened at once | Reports showed a completion rate that was too low |
| A 1:1 opened from a person's profile ignored the previous 1:1 | The brief covered the last 30 days instead |
| Failed notification actions showed nothing | A reminder seemed to be set |
| After a restore, sync and reminders stopped | Until a restart |
| The app used the network before a device was paired | It announced its name to the local network |
| Two dialogs named the OS keychain | Secrets are in an encrypted vault |
| The README said that there is no employee score | Personal reports show one, with its inputs |
| The welcome screen opened on pairing, `5` did not open the Inbox | Confusing first minutes |

## Not verified

- Installing on Windows, Linux, or a second Mac
- Jira, calendars, and mail against live servers
- Pairing and sync between two real devices after the network change
- Sync between separate networks
- Android on a device
- How the issue forms look on GitHub; that is visible only after a push
- Community rules on Reddit, which were read through third-party pages

## Community documents (2026-12-25)

A second round, for the pages about governance, contributors, and strategy. The app's
code did not change; the landing page has a new first line.

| Check | Result |
| --- | --- |
| `npm run docs:check` | No broken links or headings |
| External links | 38 of 41 answered. GitHub Discussions and the landing page do not exist yet; virgool.io could not be reached from the test network. |
| Forms and workflows | Valid YAML |
| Files named in the twenty prepared tasks | All exist, except the one test file that a task asks for |
| Problems in the prepared tasks | Read in the code; task 3, about dialogs, was also confirmed with a temporary test of `Modal` |
| Labels in the prepared tasks | All are in [GitHub profile](GITHUB_PROFILE.md#labels) |
| `npm run typecheck`, `npm run test`, `npm run i18n:check` | Passed; 440 tests |
| `cargo test` (macOS) | 287 passed, 1 ignored |
| Secrets, private drafts, license | Nothing found by a pattern search; `LICENSE` is unchanged |

**Not checked:** the setup guide on a new computer, on Windows, and on Linux; the
Persian page by a second reader; the settings on GitHub, which need the maintainer.
