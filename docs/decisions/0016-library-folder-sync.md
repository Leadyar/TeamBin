# 0016. Syncing changes made in the library folder

- Status: accepted
- Date: 2026-12-23
- Builds on [0012](0012-document-folders-and-file-manager.md)

## Context

The app wrote to the library folder but never read it back. A folder structure
copied there in Finder stayed invisible, and a file moved there looked lost.

## Decision

- **Sync on arrival, on focus, and by button; no file watcher.** People copy in
  Finder and then return to the app, so the focus event comes at the right
  moment. A watcher would add a dependency and a process that also sees every
  write of the app itself.
- **Only new and changed files are opened.** `library_modified_at` and the size
  tell the rest apart. An unchanged library of 10,000 files took about 0.08 s
  in a debug build on the developer's Mac; adding 10,000 small text files took
  5 s.
- **Files stay in place.** A directory below `Subjects` or `Third-Party
  Services` becomes a folder; one below a category folder sets the category.
  A file moves only when the app cannot use its location: a name that is not
  valid on every system, or a file directly in a section.
- **Everything else needs an answer.** Entries next to the managed folders are
  listed and move only after the user picks a section. Dismissing the question
  is remembered on the device.
- **Moves are recognized** by content (or by name for the Markdown copies of
  notes, links, and decisions), so tags, links, and references survive.
- **A renamed or moved folder stays the same folder**, with its sub-folders,
  links, description, and source mappings (added 2026-12-24). It is recognized
  when its directory is gone and more than half of its documents are at the
  same places, with the same names and sizes, below a directory the app does
  not know. Its own documents count; those of its sub-folders only when it has
  none.
- **Nothing is deleted.** A document whose file is gone stays and is reported.
- **Copies in progress are waited for.** New files that changed in the last
  three seconds postpone the additions; the app tries again by itself. On Unix
  this reads the change time, because copying keeps the original's modification
  time.

## Consequences

- Two workspaces may share one library folder; a sync leaves files in the
  other's folders alone.
- A copied file with the content of an existing document becomes a second
  document, because the user put it there on purpose.
- A folder removed on disk stays in the app, empty.
- A renamed folder without any documents cannot be recognized: it is added
  under its new name and the old one stays. The same happens to a folder
  without documents of its own when it and its sub-folders are renamed between
  two syncs.
