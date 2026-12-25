# 0015. One search over the folder tree

- Status: accepted
- Date: 2026-12-23
- Builds on [0012](0012-document-folders-and-file-manager.md) and
  [0014](0014-document-references-and-app-files.md)

## Context

The library had several ways to look at the same documents: a Home view, the
folder tree, a second tree of categories, type and tag menus, and a search
that was cleared by every click in the tree. Category could not be combined
with a folder, and only one tag could be chosen.

## Decision

- **The tree answers "where", the search field answers "what".** Folders,
  "Not in a folder", and "App files" are the only places. Category, tags,
  type, file format, and review state are filters shown as tokens in the one
  search field.
- **Folders stay separate from categories.** Categories are still the
  automatic sorting and still name the directory of documents in no folder;
  they are just no longer a second tree.
- **One filter, counted everywhere.** `documents_search` and
  `documents_facets` build their WHERE clause in the same function, so a count
  is what choosing it returns. Tree counts ignore the open folder, so matches
  elsewhere stay visible; filter counts cover the open folder.
- **Suggestions ignore the typed text.** They come from the facets without it.
  Otherwise typing a category's name would hide that category whenever no
  document contains the word.
- **The search survives navigation** and is cleared by hand, by creating a
  folder, or when a folder is opened from another screen.
- **Category and tags are edited in the pane**, for one or many documents.
  Tags on only some of a selection are outlined.

## Consequences

- Each search runs up to three queries over the local database (results,
  facets, facets without text).
- Several categories at once are not offered; a document has exactly one.
