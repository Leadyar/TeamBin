# 0008. Document collector copies into a local library and indexes it in SQLite

- Status: Accepted
- Date: 2026-12-20

## Context

A team lead keeps specs, runbooks, meeting notes, reports, designs, links and
technical decisions in many folders, some of them synced by other tools. They
want one organized, searchable archive inside TeamBin with these properties:

- The organized output folder must be separate from the input folders, and it
  must have a sensible folder structure.
- Several input folders can be added and scanned again later.
- Many formats must work: PDF, Word, Excel and CSV, images, and plain text.
- An AI agent will help with categorization later, but no provider is chosen yet.

## Decision

- **Copy, never move.** Source folders are read-only. A scan copies new and
  changed files into a library folder the user picks. The library and the
  sources may not overlap, and the library cannot be moved once it holds documents.
- **Layout.** `<library>/<NN-Category>/<subfolder kept from the source>/<file>`.
  Links, notes and decisions are written as Markdown files. Decisions are
  numbered `ADR-NNNN` in each workspace. Every write goes to a temp file and
  then an atomic rename.
- **Local only.** The `document_*` tables have no sync triggers and are not
  listed in `SYNCED_TABLES`. Library files are not backed up or synced by
  TeamBin.
- **Index in SQLite.** Extracted text is stored only in the FTS5 table
  `document_fts` (tokenizer `unicode61 remove_diacritics 2`, with rowid
  `document_items.doc_no`). Persian letters are normalized (ي→ی, ك→ک, ZWNJ
  removed) both when indexing and when searching.
- **Incremental scans.** A file whose size and modified time have not changed
  is skipped. A SHA-256 match counts as a duplicate. A file removed from its
  source keeps its library copy. A deleted item stays deleted on later scans.
- **Rules first, AI as an interface.** A keyword and extension `RuleCategorizer`
  sits behind the `DocumentCategorizer` trait. Low-confidence results are marked
  for review. An external agent works through `.teambin/ai-manifest.json`
  (export) and `.teambin/ai-categorization.json` (import). A category the
  user chose by hand is never overwritten.

## Alternatives considered

- **Index files in place without copying.** Rejected because it gives no
  organized output folder, and paths break when the source tools move or
  delete files.
- **Move files into the library.** Rejected because it would interfere with the
  folders other tools sync.
- **Sync documents between devices.** Rejected for v1 because library files can
  be large and the existing sync replicates rows, not file trees.
- **Built-in LLM call.** Rejected for v1 (revisited in [ADR 0009](0009-document-agent-through-claude-code-cli.md)). It would mean choosing a provider and
  sending document text off the device. The file hand-off lets any agent help
  without changes to the app.

## Consequences

- Disk use grows with the library. Duplicates are copied only once.
- Text extraction covers PDF (`lopdf`), DOCX/PPTX/ODT (`zip` + `quick-xml`),
  spreadsheets (`calamine`), HTML, and text formats. Images and other binary
  files are indexed by name, folder and tags only. There is no OCR.
- Risk: a malformed PDF could panic inside `lopdf`. Release builds use
  `panic = "abort"`, so this would close the app. Extraction runs on a blocking
  thread and size is capped at 64 MiB. If this happens in practice, move
  extraction into a subprocess.
- The backend can link items to tasks, people, teams and Jira issues, but the
  UI for that is follow-up work.
