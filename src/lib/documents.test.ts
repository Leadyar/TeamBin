import { describe, expect, it } from "vitest";
import {
  buildFolderTree,
  documentRef,
  factLine,
  fileBadge,
  fileFamily,
  flattenFolderTree,
  folderAncestry,
  folderPathLabel,
  folderSubtreeIds,
  formatFolderPath,
  isBuiltInCategory,
  isMarkdownFile,
  isSheetFile,
  libraryPathSegments,
  matchFolders,
  subtreeCounts,
  suggestFilters,
  wrappableName,
  parseFolderPath,
  parseTags,
  previewKind,
  scanSummaryParts,
} from "./documents";
import type { DocumentFolder } from "./tauri/documents";

describe("documents helpers", () => {
  it("chooses an in-app preview by MIME type and extraction", () => {
    expect(previewKind({ kind: "file", mimeType: "image/webp", extractionStatus: "unsupported" })).toBe("image");
    expect(previewKind({ kind: "file", mimeType: "application/pdf", extractionStatus: "failed" })).toBe("pdf");
    expect(previewKind({ kind: "file", mimeType: "text/csv", extractionStatus: "extracted" })).toBe("text");
    expect(previewKind({ kind: "file", mimeType: "image/heic", extractionStatus: "unsupported" })).toBe("none");
    expect(previewKind({ kind: "note", mimeType: null, extractionStatus: "none" })).toBe("none");
  });

  it("parses tags like the backend", () => {
    expect(parseTags(" #API, api ,Infra،  ,payments\nops")).toEqual(["api", "infra", "payments", "ops"]);
  });

  it("labels files and categories", () => {
    expect(fileBadge({ kind: "file", extension: "xlsx" })).toBe("XLSX");
    expect(fileBadge({ kind: "link", extension: null })).toBeNull();
    expect(isBuiltInCategory({ slug: "specs" })).toBe(true);
    expect(isBuiltInCategory({ slug: "custom-1a2b3c4d" })).toBe(false);
  });

  it("summarizes scans without zero counts", () => {
    const summary = { scanned: 9, added: 3, updated: 0, duplicates: 1, unchanged: 5, removed: 0, skipped: 0, failed: 0, unreadableFolders: 0 };
    expect(scanSummaryParts(summary)).toEqual([
      { key: "added", count: 3 },
      { key: "duplicates", count: 1 },
      { key: "unchanged", count: 5 },
    ]);
  });

  it("adds up a library sync and a source scan", () => {
    const sync = { folders: 2, added: 3, updated: 0, moved: 1, failed: 0, missing: 0, settling: false, loose: ["Legal"] };
    expect(scanSummaryParts(sync, { added: 4, unchanged: 9 })).toEqual([
      { key: "folders", count: 2 },
      { key: "added", count: 7 },
      { key: "moved", count: 1 },
      { key: "unchanged", count: 9 },
    ]);
  });

  it("splits library paths", () => {
    expect(libraryPathSegments("02-Specs/Payments/api.md")).toEqual(["02-Specs", "Payments", "api.md"]);
    expect(libraryPathSegments(null)).toEqual([]);
  });
});

function folder(id: string, parentId: string | null, title: string, extra: Partial<DocumentFolder> = {}): DocumentFolder {
  return {
    id,
    parentId,
    section: "third_party",
    title,
    folderName: title,
    description: "",
    sortOrder: 0,
    itemCount: 0,
    totalCount: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

describe("fileFamily", () => {
  it("uses the kind for notes, links, and decisions", () => {
    expect(fileFamily({ kind: "note", extension: null, mimeType: null })).toBe("note");
    expect(fileFamily({ kind: "link", extension: null, mimeType: null })).toBe("link");
    expect(fileFamily({ kind: "decision", extension: null, mimeType: null })).toBe("decision");
  });

  it("maps file extensions to icon families", () => {
    const of = (extension: string) => fileFamily({ kind: "file", extension, mimeType: null });
    expect(of("pdf")).toBe("pdf");
    expect(of("DOCX")).toBe("doc");
    expect(of("xlsx")).toBe("sheet");
    expect(of("csv")).toBe("sheet");
    expect(of("pptx")).toBe("slide");
    expect(of("png")).toBe("image");
    expect(of("mp4")).toBe("video");
    expect(of("md")).toBe("text");
    expect(of("zip")).toBe("archive");
    expect(of("json")).toBe("code");
    expect(of("xyz")).toBe("other");
  });

  it("falls back to the MIME type", () => {
    expect(fileFamily({ kind: "file", extension: null, mimeType: "image/heic" })).toBe("image");
    expect(fileFamily({ kind: "file", extension: "", mimeType: "application/pdf" })).toBe("pdf");
  });
});

describe("sheet and markdown files", () => {
  it("matches the backend sheet extensions", () => {
    for (const extension of ["xls", "xlsx", "xlsm", "xlsb", "ods", "csv", "tsv"]) {
      expect(isSheetFile({ kind: "file", extension })).toBe(true);
    }
    expect(isSheetFile({ kind: "file", extension: "numbers" })).toBe(false);
    expect(isSheetFile({ kind: "note", extension: "csv" })).toBe(false);
  });

  it("detects markdown files", () => {
    expect(isMarkdownFile({ kind: "file", extension: "md" })).toBe(true);
    expect(isMarkdownFile({ kind: "file", extension: "txt" })).toBe(false);
  });
});

describe("names and facts inside right-to-left text", () => {
  it("isolates each fact and skips missing ones", () => {
    expect(factLine(["DOC-7", null, false, "1.2 KB"])).toBe("\u2068DOC-7\u2069 \u00b7 \u20681.2 KB\u2069");
  });

  it("lets long file names wrap after separators but keeps numbers whole", () => {
    expect(wrappableName("OAuth2.postman_collection")).toBe("OAuth2.\u200bpostman_\u200bcollection");
    expect(wrappableName("Tech Doc_ver 1.29")).toBe("Tech Doc_\u200bver 1.29");
  });
});

describe("folder tree", () => {
  const folders = [
    folder("stripe", null, "Stripe", { sortOrder: 1 }),
    folder("adyen", null, "Adyen", { sortOrder: 1 }),
    folder("payments", "stripe", "Payments"),
    folder("webhooks", "payments", "Webhooks"),
    folder("onboarding", null, "Onboarding", { section: "subject" }),
    folder("orphan", "missing", "Orphan"),
  ];

  it("builds one sorted tree per section", () => {
    const tree = buildFolderTree(folders);
    expect(tree.subject.map((node) => node.folder.id)).toEqual(["onboarding"]);
    expect(tree.third_party.map((node) => node.folder.id)).toEqual(["adyen", "orphan", "stripe"]);
    const stripe = tree.third_party[2];
    expect(stripe.children[0].folder.id).toBe("payments");
    expect(stripe.children[0].children[0].depth).toBe(2);
  });

  it("flattens depth first", () => {
    const flat = flattenFolderTree(buildFolderTree(folders).third_party).map((node) => node.folder.id);
    expect(flat).toEqual(["adyen", "orphan", "stripe", "payments", "webhooks"]);
  });

  it("orders names like a file manager, whatever the order they were added in", () => {
    const names = ["design-assets", "10-Archive", "SamplePAY", "2-Specs", "BetaTest"];
    const added = names.map((name, index) => folder(name, null, name, { sortOrder: index * 10 }));
    expect(buildFolderTree(added).third_party.map((node) => node.folder.title)).toEqual(["2-Specs", "10-Archive", "BetaTest", "design-assets", "SamplePAY"]);
  });

  it("walks ancestors and subtrees", () => {
    expect(folderAncestry("webhooks", folders).map((item) => item.id)).toEqual(["stripe", "payments", "webhooks"]);
    expect(folderPathLabel("webhooks", folders)).toBe("Stripe / Payments / Webhooks");
    expect(folderPathLabel(null, folders)).toBe("");
    expect([...folderSubtreeIds("stripe", folders)].sort()).toEqual(["payments", "stripe", "webhooks"]);
  });

  it("survives a parent cycle", () => {
    const cyclic = [folder("a", "b", "A"), folder("b", "a", "B")];
    expect(folderAncestry("a", cyclic).length).toBeLessThanOrEqual(2);
  });
});

describe("folder proposal paths", () => {
  it("splits a typed path into at most three trimmed titles", () => {
    expect(parseFolderPath(" Meridian Bank /  Payment   Gateway ")).toEqual(["Meridian Bank", "Payment Gateway"]);
    expect(parseFolderPath("a//b/ /c/d")).toEqual(["a", "b", "c"]);
    expect(parseFolderPath("  ")).toEqual([]);
  });

  it("round-trips through the editable text", () => {
    const path = ["Torob", "Product Feed"];
    expect(parseFolderPath(formatFolderPath(path))).toEqual(path);
  });
});

describe("references and folder search", () => {
  const folder = (id: string, title: string, parentId: string | null = null) =>
    ({ id, title, parentId, section: "subject", description: "", sortOrder: 0 }) as DocumentFolder;
  const folders = [folder("a", "Payments"), folder("b", "Webhooks", "a"), folder("c", "كارت‌ها")];

  it("formats a reference", () => {
    expect(documentRef(42)).toBe("DOC-42");
  });

  it("matches folders by path words, own title first, and folds Arabic letters", () => {
    expect(matchFolders("payments", folders).map((f) => f.id)).toEqual(["a", "b"]);
    expect(matchFolders("pay web", folders).map((f) => f.id)).toEqual(["b"]);
    expect(matchFolders("کارتها", folders).map((f) => f.id)).toEqual(["c"]);
    expect(matchFolders(" ", folders)).toEqual([]);
  });
});

describe("library filters", () => {
  const options = [
    { id: "category:1", label: "Architecture and Design", count: 4 },
    { id: "tag:payments", label: "#payments", count: 3 },
    { id: "tag:pdf-export", label: "#pdf-export", count: 1 },
    { id: "ext:pdf", label: "PDF", count: 2 },
  ];
  const ids = (query: string) => suggestFilters(query, options).options.map((option) => option.id);

  it("matches the start of any word in a filter's name", () => {
    expect(ids("arch")).toEqual(["category:1"]);
    expect(ids("design")).toEqual(["category:1"]);
    expect(ids("pdf")).toEqual(["tag:pdf-export", "ext:pdf"]);
    expect(ids("esign")).toEqual([]);
    expect(ids("p")).toEqual([]);
  });

  it("offers only tags after #", () => {
    expect(ids("#p")).toEqual(["tag:payments", "tag:pdf-export"]);
  });

  it("falls back to the last word and keeps the rest of the text", () => {
    expect(suggestFilters("invoice 2026 pay", options)).toEqual({ options: [options[1]], rest: "invoice 2026" });
    expect(suggestFilters("architecture and", options)).toEqual({ options: [options[0]], rest: "" });
  });

  it("adds a folder's matches to every folder above it", () => {
    const folder = (id: string, parentId: string | null) => ({ id, parentId, title: id, section: "subject", sortOrder: 0 }) as DocumentFolder;
    const counts = subtreeCounts(
      [
        { id: "a", count: 1 },
        { id: "c", count: 2 },
        { id: "gone", count: 5 },
      ],
      [folder("a", null), folder("b", "a"), folder("c", "b"), folder("d", null)],
    );
    expect([...counts]).toEqual([
      ["a", 3],
      ["b", 2],
      ["c", 2],
    ]);
  });
});
