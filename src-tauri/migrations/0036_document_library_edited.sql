-- A library file edited in the app or in the library folder is no longer a copy
-- of its source. A later scan adds a changed source file as a document of its
-- own instead of replacing the edited one (ADR 0019).
ALTER TABLE document_items ADD COLUMN library_edited INTEGER NOT NULL DEFAULT 0;
