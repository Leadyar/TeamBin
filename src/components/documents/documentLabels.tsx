import { fileFamily, type FileFamily } from "../../lib/documents";
import type { Translate } from "../../lib/i18n";
import type { DocumentCategory, DocumentItem, DocumentKind } from "../../lib/tauri/documents";
import {
  AlignLeftIcon,
  ArchiveIcon,
  CodeIcon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  ImageIcon,
  LightbulbIcon,
  LinkIcon,
  MusicIcon,
  PresentationIcon,
  TableIcon,
  VideoIcon,
} from "../shared/Icons";

const BUILT_IN = ["architecture", "specs", "processes", "meetings", "reports", "team", "media", "links", "unsorted"] as const;
type BuiltInSlug = (typeof BUILT_IN)[number];

function isBuiltIn(slug: string): slug is BuiltInSlug {
  return (BUILT_IN as readonly string[]).includes(slug);
}

/** Display name: the user's own name, else the translation of a built-in slug. */
export function categoryLabel(t: Translate, category: Pick<DocumentCategory, "slug" | "name" | "folderName">): string {
  if (category.name) return category.name;
  if (isBuiltIn(category.slug)) return t(($) => $.documents.categoryNames[category.slug as BuiltInSlug]);
  return category.folderName;
}

export function kindLabel(t: Translate, kind: DocumentKind): string {
  return t(($) => $.documents.kinds[kind]);
}

export function KindIcon({ kind, size = 16 }: { kind: DocumentKind; size?: number }) {
  switch (kind) {
    case "link":
      return <LinkIcon size={size} />;
    case "note":
      return <AlignLeftIcon size={size} />;
    case "decision":
      return <LightbulbIcon size={size} />;
    default:
      return <FileTextIcon size={size} />;
  }
}

export function CategoryIcon({ size = 14 }: { size?: number }) {
  return <FolderIcon size={size} />;
}

function FamilyGlyph({ family, size }: { family: FileFamily; size: number }) {
  switch (family) {
    case "pdf":
    case "doc":
    case "text":
      return <FileTextIcon size={size} />;
    case "sheet":
      return <TableIcon size={size} />;
    case "slide":
      return <PresentationIcon size={size} />;
    case "image":
      return <ImageIcon size={size} />;
    case "video":
      return <VideoIcon size={size} />;
    case "audio":
      return <MusicIcon size={size} />;
    case "code":
      return <CodeIcon size={size} />;
    case "archive":
      return <ArchiveIcon size={size} />;
    case "link":
      return <LinkIcon size={size} />;
    case "note":
      return <AlignLeftIcon size={size} />;
    case "decision":
      return <LightbulbIcon size={size} />;
    default:
      return <FileIcon size={size} />;
  }
}

/** Type icon in a tinted square, coloured by file family (pdf, sheet, image, ...). */
export function FileTypeIcon({
  item,
  size = 16,
  className = "",
}: {
  item: Pick<DocumentItem, "kind" | "extension" | "mimeType">;
  size?: number;
  className?: string;
}) {
  const family = fileFamily(item);
  return (
    <span className={`docs-type-icon family-${family} ${className}`} aria-hidden="true">
      <FamilyGlyph family={family} size={size} />
    </span>
  );
}
