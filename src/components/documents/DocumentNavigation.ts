import { createContext, useContext } from "react";

/** App-level navigation into the Documents screen, for links shown elsewhere (tasks, meetings). */
export type DocumentNavigation = {
  openDocument: (documentId: string) => void;
  openFolder: (folderId: string) => void;
  openLibrary: () => void;
  /** Where the library folder is chosen. */
  openSettings: () => void;
};

export const DocumentNavigationContext = createContext<DocumentNavigation | null>(null);

export function useDocumentNavigation(): DocumentNavigation | null {
  return useContext(DocumentNavigationContext);
}
