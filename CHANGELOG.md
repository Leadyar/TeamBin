# Changelog

Notable changes to TeamBin. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Everything up to the
first beta, which was still called TeamPulse, is under `0.1.0-beta.1`, grouped by
milestone.
Planned work is in the [roadmap](docs/product/roadmap.md).

## [Unreleased]

## [0.1.0-beta.4]

### In short

- TeamBin updates itself from now on. Install this version by hand once.
- New task statuses: Ready for QA and Blocked. Stage times are measured in one way.
- Record a conversation without a meeting, and get transcripts of meetings.
- Documents: a Markdown editor, a new picker, and a right-click menu.
- Work location and hourly leave.
- A calmer design on every page.

### Updates inside the app (2026-12-30)

- TeamBin checks GitHub for a new version at the start and once a day, and shows what
  changed. If you agree, it downloads and installs the version and restarts.
- Choose in Settings › General › Updates between finished releases and pre-releases,
  check by hand, or turn the automatic check off.
- Versions up to 0.1.0-beta.3 cannot update themselves: install this one by hand.

### Right-click in the document library (2026-12-30)

- Right-click the empty space of the library to add a folder there, open the location in
  Finder or the file manager, or switch between list and grid. A folder's menu can open it
  on the computer too.
- Files dragged in from the computer now land in the folder under the pointer on macOS
  Retina screens. The drop message stays in the window on long lists, and a folder with
  little in it has more room to drop files.

### Quieter pages in the More menu (2026-12-30)

- All pages start with a short title and their actions. The workspace name, the texts that
  explain the page and the counts that the tabs already show are gone.
- Jira shows the last sync only when it failed; otherwise it is in the tooltip of Sync Issues.
- Archive uses the month button of Calendar. The Team list shows only the contact details that
  are filled in.

### Quieter Follow-ups, Review and Inbox (2026-12-30)

- These pages no longer repeat the workspace name or show empty counts under the title.
  Follow-ups shows only what is overdue, and Review only what waits for a decision.
- The hint of each Review group is in the tooltip of its heading.
- Inbox has the same refresh button as the other sync buttons, and the same tabs. The time of
  the last check is in the tooltip.

### Quieter Calendar page (2026-12-30)

- The month is now between its previous and next buttons, in one pill. Today shows beside it
  only when another month is open.
- Calendar and Jira have the same separate sync buttons as Today.
- The month has one rounded frame, and today has a filled number. The key at the bottom shows
  only on narrow screens, where days have dots.

### Quieter day banner on Today (2026-12-30)

- The banner shows the date and one meeting: the current one, or else the next one. The
  workspace name, the year and the clock on the timeline are gone.
- The timeline runs from left to right in every language, with fewer hour labels. A day
  without meetings has no timeline and no empty meetings card.
- Calendar and Jira each have their own sync button. The last sync time is in its tooltip; a
  dot marks a late sync, and a stopped one says Paused.

### One header design on every page (2026-12-30)

- Follow-ups, Review, Archive, Documents, Jira and Calendar show their actions in a notch at
  the corner of the card, like Today, with round buttons and the same spacing.
- The main action of each page uses the new main button. In Jira this is Sync Issues.
- Cards have the same larger corners across these pages, Settings, Team, 1:1s and Sync.

### Calmer Today screen (2026-12-29)

- Today suggests one next step: the longest overdue 1:1 with someone who is here
  today, with a button that opens it. "Not now" hides it until tomorrow. It is a
  rule over your 1:1 schedule and uses no AI.
- Task rows on Today no longer show a priority colour bar or a red dot.
- The tooltip of a person on a task row stays inside the window, and long tooltips wrap.
- New Task and the filter sit in a notch at the top corner of the task card on Today, as a
  main button with a short hover animation and a round icon button. The tabs, the buttons
  and the notch share one spacing, and the corners of all cards on Today match them.
- Board stages use the segmented control. "Needs you today" and today's meetings
  are plain rows, and the current meeting is no longer announced twice.

### 1:1 window as a sheet, shared glass and controls (2026-12-29)

- The 1:1 and meeting note window has Close, the title and Save at the top, and
  its fields are grouped in rows. The preparation panel can be hidden.
- Each AI talking point has its own Add button, and pressing it again takes the
  point back out of the agenda. AI analysis still starts only when you ask for it.
- The top bar, all of its menus and the library window share one glass style, which
  turns solid when the system asks for less transparency. Segmented controls,
  button corners and flat primary buttons now match across the app.

### Calendar connection details (2026-12-29)

- Each calendar in the settings shows why its last sync failed on this computer, until a sync
  succeeds, and what the mail server sees: device ID, device type, and user agent.
- Exchange ActiveSync connections report the device type `iPhone`, also those made in
  TeamPulse. Your company may ask to approve the device again.

### One window to select files and folders (2026-12-29)

- Every place that selects documents or folders of the library now opens the window of the task
  picker: moving and copying, a folder's location, a source's target folder, and recordings.
  Folders start closed and open one level at a time.
- "New folder" in that window adds a folder in the open one.

### Record a conversation without a meeting (2026-12-29)

- A microphone in the top bar records a talk that is not in the calendar. Its text is saved as a
  document in a folder of the file manager, which is chosen once and can be changed.
- Without a library folder, a reachable one, or a folder for recordings, the button leads to the
  step that is missing. A recording without any speech leaves no document.

### Work location and hourly leave (2026-12-29)

- A person's Availability tab records where they work: on site or remote for each weekday, and
  single dates that differ. It counts both for the period, and the profile shows today's location.
- Leave can be for part of a day, with a start and an end time. It is listed with the other leave
  and added up in hours. That day still counts as a working day in the reports.

### Microphone and meeting sound apart (2026-12-29)

- The meeting recorder listens to two sources: "Microphone", and "Meeting", the sound the computer
  plays. Each has its own live bar, and the transcript marks each line with its source. A switch
  turns the meeting sound off. Needs macOS 14.4 or later; macOS asks for permission the first time.
- Use headphones: with loudspeakers the microphone hears the meeting too.
- The recorder takes much less space. Its explanation moved to the information icon.

### Recording a meeting no longer blocks the app (2026-12-29)

- A meeting recording goes on when its note is closed. Choose "Keep working" (or click outside the
  note), and a floating recorder stays above every page and workspace. It shows the meeting, the
  time, the voice, and the last words, and can be dragged.
- From the floating recorder you can stop the recording or go back to the meeting.
- One meeting is recorded at a time: another note says which one is running.

### Markdown editor in the Document center (2026-12-28)

- Markdown files can be edited in the app: choose "Edit" in the preview pane, the right-click
  menu, or the document's details. The editor shows the text and the result side by side, with a
  toolbar, list continuation, and Cmd/Ctrl+S. Notes and decisions use the same editor.
- Every paragraph, list, and table is shown right to left or left to right by its own language,
  also when a Persian sentence starts with an English word. Code always reads left to right.
  Buttons switch the whole text to one direction.
- The preview now shows the whole Markdown file, with nested lists, tables, checklists, and quotes.
- A save changes the library copy only, never the file in the source folder. If the file changed
  on disk in the meantime, the save is refused and your text stays in the editor.
- A document edited in the library is no longer overwritten when its source file changes; the new
  version is added as a separate document.

### New document picker (2026-12-28)

- "Attach document" in tasks and meeting notes opens a glass window over the page. Browse the
  Document center's folders or search everything, select several, and attach them at once.
- Folders start closed, and heavy folders are drawn in steps.
- The upload box in the task details has a matching look.
- Fixed: the assignee list closed again when it was opened right after the new task form.

### Blocked tasks (2026-12-28)

- New task status "Blocked" with its own section on the Today board and in the widget. A task
  can be blocked from any stage, and the details show since when.
- Jira statuses can be mapped to "Blocked" in Integrations → Jira → Settings. Linked tasks
  then follow their issue into the section and out of it.
- Reports list blocked tasks as blockers. Blocked time no longer counts as development,
  testing or release time.
- Task details show Blocked and Cancelled in a row below the five stages, so the labels and
  dates have more room.
- Fixed: the progress line in the task details was invisible for "Ready for QA".
- Fixed: "Ready for QA" was missing from the status filter on the Labels page.
- Update every paired device before syncing.

### Repair of old stage times (2026-12-28)

- New in Integrations → Jira → Settings: "Repair old stage times". It finds the times older
  versions made up and replaces them with the real ones from Jira. You see every change
  first, can leave tasks out, and a backup is made before anything is written.
- Times you entered stay, also start times that Jira sync had replaced with the creation
  date. Where Jira has no time, the stage is shown as not measured.
- Map your test statuses to "Ready for QA" and save before you run it.
- Fixed: a task completed twice without a reopen ended its work at the first completion.
- Fixed: a stage without a recorded beginning was measured from the task's creation.

### Scores for development, testing and deployment (2026-12-28)

- Each stage is scored by the share of completed tasks that kept to a time limit. Set the
  limits in Settings → Report thresholds. They start at 5 working days of waiting, 3 of
  development, 2 of testing and 1 of deployment.
- A stage that was not measured has no score, and each score says how many tasks it is
  based on.
- Waiting time is in the weekly report and never changes a personal score.
- New blocker: "Long in testing".
- Only tasks in progress can count as stalled. Before, tasks waiting for release made that
  score look better.
- Scores change with this version, so do not compare a new report with an older one. Saved
  reports stay as they are.

### One way to measure stage times (2026-12-28)

- Every report now measures the same four stages: waiting time, development time, testing
  time, and deployment time. They always add up to the total.
- The weekly report shows the median time in each stage and how many tasks it is based on.
  The personal report shows testing time on each task, per label, and in the daily chart.
- Work that testing sends back counts as development again. Before, only the first round
  counted.
- A stage a task did not go through is left out of averages. Before, it lowered them.
- Fixed: a task whose start or completion was corrected could look open again, or lose its
  release time.
- Fixed: "Avg days from creation to completion" counted from the start of work.

### Ready for QA status (2026-12-28)

- New: a task can be "Ready for QA", between "In progress" and "Ready for release", so
  testing time is separate from development time. The status is on the Today board, in the
  widget, in task reviews, in filters, and in the Jira status mapping.
- "Deployment" is now called "Ready for release".
- To measure testing for linked tasks, open the Jira settings and map your test statuses
  to "Ready for QA".
- Update every paired device. An older version cannot sync with this one.

### Correct stage times for tasks (2026-12-28)

- Fixed: the status history of Jira issues never loaded on Jira Data Center, so a linked
  task seemed to start when its issue was created. TeamBin now reads the full history and
  keeps every status change with its real time. If a history cannot be loaded, the sync
  names the issue.
- Fixed: when you moved a task forward, the form suggested times a few minutes after the
  start. It now suggests the current time for the new status, and leaves a skipped stage
  empty.
- Fixed: a task created as done got a made-up start and release time.
- Fixed: a task that was sent back lost its first round, or got a new start time.
- A start time you correct stays when Jira syncs again.

### A clearer follow-ups page (2026-12-27)

- **Start**, **Complete**, **Log update** and **Resolve** are labelled buttons now, not
  faint icons. After a change, a message names the follow-up and offers **Undo** where
  the change can be taken back.
- A follow-up can be completed without a summary. If you open it again, its earlier
  summary is kept.
- The board shows blockers and owners, and stays selected when you open another tab.
- High and urgent follow-ups say so in words, and the page uses one name, "follow-up",
  everywhere.
- Fixed: a click outside a dialog, or Escape, threw away what you had typed. The dialog
  now asks first, and one-key shortcuts no longer leave the page behind an open dialog.
- Fixed: when a dialog could not save, it showed "[object Object]" instead of the reason.
- Fixed: a filter from one tab also hid items in tabs that do not show that filter, and
  the filters could not be closed while one was active. The page now tells how many
  items are shown.
- Fixed: when follow-ups could not be loaded, the page looked empty. It now says so and
  offers to try again.
- Fixed: filters and open dialogs stayed when you changed the workspace, and changes made
  in the task drawer were not shown until you came back to the page.
- Fixed: a double click saved a change twice.
- Overdue is checked every minute while the page is open.
- The row menu works with the arrow keys, keyboard focus stays in an open dialog and
  returns afterwards, and buttons are larger on touch screens.

### A clearer review page (2026-12-27)

- The page has a new, calm layout. Each row shows only the task, its people and the
  time left. One task is open at a time, with its details, a note and the verdict.
  The first finished task opens by itself, and the next one follows after a verdict.
- An open task is compact: the note and the verdict are on one side, the details are
  beside them, and the note field grows with its text.
- The header says how many finished tasks wait for your decision. If unfinished work
  is late, it says so too, and a click opens the task that is late the longest.
- Unfinished tasks are sorted by due date, the nearest first.
- **Approve** and **Reject** are labelled buttons now, not two faint icons. After a
  verdict, a message names the task and offers **Undo**, which also takes back the
  review note and returns its text.
- The quality score appears once you write a note, because the two are saved together.
- An open task shows the last review note with its score, and opens a Jira issue from
  its key.
- An unsent review note is kept when you close it or open another page.
- Fixed: a review score is saved only when you choose one. Before, every note was
  saved with 5 of 5 unless you changed it, even a rejection. Older reviews keep
  their score; you can edit it in the task.
- Fixed: when a verdict could not be saved, trying again added the same review twice.
- Fixed: the two buttons of the note form were drawn on top of each other.
- Fixed: a verdict on a second task was ignored while the first one was saved, and
  errors were shown out of view. An error is now in the row of its task.
- Fixed: the filters could not be closed while one was active.
- Keyboard focus moves to the next task after a verdict, buttons are larger on touch
  screens, and small text is easier to read in the dark theme.
- On phones, page titles are at the start of the line again.

### Follow-up updates (2026-12-27)

- A single update on a follow-up can be deleted. The follow-up and its other
  updates stay.
- An open follow-up shows its original message in a tinted block, then its
  updates as a timeline from oldest to newest, then the outcome.
- The menu of a follow-up is no longer cut off in the board view, or hidden
  behind the next rows in the list, so "Delete" is always reachable.

### Meeting transcripts (2026-12-26)

- A meeting or 1:1 note can record the microphone and write a transcript while
  people speak. TinyASR recognizes 75 languages and variants on the device,
  including Persian and English mixed in one meeting.
- Post-mortems have a Transcript tab. A calendar event, and the current or next
  meeting on Today, open the transcript of their note with one click. Notes with
  a transcript are marked in the lists.
- The recorder shows the voice as a moving wave with a clock, and the transcript
  as a list with the time of each sentence.
- The audio is never stored or sent. The speech model of a language (about
  35 MB) is downloaded from Hugging Face the first time it is used.
- **License:** TeamBin is now under GPL-3.0-or-later, because TinyASR is. Versions
  up to 0.1.0-beta.3 stay available under the MIT license.

### The TeamBin logo in notifications (2026-12-26)

- Notifications on Windows and Linux show the TeamBin logo, and on Windows also
  the name of the app. On Android, the status bar shows the logo instead of a bell.
- On macOS, the development build shows the logo, too.

### Clearer dragging in the task list (2026-12-26)

- A task you drag to reorder is see-through now, so you can see where it will land.
  It keeps its look while it moves, with the assigned people in the same place, and
  the drop position is as high as the task. Dragging a task inside a label group
  works the same way; before, the task disappeared until you dropped it.

### New tasks start with your team (2026-12-26)

- When a default team is set in **Settings → General → My team**, the assignee list
  of a new task opens on that team. **Show other people** below the list adds
  everyone else, and search always covers everyone. The tray and widget do the same.

### The day at a glance on Today (2026-12-26)

- Today opens with the date and a ribbon of your working hours. Meetings are drawn
  to scale, overlapping meetings are stacked, and a marker shows the current time.
  Select a meeting to open it.
- The current meeting, with its **Join call** button, and the next one are above the
  ribbon. They are no longer repeated in the header of the meetings card.
- The section has a light tint of the workspace colour, and the ribbon shows when a
  calendar is connected.

### Cancelled meetings follow the calendar (2026-12-25)

- A meeting that was cancelled or removed in your calendar is now marked as
  skipped at the next sync, and its reminder is cancelled. Before, it stayed as
  planned. If the calendar restores the meeting, it becomes planned again.
- Your own choice stays: sync does not change a meeting you marked as done or
  skipped, or one you reopened after it was cancelled.
- Cancelling one meeting of a series no longer leaves it in place (iCal links), and
  no longer removes the whole series (IMAP).
- The Meetings page does not suggest notes for cancelled meetings.
- The calendar shows cancelled meetings apart from the others, and no longer counts
  them as meetings of the day.
- Paired devices need this version, too: sync waits until both have it.

## [0.1.0-beta.3]

The first release under the name TeamBin.

### Colours from the logo (2026-12-25)

- The main colour of the app is now the dark green of the logo, and Mist on the
  dark theme. It replaces the teal, and the blue that some parts used.
- New workspaces start with the dark green. Existing workspaces keep their colour;
  the dark green is the first choice in the workspace settings.

### TeamPulse is now TeamBin (2026-12-25)

- The app has a new name and a new logo. The project continues in a new repository.
- The first start copies the data of TeamPulse and leaves the old folder as it was.
  The theme, working hours, and automatic sync times have to be set again. See
  [If you used TeamPulse](docs/getting-started/data-and-backup.md#if-you-used-teampulse).
- Paired devices need TeamBin, too: over the internet it does not sync with
  TeamPulse.
- The AI folder in the documents library is `.teambin` instead of `.teampulse`.

### Silent until you pair a device (2026-12-25)

- TeamBin no longer announces itself on the local network, opens a port, or
  registers with public discovery servers until you create or enter a pairing
  code. It stops again when the code expires or the last device is removed.
- Turning off sync over the internet takes effect at once, without a restart.

### Sample workspace (2026-12-25)

- The sample workspace also has 1:1s with scores, follow-ups, and a post-mortem,
  in English and Persian.

### Fixed (2026-12-25)

- After a backup was restored, sync and reminders stopped until the app was
  started again.
- The welcome screen opens on **Create Workspace**, where the sample workspace
  is, and says who the app is for. On Android it still opens on pairing.
- `5` opens the Inbox.
- The Jira and backup dialogs no longer say that secrets are in the OS keychain.
  They are in an encrypted vault in the app's data folder.
- Saving a new Jira connection shows a confirmation, not the instructions again.
- Small evidence files no longer show a size of 0 KB.
- Counts of one use the singular: "1 day ago", not "1 days ago".
- **New Task** has one plus sign instead of two, and the banner about urgent
  deadlines on Today has its colors and spacing back.
- The weekly reports in the sample workspace cover seven days, not fifteen.
- Tasks in the sample workspace are created before they start, so personal reports
  and 1:1 briefs are no longer empty.
- The README said that there is no "employee score". Personal reports do show a
  score out of 100, together with the measurements it was built from.
- The suggested name of a saved report uses the calendar chosen in the app.
- Closing the search palette puts the keyboard focus back where it was.
- **A restore can be undone.** It also replaced the backup history, so the copy of
  your data that the app saves first could not be found. The app now asks before a
  restore, too.
- A restore that fails, for example because the disk is full, no longer leaves the
  app without a database until you start it again.
- **Deleting a team, a person, or a saved report asks first again.** The question
  never appeared, and the delete happened at once.
- A review, note, or follow-up that could not be saved keeps its text. Before, the
  form was emptied although nothing was saved.
- Reports count a task that you completed without starting it as done. They also
  counted it as still open and as reopened, which made numbers such as the
  completion rate too low.
- The brief and the AI analysis of a 1:1 start at the previous 1:1 with that person
  again. If you opened the 1:1 from a person's profile, they used the last 30 days.
  If you switched the person, they used the date of the other person.
- Notification actions that fail, such as a new reminder or a snooze, show the
  reason. Before, nothing happened.
- The 1:1 section of a personal report says when it could not be loaded.
- The Jira issue search shows more clearly that it has the keyboard focus.

### Documentation for users and contributors (2026-12-25)

- Guides for people who use the app: installing, first steps, Jira, data and
  backup, and troubleshooting, in `docs/getting-started/`.
- The README says what TeamBin is, who it is for, and what the beta cannot do.
  It no longer lists Google, Outlook, and CalDAV calendars, which the app does not
  offer; a calendar link works for them.
- `CONTRIBUTING.md` covers building and finding a first issue. New forms for beta
  feedback and documentation; `SUPPORT.md` says where to ask.
- An audit, positioning, and twenty prepared tasks in `docs/community/`.

### Community (2026-12-25)

- `GOVERNANCE.md` says how decisions are made and how to become a maintainer.
- New pages for contributors and maintainers: the path of a contributor, recognition,
  a maintainer guide, and guides for discussions and early adopters.
- A Persian entry page in `docs/fa/`.
- The pages from `docs/growth/` are in `docs/community/`.

## [0.1.0-beta.1]

First beta. Read [Installing a release](docs/development/releasing.md#installing-a-release)
before you start.

### Ready for beta (2026-12-24)

- An older TeamBin no longer opens data from a newer one, and no longer
  restores such a backup. It says so and changes nothing.
- The 31 development migrations are one. Data from development builds opens only
  if it already reached database version 31.
- A backup is migrated on a copy before a restore. One that cannot be opened no
  longer replaces your data.
- A device does not take sync changes from a newer version of TeamBin; they
  arrive after it is updated. Before, new kinds of data were skipped for good.
- Only one TeamBin can use a data folder at a time.
- When the app cannot open its data it says why, instead of closing without a
  word.
- After a failed sync, deletes clean up everything that belongs to the deleted
  item again.
- New Jira connections start without a default label. It used to be "shopping".
- The app version is at the bottom of the More menu.
- macOS asks for the camera when scanning a pairing code.

### Post-mortems: actions as tasks or follow-ups (2026-12-24)

- Each action of a post-mortem is a follow-up or a task. Choose when adding it,
  or use "Make a task" on an action that is already there. The task takes over
  the title, owner, due date and priority.
- An action that became a task shows the task's status and opens the task. It
  counts as open until the task is done, in the list and in the PDF, and its
  follow-up is closed so the work is not tracked twice.
- Deleting such a task before it is done makes the action a follow-up again.

### Home: still status dots (2026-12-24)

- The dots for paused sync and for a running meeting no longer pulse. The endless
  animation used about a quarter of a processor core while Home was open.

### Notifications: no more constant reloading (2026-12-24)

- The app reloaded its notifications over and over while idle, which kept a
  processor core about half busy. It now loads them once and again only when
  something changes.

### Documents: folders renamed in the library folder (2026-12-24)

- A folder renamed or moved in Finder stays the same folder in the app, with
  its sub-folders, links, and description. Before, the app added a new folder
  and kept the old one, empty.

### Documents: Review and Categories redesigned (2026-12-24)

- Review lists what waits for a decision: uncertain categories first, with
  their folder and one button to keep all suggestions, then documents in no
  folder, which can be selected and moved together.
- Exchanging files with other AI agents is folded away at the end of Review.
- Categories have their own tab, most used first. Opening one shows its
  documents in the library; unused ones are listed apart.

### Documents: layout fixes with a real library (2026-12-24)

- Long folder names shorten inside the tree instead of pushing the counts and
  the "new folder" buttons out of view.
- Latin names start next to their icon in the Persian layout, and sizes, tags,
  and numbered folder names read in the right order.
- All documents shows Subjects and Third-party services under their own
  headings. Folders are sorted by name everywhere.
- An open folder shows the same count as its row in the tree.
- The tree and the preview stay below the top bar while scrolling. Long
  breadcrumbs fold into "…".
- The message after a sync or scan goes away when you move on.

### Documents: library folder sync (2026-12-23)

- Folders and files copied into the library folder in Finder appear in the app
  with the same structure. Files stay where they were put.
- Files edited, moved, or renamed there are followed; a moved document keeps
  its tags, links, and `DOC-` number.
- This runs when Documents opens and when the app gets focus again. The refresh
  button does the same and also scans the source folders.
- Folders copied next to `Subjects` and `Third-Party Services` are not touched
  until you say which of the two they belong to.
- A file deleted on disk does not delete its document; the button reports it.

### Documents: one search over the folder tree (2026-12-23)

- The folder tree is the library's only navigation. "Not in a folder" holds
  what is still to be filed; the Home view and the category list in the side
  column are gone.
- One search field covers text, categories, tags, type, file format, review
  state, and `DOC-42`. Typing offers matching filters, several combine, and
  each shows how many documents it leaves.
- A search also narrows the tree: folders show their number of matches, and
  folders without any are dimmed. It stays on while moving between folders.
- Category and tags are edited in the side pane, for one document or for
  everything selected.

### Documents file manager (2026-12-23)

- Every document has a permanent reference (`DOC-42`) that search, ⌘K, and
  the attach dialog understand. Numbers are never reused.
- Search also matches folder names and paths, and ⌘K lists folders.
- "App files" shows task evidence, meeting images, post-mortems, and meeting
  notes next to the library. Copying one links it to its task or meeting.
  1:1 notes are never listed.
- Drag to move, hold Option (Ctrl on Windows) to copy; right-click menus,
  Shift ranges, and Quick look (Space).
- "Used in" shows and edits the tasks, meetings, and people a document or
  folder is linked to.
- ⌘⇧D opens the file manager over any screen; linked documents open there too.
- PDF previews of documents and task evidence are no longer blocked by the
  content security policy (`frame-src data:`; remote frames stay blocked).

### Time zones on Windows and Android (2026-12-23)

- Windows has no system time zone folder, and every named zone (for example
  `Asia/Tehran`) was silently treated as UTC there, so local dates, day
  boundaries, and recurring schedules were off by the zone's offset. Android
  packs its zone data into one file and had the same gap.
- TeamBin now bundles the IANA time zone database (`tzdb_data`) as a
  fallback and reads all zone data with `tz-rs`, which also applies the
  rules "slim" zone files use for future daylight-saving changes. Unknown
  zone names are now rejected on every platform.

### Post-mortems (2026-12-22 – 2026-12-23)

- A **post-mortem** template in Meetings: topic, severity, status, facilitator
  and participants, affected services, incident times (with time to detect,
  time to resolve, and duration), impact, issues encountered, timeline,
  detection and response, root causes with 5 whys, contributing factors, what
  went well and badly, where we got lucky, lessons, available documentation,
  and action items that become follow-ups (migration `0025`).
- **Screenshots**: paste, drop, or pick images in the "What happened" tab,
  with captions. Files are content-addressed like task evidence; metadata
  syncs (migration `0027`).
- **A4 PDF minutes** rendered in Rust with Typst, in English or Persian.
  Screenshots and images linked from Documents print in full; linked videos
  are listed as not included.
- **PDF preview**: see the exact pages in the app, then print or save.
- The Persian name is now the common term "پست‌مورتم".

### Person names (2026-12-23)

- People have a first and last name only; the separate display name is gone
  from every form and view, including the add-from-Jira form. Existing names
  are rebuilt from first and last name (migration `0026`).

### 1:1 competencies, reports, and AI analysis (2026-12-22)

- **Competencies**: 13 core and 3 optional criteria, editable in Settings,
  scored 1–10 by the person and the lead in a Scores tab with a circular
  chart, plus a questionnaire export.
- **Manager report** of a 1:1 as Markdown (copy or save) and as PDF slides
  rendered in Rust.
- **AI analysis** of a team member through the Claude Code CLI, with
  per-feature consent and shared AI settings; results are stored with the 1:1
  and sync. See [ADR 0011](docs/decisions/0011-one-on-one-ai-analysis.md).
- Timing and estimation figures in every 1:1 brief; the personal report
  scores only measured samples and uses working-day durations.

### Today (2026-12-22)

- A "Needs you today" brief on Home, one combined calendar and Jira sync
  pill, cancelled meetings folded into one line, and saved holidays shown in
  the calendar.

### My team and team filter on 1:1s (2026-12-21)

- **Settings → General → My team**: choose the team you lead. It syncs to
  your other devices (migration `0022`).
- The 1:1s list has a team selector (all teams, each team, or no team) that
  opens on My team. Opening someone's 1:1 from another screen switches to
  their team. The "due for a 1:1" count follows the selected team.
- The Team page, Activity insights and Reports also open on My team. Picking
  another team on a screen doesn't change the setting.
- A small team button in the top bar (only when My team is set) lists the
  members with "away" and "1:1 due" marks. Click a person to open their
  profile, or jump to the Team page or 1:1s.
- The new/edit team modal uses the same frame as the other create modals: a
  subtitle, standard fields, the round colour swatches (plus a custom colour),
  a footer bar, and a live preview of the team chip as the Team list shows it.
- The add/edit person modal uses the same frame: photo row with the avatar in
  the team colour, standard fields (team moved next to role), shorter labels,
  and only the first name required.
- Team, person, and "New document" modals now show their main button in the
  primary style; it was rendering as a plain white button.
- The same fix for the task delete dialog (red delete button, like the other
  delete dialogs), the Jira create-issue modal's Cancel, and the "Create issue
  in Jira" button in the task's Jira sheet.

### Availability counts in reports (2026-12-21)

- Personal and weekly reports, blocker ages, and 1:1 briefs now skip
  holidays, time off, and days outside a person's own working days. A task's
  working time counts a day when any of its assignees works.
- A due date or commitment on a normal working day that the assignees have
  off moves to the end of their next working day, for on-time, slip, and
  overdue. Weekend due dates are unchanged. Reports show the original date
  with "moved to … (day off)" next to it.
- With working hours switched off, everything stays in calendar time.
- The personal report's daily chart marks holidays, time off, and days
  outside a part-time schedule as off days.
- Not changed: overdue badges on Today and task lists, follow-up due dates,
  1:1 due dates, and blocker thresholds (still in workspace working days).
- Live reports over past periods may change once availability is entered.
  Saved reports keep the numbers they were saved with.

### Availability (2026-12-21)

- **Settings → Holidays**: add workspace holidays one day or a range at a time
  (e.g. Nowruz), with Jalali or Gregorian date entry. They sync to other
  devices.
- A person's profile has an **Availability** tab: their own working days (for
  part-time), and time off (vacation, sick, other) with add, edit, and delete.
- "Away until …" shows on the Team page, the profile, and the 1:1s screen.
  Profiles, 1:1 briefs, and personal reports show "Available N of M working
  days" for their period.
- Migration `0021`.

### Person profile (2026-12-21)

- Clicking a name on the Team page (or on the 1:1s screen) opens that
  person's profile: their scorecard, blockers, and improvement focus for the
  last 30, 90, or 365 days, open and finished work, notes and reviews about
  their work, follow-ups assigned to them, and 1:1 history. Every figure
  comes from the personal report, so the numbers match it.
- From the profile you can start a 1:1, open a task, or open the meeting a
  follow-up came from.

### 1:1s and meeting notes (2026-12-21)

- New **More → 1:1s & meetings** screen. Set how often you want a 1:1 with
  each person; the list puts overdue 1:1s first and shows each person's 1:1
  history and open action items.
- Starting a 1:1 opens a note with a brief beside it, built only from recorded
  work since the previous 1:1: completed and open work, recognitions, open
  problems, blockers, improvement focus, strengths, and action items carried
  over from earlier 1:1s. "Add to agenda" copies them into the agenda.
- Any calendar meeting can get notes: the event drawer has a "Notes & action
  items" button, and the Meeting notes tab lists recent meetings without
  notes. Notes keep the event's title and time.
- Action items become follow-ups with an owner and due date, so they also
  appear in Follow-ups. Notes and cadences sync between devices
  (migration `0020`).

### Templates screen (2026-12-21)

- New **More → Templates** screen for recurring work: create, edit, and
  delete task templates (repeat, assignees, priority, checklist) and
  checklists, filter by repeat or checklist, and generate the next tasks from
  a template or a whole checklist for a period.
- Each template shows how many tasks it generated, how many are open, and the
  last due date (new `task_template_usage` command). One-off templates created
  by quick capture are not listed.
- A template that has tasks can no longer be deleted (its tasks take their
  name from it); the app explains why instead of failing.

### Certificate verification (2026-12-21)

- TLS certificates are verified again for every connection (Jira, calendars,
  mail, IMAP, and the relay). The shared HTTP client no longer accepts invalid
  certificates, and it now trusts the system certificate store as well as the
  bundled roots, so a company CA installed on the computer works.
- A server whose certificate cannot be verified is blocked, a banner says so,
  and **Settings → Certificates** shows its host and SHA-256 fingerprint. You
  can trust that exact certificate after comparing the fingerprint; a
  different certificate from the same server is blocked again. Trusted
  certificates stay on the device (migration `0019`) and can be removed.
- After upgrading, an Exchange or Jira server with a self-signed certificate
  stops connecting until you trust its certificate once on each device.

### Report accuracy (2026-12-11)

- Completing a task with a corrected completion time (in the app or through
  Jira sync) no longer overwrites its planned date; Jira sync no longer moves
  `original_due_at`. Migration `0011` restores dates overwritten earlier from
  task history, so on-time and postponement figures measure against the real
  plan.
- Jira status transitions are recorded as `execution_status_changed` like every
  other transition, so they count toward development and deployment time.
- Resolving a flagged review stores the resolution on that review instead of
  inserting a fake "approved" review that inflated review and approval counts
  (migration `0010` converts existing ones).
- Personal report: "on time" compares real instants instead of text, coverage
  counts only the records in the report's scope, and the "no label" bucket is
  translated.
- Removed the unreachable KPI-definition panel from the Analytics/Reports view.

### Personal report v2 (2026-12-11)

- The personal report now covers all of a person's work in the period, not
  only completed tasks: open, in-progress, carried-over, and cancelled counts
  and the trend show real values instead of zeros and a fixed 100%.
- "On time" is measured against the commitment (deadline, else the first
  planned date), so a postponed task that missed its original plan counts as
  late. Each task shows its commitment, slip, overdue state, and postponements
  with reasons.
- New Blockers section: stalled work, work waiting for deploy, overdue tasks,
  repeated postponements, open problems, open review flags, and overdue
  follow-ups, most severe first.
- New Improvement focus section: rule-based patterns (for example a low
  on-time rate or low first-review approval) with the measured value, target,
  sample size, and related tasks, plus strengths to keep.
- The invented dev, deploy, and comment scores and the "scoring basis" switch
  are replaced by a five-dimension scorecard (delivery, predictability,
  quality, flow, collaboration) built only from counted events, with sample
  sizes and confidence. Missing data is never filled with default ratings.
- New Flow section: work in progress, stalled and overdue counts, cycle time
  (median and 85th percentile), lead time, and deploy wait.
- Reports saved before this change still open; sections they lack stay hidden.

### Weekly report overview (2026-12-11)

- The Reports page opens on the selected report. A picker and a "New report"
  button replace the side list and the always-open form; the live task board
  moved into a collapsed section at the bottom.
- Each weekly report starts with a fixed overview of aggregates in the same
  order every time: team output, inputs and outputs, work in flight, health
  and risks, and output by person. The detailed lists follow as collapsed
  sections, and printing expands them all.
- Inputs and outputs are split into date ranges (days, calendar weeks, or
  four-week blocks, depending on the period) with open tasks at the end of
  each range. Snapshots use layout version 3; reports saved earlier open
  without this section.
- The report is organised around teams: an "Output by team" block (with a
  "No team" row for unassigned work), people grouped under their team, and
  a "Work by label" block. Delivered, current, slipped, and planned task
  lists are grouped by each task's first label.
- The layout adapts to phones: tiles go two across, date ranges stack their
  bars, and the per-person table becomes cards.

### Report settings and saved reports (2026-12-11)

- Working hours and personal-report thresholds are stored per workspace and
  sync between devices (migration `0014`). Settings has a new "Report
  thresholds" section; the first time a workspace loads, this device's working
  hours become the workspace's.
- Reports use the stored thresholds and schedule unless a request overrides
  them.
- Saved personal reports are stored in the database with the weekly reports.
  Files saved by earlier versions are imported automatically and moved to
  `reports/imported/`. Each saved report can be exported as JSON; the "open
  folder" button is gone.
- ADR 0007 records the reporting architecture.

### Weekly report v2 (2026-12-11)

- The weekly report is rebuilt for a team lead reporting to the CTO: an
  executive summary, delivered work grouped by label and Jira epic, current
  work by status and by person, slipped and at-risk tasks, work due next week,
  reviews, follow-ups, risks and blockers, problems, recognitions, and a
  per-person team table. It uses the same definitions as the personal report.
- Reports can cover one team. "This week" and "Last week" presets follow the
  calendar (Saturday to Friday for Jalali), and durations respect the working
  hours setting.
- Importance and visibility filters now shape only the lists; summary figures
  count all work and the report states how many items the lists hide.
- Copied Markdown is rendered in the app's current language. Reports saved
  earlier still open in their original layout.
- Risks include work no one in the report owns: unassigned overdue or stalled
  tasks, problems that name no one, and overdue follow-ups of the lead or of
  people outside the team.
- Migration `0013` records each snapshot's kind, layout version, language, and
  team.

### Localization (2026-12-02)

- Replaced the hand-written dictionary engine with i18next and react-i18next:
  one JSON catalog per language (`src/locales/en.json`, `src/locales/fa.json`),
  type-checked keys and parameters, CLDR plurals, and `Intl` formatting
  ([ADR 0006](docs/decisions/0006-i18next-with-json-catalogs.md)).
- Moved all hard-coded UI text into the catalogs: about 400 lines of inline
  Persian and English-only accessible names. Fixed components that showed
  Persian to English users (rich-text editor, Jira link dialog, role
  suggestions, KPI narrative and chart labels) and Persian commas in English
  lists.
- OS notifications and Android alarms now follow the UI language; Rust reads
  the same catalogs. Stored notification text stays English so devices in
  different languages do not overwrite each other during sync.
- Persian copy now uses one consistent term for "sync" (the formal word instead
  of the transliteration).
- Removed 411 unused catalog entries.
- Backend errors are localized: not-found, required-field, and validation
  errors carry a catalog key; other errors show a localized headline with the
  technical detail.
- Merged 117 duplicated generic words (Cancel, Close, Delete, …) into the
  shared `common` section.
- Added catalog-integrity and hard-coded-text guard tests, and
  `npm run i18n:check` in CI.

### Security and maintenance (2026-12-02)

- Sync secrets (device P2P key, peer shared secrets, pending pairing secrets,
  relay token) are sealed at rest with a key from the credential vault;
  existing plaintext values are converted on start-up and after restore.
- The Android project, including the Kotlin notification bridge, is now under
  version control.
- CI runs on `master`, checks Rust formatting, and builds an Android APK.
- Secondary screens and desktop widgets are code-split; the main bundle no
  longer exceeds 500 kB.
- Fixed intermittent P2P test hangs by binding offline test endpoints to
  loopback.
- Documentation reorganized under `docs/` with architecture decision records.

### Notifications (2026-12)

- Cross-platform notifications: meeting reminders and Jira status-change and
  deleted-issue alerts, per-item read state, cancel and reschedule, and
  per-platform group controls (migrations `0008`, `0009`).
- Android notification channels, exact alarms, and runtime permission through a
  Kotlin/JNI bridge.
- No reminder is created for a meeting that has already started.

### Android and device sync (2026-11 – 2026-12)

- Android build: desktop-only code (tray, widgets, keychain, printing) isolated
  behind `#[cfg(desktop)]`; mobile layout and QR camera scanning.
- Incremental delta sync between paired devices: trigger-based changelog,
  last-write-wins with tombstones, AES-256-GCM payloads, QR pairing, sync
  preview, and peer revocation (migrations `0004`–`0006`).
- Real-time LAN sync: mutations wake the sync loop (250 ms debounce), faster
  stale-URL probing, and pagination that drains more than 250 rows per cycle.
- Serverless internet sync over `iroh` QUIC with direct/relay/disabled modes
  and path telemetry (migration `0007`). Fixed an Android startup panic by
  installing the `ring` rustls provider.
- People gained phone and date-of-birth fields (migrations `0002`, `0003`).

### Interface and modularization (2026-11)

- Frontend split into feature folders under `src/components/` with shared
  design-system primitives in `src/components/shared/`.
- Rust commands split into workflow modules; crate-level tests grouped under
  `src-tauri/src/tests/`.
- Design-system upgrade: layered tokens, unified SVG icon rules, semantic
  icons, standardized radii, CSS logical properties for RTL.
- Today task board redesign: derived stage rail, fixed card anatomy, keyboard
  reordering ([ADR 0005](docs/decisions/0005-task-board-stages-are-view-filters.md)).
- Redesigned task detail drawer, follow-up actions, task timeline, and History
  aligned with Today.
- Primary navigation: Today, Calendar, Follow-ups, Reviews; everything else in
  the grouped More menu and the command palette.

### Analytics, backups, and hardening

- Explainable KPI definitions, immutable KPI and report snapshots, weekly
  summaries, personal KPI analysis, saved reports, and JSON/Markdown/print
  export.
- Plain, passphrase-encrypted (AES-256-GCM + PBKDF2), and key-protected
  backups with full validation and safe restore; automatic pre-migration
  snapshots.
- Global search and `⌘K`/`Ctrl+K` command palette; platform-aware shortcuts.
- Development migrations consolidated into `0001_initial_schema`
  ([ADR 0002](docs/decisions/0002-consolidated-baseline-migration.md)).

### Jira Data Center integration

- PAT connections, connection test, project/board/user discovery, explicit
  user mapping, JQL search, import and refresh, hierarchy and links,
  changelogs, incremental polling, retries, and sync-run logs.
- Per-connection status mapping with an optional `ready_for_deploy`
  checkpoint; completed tasks are never reopened by Jira
  ([ADR 0003](docs/decisions/0003-jira-data-ownership.md)).
- Create a Jira issue from a task.

### Calendars

- ICS, CalDAV, Google, Outlook (Graph), and Exchange (EWS) connections;
  meetings in Today and Calendar; meeting controls and task creation from
  events.

### Foundation (2026-11-12)

- Tauri 2 + React 19 + Rust + SQLite local-first app
  ([ADR 0001](docs/decisions/0001-local-first-rust-owned-persistence.md)).
- Workspaces with color and timezone, teams, people with avatar cropping,
  checklist and task templates, recurrence, task transitions, postponements,
  and immutable task events.
- Observations, append-only reviews, and SHA-256 content-addressed evidence
  (files, images, video, links, text).
- English and Persian UI with RTL, light and dark themes, desktop quick
  widgets (tray popover, HUD, mini widget), and a sample workspace.
- Open-source project files, CI, and release workflows.
