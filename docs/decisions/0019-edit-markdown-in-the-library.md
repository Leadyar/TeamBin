# 0019. Markdown files are edited in the library copy

- Status: accepted
- Date: 2026-12-28
- Builds on [0008](0008-document-collector-local-library.md) and
  [0016](0016-library-folder-sync.md)

## Context

Markdown files in the Document center could only be read, from the search
index: at most 20,000 characters, without indentation. Many of them mix Persian
and English.

## Decision

- **A save writes the library copy.** The original in a source folder is never
  written.
- **A save names the content it started from** (its SHA-256) and is refused when
  the file on disk has changed. It holds the same lock as a scan or library sync.
- **An edited document is not a copy of its source any more.**
  `document_items.library_edited` is set by a save, and by a library sync that
  finds a changed file. A later scan adds a changed source file as a document of
  its own instead of replacing the edited one.
- **Only UTF-8 files up to 1 MB are edited.** The byte order mark and the line
  ends of the file are kept.
- **Direction is found per block**, by the share of words in right-to-left
  script, without code and links. It is not stored in the file.
- **`marked` splits the text into tokens; React draws them.** HTML in a file is
  never run, and pictures are shown as links, not loaded.

## Consequences

- Migration 0036 adds `library_edited`. Files edited before it are not marked.
- While typing, "Auto" is the browser's own rule: the first letter of each line
  decides. The preview uses the rule above.

## Alternatives considered

- **Extending the task description view**: it reads line by line and has no
  nested lists or tables.
- **A rich text editor**: it would rewrite the Markdown of files that other
  tools also use.
