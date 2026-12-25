# 0013. The AI proposes folders per source directory, reviewed before they apply

- Status: Accepted
- Date: 2026-12-23

## Context

The AI categorizer (ADR 0008/0009) judged each file on its own, mostly by
type. On a real library of 418 files from one source folder, related
directories were scattered. All 86 benchmark results went to Design and Media.
One training folder was split across six categories. Vendor documentation
(banks, marketplaces, payment and advertising partners) got only a flat
"external services" category, with no vendor or service folders. Folders
(ADR 0012) exist, but filling them by hand for hundreds of files is slow.

## Decision

- **The unit of proposal is a source directory group, not a file.** The group
  key is the first two segments of the directory part of an origin's
  `relative_path`. Deeper directories fold into that ancestor, and what is left
  of their path becomes the document's subfolder when the proposal is applied.
  A file at the source root is its own group. Only unfiled documents
  (`folder_id IS NULL`) are grouped. A document with several origins is counted
  once, through its first origin in an active source.
- **Folders mode for the agent run.** `documents_agent_run` takes
  `mode: "categories" | "folders"` (default `categories`). Folders mode sends
  batches of groups (`batch_size` = groups per call, capped at 25). Each group
  carries: source, directory, file count, extension histogram, up to 20 file
  names and up to 3 excerpts of 300 characters. Each call also carries the
  existing folders and the proposals already made in this run, so a vendor gets
  the same name in every batch. The answer is checked against a JSON schema:
  `section` (`subject` | `third_party` | `none`), `path` (1–3 titles, vendor
  first for third-party), `description` and `confidence`. Titles keep the
  user's language. Consent, the run guard, cancel, progress, cost and the budget
  are the same as for categorizing.
- **Proposals are stored and reviewed.** They go in
  `document_folder_proposals` (migration 0029, local-only). A new run first
  removes the pending rows of its scope, then saves one batch at a time, so a
  stopped run keeps the batches it finished. The Review tab lists pending
  proposals; high-confidence ones are ticked by default. Applying one:
  - finds or creates the folder chain by title (case-insensitive, under the
    same parent and section) through `folder_save`, so name sanitizing and
    collisions stay in one place;
  - moves the group's still-unfiled documents through the shared `place_items`,
    each with its own subfolder;
  - writes a description only on a folder it creates.

  Documents the user filed are never moved. A row applied as `none` is
  dismissed.
- **Categorizing gets folder context.** Categories mode sends each item's
  folder path (`Third-party / Vendor / Service`) and its source directory. It
  batches items of the same folder and directory together. The prompt tells the
  agent to choose the category from the folder's purpose and the content, not
  only the file type. Manual choices are still skipped. AI- and rule-sorted
  items are re-sorted with scope `all`, which the Review tab offers after
  applying proposals.

## Alternatives considered

- **Per-file folder suggestions.** This repeats the original problem, because
  the model cannot see that sibling files belong together.
- **Applying proposals straight away.** This was rejected: the user wants to
  correct vendor and service names before anything moves on disk.
- **Directory → folder rules kept for future scans.** Deferred (see below).

## Consequences

- One run over 418 files is about 30 groups, a few calls instead of dozens.
- Files a later scan adds to an applied directory are not filed automatically;
  run Suggest folders again (only unfiled files are proposed).
- Re-sorting adds AI tags but never removes older ones.
