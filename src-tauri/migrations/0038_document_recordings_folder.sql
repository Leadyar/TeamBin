-- Where recordings without a meeting are stored. Local, like the library folder.
ALTER TABLE document_settings
    ADD COLUMN recordings_folder_id TEXT REFERENCES document_folders(id) ON DELETE SET NULL;
