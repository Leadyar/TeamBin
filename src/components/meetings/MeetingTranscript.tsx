import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import { microphoneFailure } from "../../lib/microphone";
import {
  canSeparateVoices,
  clearMeetingTranscript,
  getMeetingTranscript,
  listTranscriptionLanguages,
  type TranscriptionLanguage,
} from "../../lib/tauri/transcription";
import { clockText, transcriptRecordings } from "../../lib/transcript";
import { languageOptions } from "../../lib/transcriptionLanguages";
import { AlertCircleIcon, ChevronDownIcon, HeadphonesIcon, InfoIcon, MicIcon, Minimize2Icon, SquareIcon, TrashIcon } from "../shared/Icons";
import { VoiceWave } from "./VoiceWave";
import { computerLevels, dockRecording, startRecording, stopRecording, useMeetingRecording, useRecordingSeconds, voiceLevels } from "./meetingRecorder";

const LANGUAGE_KEY = "teambin.transcription.language";
const SEPARATE_KEY = "teambin.transcription.separateVoices";
/** Long enough for somebody in the meeting to have said something. */
const SILENT_AFTER_SECONDS = 15;

type Props = {
  workspaceId: string;
  noteId: string | null;
  /** Saves the note when it is new; the transcript is stored with it. */
  ensureSaved: () => Promise<{ id: string; title: string }>;
  /** Closes the note while the recording goes on in the floating recorder. */
  onMinimize: () => void;
  /** Whether this section is on screen, and not behind another tab. */
  visible?: boolean;
  /** The note cannot be saved yet, so there is nothing to record into. */
  disabled?: boolean;
  /** Moves to this section when the editor opens. */
  focusOnOpen?: boolean;
};

/** Records the meeting and shows its transcript, recognized on this device. */
export function MeetingTranscript({ workspaceId, noteId, ensureSaved, onMinimize, visible = true, disabled = false, focusOnOpen = false }: Props) {
  const { t, locale } = useI18n();
  const headingId = useId();
  const infoId = useId();
  const laneId = useId();
  const recording = useMeetingRecording();
  const seconds = useRecordingSeconds(recording);
  const [languages, setLanguages] = useState<TranscriptionLanguage[]>([]);
  const [language, setLanguage] = useState(() => localStorage.getItem(LANGUAGE_KEY) ?? locale);
  const [canSeparate, setCanSeparate] = useState(false);
  const [separate, setSeparate] = useState(() => localStorage.getItem(SEPARATE_KEY) !== "false");
  const [savedTranscript, setSavedTranscript] = useState("");
  const [saving, setSaving] = useState(false);
  const [ownError, setOwnError] = useState<unknown>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);

  const isThisNote = noteId !== null && recording.noteId === noteId;
  const active = isThisNote && recording.phase !== "idle";
  const otherActive = !isThisNote && recording.phase !== "idle";
  const phase = active ? recording.phase : saving ? "preparing" : "idle";
  // While it is prepared, the recorder is still reading the saved text.
  const live = phase === "recording" || phase === "stopping";
  const transcript = live ? recording.transcript : savedTranscript;
  const partials = active ? recording.partials : [];
  const computerSilent = phase === "recording" && recording.separateVoices && !recording.computerHeard && seconds >= SILENT_AFTER_SECONDS;
  const percent = active ? recording.percent : null;
  const error = ownError ?? (isThisNote ? recording.error : null);

  const options = useMemo(() => languageOptions(languages, locale), [languages, locale]);
  const selected = languages.find((item) => item.id === language);

  useEffect(() => {
    canSeparateVoices().then(setCanSeparate).catch(setOwnError);
  }, []);

  // Again once a recording runs: its model is downloaded now.
  useEffect(() => {
    listTranscriptionLanguages().then(setLanguages).catch(setOwnError);
  }, [live]);

  useEffect(() => {
    if (!noteId || live) return;
    let cancelled = false;
    getMeetingTranscript(workspaceId, noteId)
      .then((text) => !cancelled && setSavedTranscript(text))
      .catch((reason) => !cancelled && setOwnError(reason));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, noteId, live]);

  // Shown after the recording until the saved text is read again.
  useEffect(() => {
    if (live) setSavedTranscript(recording.transcript);
  }, [live, recording.transcript]);

  useEffect(() => {
    if (!isThisNote || !visible) return;
    dockRecording(true);
    return () => dockRecording(false);
  }, [isThisNote, visible]);

  useEffect(() => {
    if (focusOnOpen) sectionRef.current?.focus();
  }, [focusOnOpen]);

  // Follows the newest words, unless the user scrolled up to read.
  const following = useRef(true);
  useEffect(() => {
    const text = textRef.current;
    if (text && live && following.current) text.scrollTop = text.scrollHeight;
  }, [transcript, partials, live]);

  const describe = (reason: unknown) => {
    const failure = microphoneFailure(reason);
    return failure ? t(($) => $.meetingsPage.transcript.microphone[failure]) : formatCommandError(reason);
  };

  async function start() {
    setSaving(true);
    setOwnError(null);
    following.current = true;
    try {
      const note = await ensureSaved();
      void startRecording({ workspaceId, noteId: note.id, title: note.title, language, separateVoices: canSeparate && separate });
    } catch (reason) {
      setOwnError(reason);
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    if (!noteId) return;
    try {
      await clearMeetingTranscript(workspaceId, noteId);
      setSavedTranscript("");
    } catch (reason) {
      setOwnError(reason);
    } finally {
      setConfirmClear(false);
    }
  }

  const withComputer = active ? recording.separateVoices : separate;
  const downloading = phase === "preparing" && percent !== null && percent < 100;
  const status = otherActive
    ? t(($) => $.meetingsPage.transcript.otherActive, { title: recording.title })
    : downloading
    ? t(($) => $.meetingsPage.transcript.downloading, { percent })
    : phase === "preparing"
      ? t(($) => $.meetingsPage.transcript.preparing)
      : phase === "stopping"
        ? t(($) => $.meetingsPage.transcript.stopping)
        : phase === "idle" && selected && !selected.downloaded
          ? t(($) => $.meetingsPage.transcript.downloadOnce, { size: Math.round(selected.downloadBytes / 1_000_000) })
          : null;
  const recordings = useMemo(() => transcriptRecordings(transcript), [transcript]);
  const clock = (value: number) => clockText(value, intlLocale(locale));

  return (
    <section ref={sectionRef} tabIndex={-1} className="mt-transcript" aria-labelledby={headingId}>
      <div className={`mt-recorder is-${phase}`}>
        <div className="mt-recorder-head">
          <span className="mt-recorder-orb" aria-hidden="true" />
          <div className="mt-recorder-title">
            <h4 id={headingId}>{t(($) => $.meetingsPage.transcript.title)}</h4>
            <span className="mt-recorder-info">
              <button type="button" aria-label={t(($) => $.meetingsPage.transcript.about)} aria-describedby={infoId}>
                <InfoIcon size={15} />
              </button>
              <span role="tooltip" id={infoId}>
                <span>{t(($) => $.meetingsPage.transcript.desc)}</span>
                {canSeparate && <span>{t(($) => $.meetingsPage.transcript.separateHint)}</span>}
              </span>
            </span>
            {live && (
              <span className="mt-recorder-clock">
                <span className="mt-recording-dot" role="img" aria-label={t(($) => $.meetingsPage.transcript.recording)} />
                <span role="timer">{clock(seconds)}</span>
              </span>
            )}
          </div>
          {/* The language is fixed while recording. */}
          {!active && (
            <span className="mt-recorder-select">
              <select
                className="mt-recorder-language"
                aria-label={t(($) => $.meetingsPage.transcript.language)}
                value={language}
                disabled={phase !== "idle"}
                onChange={(event) => {
                  setLanguage(event.target.value);
                  localStorage.setItem(LANGUAGE_KEY, event.target.value);
                }}
              >
                <optgroup label={t(($) => $.meetingsPage.transcript.mixed)}>
                  {options.mixed.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={t(($) => $.meetingsPage.transcript.single)}>
                  {options.single.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </optgroup>
              </select>
              <ChevronDownIcon size={13} />
            </span>
          )}
          {active && (
            <button type="button" className="mt-recorder-btn is-quiet" onClick={onMinimize}>
              <Minimize2Icon size={14} />
              <span>{t(($) => $.meetingsPage.transcript.minimize)}</span>
            </button>
          )}
          {live ? (
            <button type="button" className="mt-recorder-btn is-stop" disabled={phase === "stopping"} onClick={() => void stopRecording()}>
              <SquareIcon size={13} />
              <span>{t(($) => $.meetingsPage.transcript.stop)}</span>
            </button>
          ) : (
            <button type="button" className="mt-recorder-btn" disabled={disabled || otherActive || phase === "preparing" || !selected} onClick={() => void start()}>
              <MicIcon size={14} />
              <span>{t(($) => $.meetingsPage.transcript.start)}</span>
            </button>
          )}
        </div>
        <div className="mt-lanes">
          <div className="mt-lane is-me">
            <MicIcon size={14} />
            <span className="mt-lane-name">{t(($) => $.meetingsPage.transcript.speaker.me)}</span>
            <span className="mt-lane-wave">{live && <VoiceWave levels={voiceLevels} moving={phase === "recording"} />}</span>
          </div>
          {canSeparate && (
            <div className={`mt-lane is-others ${withComputer ? "" : "is-off"}`}>
              <HeadphonesIcon size={14} />
              <span className="mt-lane-name" id={laneId}>
                {t(($) => $.meetingsPage.transcript.speaker.others)}
              </span>
              <span className="mt-lane-wave">{live && withComputer && <VoiceWave levels={computerLevels} moving={phase === "recording"} />}</span>
              {!active && (
                <label className="sx-switch">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-labelledby={laneId}
                    checked={separate}
                    disabled={phase !== "idle"}
                    onChange={(event) => {
                      setSeparate(event.target.checked);
                      localStorage.setItem(SEPARATE_KEY, String(event.target.checked));
                    }}
                  />
                  <span className="sx-switch-track" aria-hidden="true" />
                </label>
              )}
            </div>
          )}
        </div>
        <span className="mt-recorder-status" role="status">
          {status}
        </span>
        {downloading && <span className="mt-recorder-progress" style={{ inlineSize: `${percent}%` }} aria-hidden="true" />}
      </div>
      {computerSilent && (
        <p className="sx-msg" role="status">
          <AlertCircleIcon size={15} />
          <span>{t(($) => $.meetingsPage.transcript.othersSilent)}</span>
        </p>
      )}
      {Boolean(error) && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{describe(error)}</span>
        </p>
      )}
      {(transcript || live) && (
        <div
          ref={textRef}
          className="mt-transcript-text"
          tabIndex={0}
          role="region"
          aria-labelledby={headingId}
          onScroll={(event) => {
            const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
            following.current = scrollHeight - scrollTop - clientHeight < 40;
          }}
        >
          {recordings.map((lines, index) => (
            <ol key={index} className="mt-transcript-recording">
              {lines.map((line, row) => (
                <li key={row}>
                  <span className="mt-transcript-time">{line.seconds !== null && clock(line.seconds)}</span>
                  <p dir="auto">
                    {line.speaker && <b dir="auto" className={`mt-speaker is-${line.speaker}`}>{t(($) => $.meetingsPage.transcript.speaker[line.speaker!])}</b>}
                    {line.text}
                  </p>
                </li>
              ))}
            </ol>
          ))}
          {live && (
            <div className="mt-transcript-live">
              {partials.length === 0 && <p>{t(($) => $.meetingsPage.transcript.listening)}</p>}
              {partials.map(({ speaker, text }) => (
                <p key={speaker ?? ""} dir="auto">
                  {speaker && <b dir="auto" className={`mt-speaker is-${speaker}`}>{t(($) => $.meetingsPage.transcript.speaker[speaker])}</b>}
                  {text}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
      {phase === "idle" && transcript && (
        <button
          type="button"
          className={`sx-btn is-sm mt-transcript-clear ${confirmClear ? "is-danger" : "is-ghost"}`}
          onClick={() => (confirmClear ? void clear() : setConfirmClear(true))}
          onBlur={() => setConfirmClear(false)}
        >
          <TrashIcon size={14} />
          <span>{confirmClear ? t(($) => $.meetingsPage.transcript.clearConfirm) : t(($) => $.meetingsPage.transcript.clear)}</span>
        </button>
      )}
    </section>
  );
}
