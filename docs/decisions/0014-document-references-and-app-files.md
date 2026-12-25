# 0014. Document references, app files, and the file manager layer

- Status: accepted
- Date: 2026-12-23
- Builds on [0008](0008-document-collector-local-library.md) and
  [0012](0012-document-folders-and-file-manager.md)

## Context

The folder tree worked for browsing, but documents could not be named from
elsewhere, folder names were not searchable, links were visible only from the
task or meeting side, and files attached to tasks and meetings were not part
of the library. Dragging could move but not copy.

## Decision

- **References.** `document_items.ref_no` is numbered per workspace and shown
  as `DOC-<n>`. `doc_no` is a rowid that SQLite can reuse after a delete, so a
  counter table that never goes back assigns `ref_no` in a trigger. A search
  for `DOC-42`, `doc42`, or `#42` returns that document; when there is none,
  the text is searched. The library is local-only, so references are per
  device.
- **Folder paths in the index.** `reindex_item` adds the titles of the folder
  and its ancestors. Renaming, moving, or deleting a folder reindexes the
  documents below it.
- **App files are a view, not a sync.** `documents_archive_list` reads task
  evidence, meeting images, post-mortems, and meeting notes where they live.
  Copying one into the library verifies its hash, records `archive_source`
  and `archive_id` so a second copy finds the first, and links the document to
  its task or meeting. Originals are never changed.
- **1:1 notes and their images are never listed**, also not by id.
- **Copies are documents of their own**: new reference, own file, same tags
  and category, without the original's links and source origins. A folder
  cannot be copied into itself.
- **Drag moves; Option (Ctrl outside macOS) copies.** App files always copy.
- **Layer.** `DocumentsOverlay` shows the same `DocumentsView` over the
  current screen (⌘⇧D, or opening a linked document), so a task or meeting
  stays open behind it.

## Consequences

- A write-up copied from a meeting is a snapshot; later edits to the meeting
  do not change it.
- `documents_archive_list` filters in memory, which suits a team's volume of
  evidence and notes. Move it to an index if that stops being true.
