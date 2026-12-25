import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LinkedDocumentsList } from "./LinkedDocuments";
import { FileTypeIcon } from "./documentLabels";
import type { DocumentFolder, DocumentItem } from "../../lib/tauri/documents";

const noop = () => undefined;

function item(extra: Partial<DocumentItem>): DocumentItem {
  return {
    id: "doc-1",
    kind: "file",
    title: "Webhook guide",
    fileName: "webhooks.pdf",
    extension: "pdf",
    mimeType: "application/pdf",
    ...extra,
  } as DocumentItem;
}

const folder = {
  id: "folder-1",
  parentId: null,
  section: "third_party",
  title: "Stripe",
  folderName: "Stripe",
  description: "",
  sortOrder: 0,
  itemCount: 2,
  totalCount: 5,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
} as DocumentFolder;

describe("LinkedDocumentsList", () => {
  it("shows the empty state when nothing is linked", () => {
    const markup = renderToStaticMarkup(
      createElement(LinkedDocumentsList, { items: [], folders: [], onUnlinkItem: noop, onUnlinkFolder: noop }),
    );
    expect(markup).toContain("docs-linked-empty");
    expect(markup).toContain("No documents linked yet.");
    expect(markup).not.toContain("<ul");
  });

  it("lists linked folders before documents, each with an unlink button", () => {
    const markup = renderToStaticMarkup(
      createElement(LinkedDocumentsList, {
        items: [item({})],
        folders: [folder],
        onOpenItem: noop,
        onUnlinkItem: noop,
        onUnlinkFolder: noop,
      }),
    );
    expect(markup.indexOf("Stripe")).toBeLessThan(markup.indexOf("Webhook guide"));
    expect(markup).toContain("family-pdf");
    expect(markup).toContain("webhooks.pdf");
    expect(markup.match(/aria-label="Remove link"/g)).toHaveLength(2);
  });
});

describe("FileTypeIcon", () => {
  it("colours by file family", () => {
    const sheet = renderToStaticMarkup(createElement(FileTypeIcon, { item: { kind: "file", extension: "xlsx", mimeType: null } }));
    const note = renderToStaticMarkup(createElement(FileTypeIcon, { item: { kind: "note", extension: null, mimeType: null } }));
    expect(sheet).toContain("family-sheet");
    expect(note).toContain("family-note");
  });
});
