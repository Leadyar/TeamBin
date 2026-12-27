-- What was said in the meeting, written by the on-device speech recognition.
-- One line per piece of speech, each starting with its time in the recording.
ALTER TABLE meeting_notes ADD COLUMN transcript TEXT NOT NULL DEFAULT '';
