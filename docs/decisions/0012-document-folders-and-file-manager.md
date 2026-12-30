# 0012. Document folders give the library a readable structure

- Status: Accepted
- Date: 2026-12-23

## Context

The Documents library (ADR 0008) sorts every file into one flat, numbered
category folder. That does not fit how documentation actually arrives:

- Documentation is often a folder of related files about one subject.
- Third-party documentation is grouped by vendor, and one vendor can document
  several services (for example, Vendor → Payments API, Payouts API).
- The user does not want files or source folders renamed. They want readable
  titles and a folder structure on top of them.
- They need to search inside one vendor's documentation, preview files the way a
  modern file manager does, and attach documents to tasks and meetings.
- On disk, the library folder itself should end up with a human-readable
  structure.

## Decision

- **Folders are a separate tree, apart from categories.** A new table,
  `document_folders`, holds `parent_id`, a display `title`, an on-disk
  `folder_name` (from `sanitize_name(title)`, unique among siblings), an optional
  `description`, and `section`, which root rows only. A root folder is in
  `subject` or `third_party`, and its children inherit that. A third-party root
  is a vendor, and its children are that vendor's services. Categories are still
  the automatic sorting axis for the rule categorizer and the AI agent. Folders
  are the structure the user owns.
- **On disk.** An item that is in a folder lives at
  `<library>/Subjects/<folder>/<child>/…/<subfolder>/<file>` or
  `<library>/Third-Party Services/<vendor>/<service>/…/<file>`. An item with no
  folder keeps the category layout from ADR 0008. File names never change, apart
  from characters the file system forbids. Only TeamBin's library copies
  move. Sources stay read-only.
- **Moves happen right away.** Putting an item in a folder, or renaming, moving
  or deleting a folder, relocates the affected library copies through the
  existing `relocate_file`. Each item's DB path is updated only after its file
  has moved, so running the operation again finishes any partial failure.
  Deleting a folder never deletes documents: its items and child folders move
  up to its parent.
- **Sources can map to a folder.** A `document_sources.target_folder_id` makes
  scans place files under that folder. The source's sub-folders become child
  folders, titled with their original names. Setting the target on a source that
  was already scanned places that source's unfiled items the same way.
- **Links.** `document_item_links` is rebuilt as `document_links`. A row links
  either an item or a folder to a `task`, `person`, `team`, `jira_issue`, or
  `meeting`. One shared picker attaches documents in task details and meeting
  notes.
- **Scoped search.** Search takes a `folderId` and includes all of its
  descendants (recursive CTE over FTS5).
- **Previews need no new dependencies.** Images, PDF and video keep the base64
  path. Spreadsheets get a capped table preview from calamine. Markdown uses
  the shared `RichDescription` renderer. Office and text files show their
  extracted text. The asset protocol and the CSP are not changed.
- **Still local-only.** The new tables have no sync triggers.

## Consequences

- The library tab becomes a file manager. On the start side is a tree with
  Home, Subjects, Third-party services and Categories. The middle has a
  breadcrumb, a scoped search and a list or grid. On the end side is a preview
  pane. The first view (Home) shows only the search field, folders and recent
  files.
- Folder operations are blocked while the AI agent runs, the same as category
  edits (`agent::ensure_idle`).
- The AI categorization export and import are unchanged. Folders stay out of it.

## Implementation plan

1. Migration `0028_document_folders.sql`: the folders table,
   `document_items.folder_id`, `document_sources.target_folder_id`, and the
   rebuild of `document_item_links` into `document_links`.
2. Backend:
   - Folder CRUD commands and a bulk item move.
   - `item_dir` uses the folder path.
   - Subtree relocation.
   - Source target placement during scans.
   - A folder filter in search.
   - Links for items and folders, with `meeting` as a target.
   - Sheet preview.
   - Rust tests.
3. Frontend: the file-manager library tab, a folder modal, a target folder for
   each source, and the rich preview pane.
4. Shared `LibraryPicker` (named `DocumentPicker` until it also chose folders) and `LinkedDocuments` components, wired into the
   task detail drawer and the meeting note editor.
5. en and fa strings, docs (`data-model.md`, `commands.md`), and graph update.

## Addendum (2026-12-23): drag and drop

- **Inside the app.** Documents (one, or the checked selection) and folders
  can be dragged in the Library tab.
  - Documents drop onto a folder: a tree row, a folder tile or row, or a
    breadcrumb. That runs `documents_items_move`.
  - Folders drop onto another folder (`parentId`), or onto a section header or
    Home shortcut (`section`, which makes it a root). That runs
    `documents_folder_save`.
  - A folder cannot go into its own subtree, and documents cannot go to a
    section top. Those targets get no highlight.
  - Escape cancels a drag. "Move to folder" stays as the keyboard path.
- **Pointer events, not HTML5 drag.** `dragDropEnabled` stays on (the Tauri 2
  default) so the native layer can deliver file drops from the OS. HTML5
  drag events inside the webview are unreliable alongside it, so in-app drags
  use pointer events: a movement threshold, or a long press on touch. Drop
  targets carry `data-drop-target` and are found with `elementFromPoint`.
- **From Finder or Explorer.** The webview's drag-drop events report paths
  and a position. Only Windows sends physical pixels, which are divided by
  `devicePixelRatio`; macOS and Linux send logical ones. The point gives the
  folder under the cursor. Without such a
  folder, the drop goes to the open folder or section.
  `documents_import_paths` **copies** each path and never moves or changes
  the original:
  - A dropped directory becomes a folder below the target. Without a target,
    it becomes a root folder of the section (Subjects by default). Its
    sub-directories are mirrored by title, using find-or-create.
  - Loose files go into the target folder, or stay unfiled for the
    categorizer.
  - The import goes through the same per-file ingest as a scan: hash
    dedup, extraction, the index, and categories. Files whose content is
    already in the library are counted as duplicates and not copied.
  - Listing a dropped directory uses the scan's filters: hidden and lock
    files and links are skipped, and depth is capped.
  - Paths must be absolute and must not overlap the library folder.
  - The command waits for the AI assistant to be idle, and it shares the
    scan lock.
  - Imported documents have no `document_origins` row, because they belong
    to no source.
