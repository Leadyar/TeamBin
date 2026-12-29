import { useState } from "react";
import { folderPathLabel } from "../../lib/documents";
import { useI18n } from "../../lib/i18n";
import type { DocumentFolder } from "../../lib/tauri/documents";
import { ChevronDownIcon, FolderIcon } from "../shared/Icons";
import { LibraryPicker, type FolderPlace } from "./LibraryPicker";

type Props = {
  workspaceId: string;
  folders: DocumentFolder[];
  value: FolderPlace;
  onChange: (place: FolderPlace) => void;
  /** Names the field; also the title of the window. */
  label: string;
  hint?: string;
  noFolderLabel?: string;
  topLevel?: boolean;
  without?: string;
  disabled?: boolean;
  onFoldersChanged?: (folders: DocumentFolder[]) => void;
};

/** A form field that shows a library folder and opens the picker to change it. */
export function LibraryFolderField({ workspaceId, folders, value, onChange, label, hint, noFolderLabel, topLevel, without, disabled, onFoldersChanged }: Props) {
  const { t } = useI18n();
  const [picking, setPicking] = useState(false);
  const sectionLabel = (section: "subject" | "third_party") =>
    section === "subject" ? t(($) => $.documents.folders.sectionSubjects) : t(($) => $.documents.folders.sectionThirdParty);
  const text =
    value.type === "folder"
      ? folderPathLabel(value.folderId, folders)
      : value.type === "section"
        ? t(($) => $.documents.folders.topLevel, { section: sectionLabel(value.section) })
        : (noFolderLabel ?? "");

  return (
    <>
      <button
        type="button"
        className="docs-folder-field"
        aria-haspopup="dialog"
        aria-label={`${label}: ${text}`}
        title={text}
        disabled={disabled}
        onClick={() => setPicking(true)}
      >
        <FolderIcon size={14} />
        <span dir="auto">{text}</span>
        <ChevronDownIcon size={13} />
      </button>
      {picking && (
        <LibraryPicker
          select="folder"
          workspaceId={workspaceId}
          title={label}
          hint={hint}
          confirmLabel={t(($) => $.documents.folders.chooseHere)}
          current={value}
          noFolderLabel={noFolderLabel}
          topLevel={topLevel}
          without={without}
          onFoldersChanged={onFoldersChanged}
          onClose={() => setPicking(false)}
          onPick={(place) => {
            setPicking(false);
            onChange(place);
          }}
        />
      )}
    </>
  );
}
