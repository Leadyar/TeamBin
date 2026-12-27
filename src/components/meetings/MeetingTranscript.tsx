import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import { microphoneFailure, openMicrophone } from "../../lib/microphone";
import {
  clearMeetingTranscript,
  getMeetingTranscript,
  listTranscriptionLanguages,
  sendTranscriptionAudio,
  startTranscription,
  stopTranscription,
  type TranscriptionLanguage,
} from "../../lib/tauri/transcription";
import { clockText, transcriptRecordings } from "../../lib/transcript";
import { languageOptions } from "../../lib/transcriptionLanguages";
import { AlertCircleIcon, ChevronDownIcon, MicIcon, SquareIcon, TrashIcon } from "../shared/Icons";
import { VoiceWave, addLevels, noLevels } from "./VoiceWave";

const LANGUAGE_KEY = "teambin.transcription.language";

type Phase = "idle" | "preparing" | "recording" | "stopping";

type Props = {
  workspaceId: string;
  noteId: string | null;
  /** Saves the note when it is new; the transcript is stored with it. */
  ensureSaved: () => Promise<string>;
  onActiveChange: (active: boolean) => void;
  /** The note cannot be saved yet, so there is nothing to record into. */
  disabled?: boolean;
  /** Moves to this section when the editor opens. */
  focusOnOpen?: boolean;
};

/** Records the meeting and shows its transcript, recognized on this device. */
export function MeetingTranscript({ workspaceId, noteId, ensureSaved, onActiveChange, disabled = false, focusOnOpen = false }: Props) {
  const { t, locale } = useI18n();
  const headingId = useId();
  const [languages, setLanguages] = useState<TranscriptionLanguage[]>([]);
  const [language, setLanguage] = useState(() => localStorage.getItem(LANGUAGE_KEY) ?? locale);
  const [phase, setPhase] = useState<Phase>("idle");
  const [percent, setPercent] = useState<number | null>(null);
  const [transcript, setTranscript] = useState("");
  const [partial, setPartial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const levels = useRef(noLevels());
  const mounted = useRef(true);
  const stopActive = useRef<(() => Promise<void>) | null>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);

  const options = useMemo(() => languageOptions(languages, locale), [languages, locale]);
  const selected = languages.find((item) => item.id === language);

  useEffect(() => {
    mounted.current = true;
    listTranscriptionLanguages()
      .then(setLanguages)
      .catch((reason) => setError(formatCommandError(reason)));
    return () => {
      mounted.current = false;
      // Leaving the note ends the recording; its last words are still saved.
      void stopActive.current?.().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!noteId) return;
    getMeetingTranscript(workspaceId, noteId)
      .then(setTranscript)
      .catch((reason) => setError(formatCommandError(reason)));
  }, [workspaceId, noteId]);

  useEffect(() => {
    if (focusOnOpen) sectionRef.current?.focus();
  }, [focusOnOpen]);

  useEffect(() => onActiveChange(phase !== "idle"), [phase, onActiveChange]);

  useEffect(() => {
    if (phase !== "recording") return;
    const startedAt = Date.now();
    setSeconds(0);
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 500);
    return () => clearInterval(timer);
  }, [phase]);

  // Follows the newest words, unless the user scrolled up to read.
  const following = useRef(true);
  useEffect(() => {
    const text = textRef.current;
    if (text && phase === "recording" && following.current) text.scrollTop = text.scrollHeight;
  }, [transcript, partial, phase]);

  const describe = (reason: unknown) => {
    const failure = microphoneFailure(reason);
    return failure ? t(($) => $.meetingsPage.transcript.microphone[failure]) : formatCommandError(reason);
  };

  async function start() {
    setPhase("preparing");
    setError(null);
    setPercent(null);
    levels.current = noLevels();
    following.current = true;
    let closeMicrophone: (() => void) | null = null;
    let recordingId: string | null = null;
    // Chunks are sent one after another, so they arrive in order.
    let sending = Promise.resolve();
    try {
      const id = await ensureSaved();
      closeMicrophone = await openMicrophone(
        (samples) => {
          const current = recordingId;
          if (!current) return;
          addLevels(levels.current, samples);
          sending = sending.then(() => sendTranscriptionAudio(current, samples)).catch(() => void stop());
        },
        () => void stop(),
      );
      recordingId = await startTranscription({ workspaceId, meetingNoteId: id, language }, (event) => {
        if (event.type === "download") setPercent(event.percent);
        if (event.type === "final") setTranscript((text) => text + event.text);
        if (event.type === "partial") setPartial(event.text);
        if (event.type === "failed") void stop();
      });
      const startedId = recordingId;
      const close = closeMicrophone;
      stopActive.current = async () => {
        stopActive.current = null;
        close();
        await sending;
        await stopTranscription(startedId);
      };
      if (!mounted.current) {
        await stopActive.current();
        return;
      }
      setLanguages((items) => items.map((item) => (item.id === language ? { ...item, downloaded: true } : item)));
      setPhase("recording");
    } catch (reason) {
      closeMicrophone?.();
      setError(describe(reason));
      setPhase("idle");
    }
  }

  async function stop() {
    const stopRecording = stopActive.current;
    if (!stopRecording) return;
    setPhase("stopping");
    try {
      await stopRecording();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setPartial("");
      setPhase("idle");
    }
  }

  async function clear() {
    if (!noteId) return;
    try {
      await clearMeetingTranscript(workspaceId, noteId);
      setTranscript("");
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setConfirmClear(false);
    }
  }

  const live = phase === "recording" || phase === "stopping";
  const downloading = phase === "preparing" && percent !== null && percent < 100;
  const status = downloading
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
          <h4 id={headingId}>{t(($) => $.meetingsPage.transcript.title)}</h4>
          {live && (
            <span className="mt-recorder-clock">
              <span className="mt-recording-dot" role="img" aria-label={t(($) => $.meetingsPage.transcript.recording)} />
              <span role="timer">{clock(seconds)}</span>
            </span>
          )}
        </div>
        {!live && <p className="mt-recorder-desc">{t(($) => $.meetingsPage.transcript.desc)}</p>}
        <div className="mt-recorder-line">
          {live ? (
            <VoiceWave levels={levels} moving={phase === "recording"} />
          ) : (
            <span className="mt-recorder-rest" aria-hidden="true">
              <span style={{ inlineSize: `${downloading ? percent : 0}%` }} />
            </span>
          )}
        </div>
        <div className="mt-recorder-controls">
          {live ? (
            <button type="button" className="mt-recorder-btn is-stop" disabled={phase === "stopping"} onClick={() => void stop()}>
              <SquareIcon size={16} />
              <span>{t(($) => $.meetingsPage.transcript.stop)}</span>
            </button>
          ) : (
            <button type="button" className="mt-recorder-btn" disabled={disabled || phase === "preparing" || !selected} onClick={() => void start()}>
              <MicIcon size={16} />
              <span>{t(($) => $.meetingsPage.transcript.start)}</span>
            </button>
          )}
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
            <ChevronDownIcon size={14} />
          </span>
          <span className="mt-recorder-status" role="status">
            {status}
          </span>
        </div>
      </div>
      {error && (
        <p className="sx-msg is-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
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
                  <p dir="auto">{line.text}</p>
                </li>
              ))}
            </ol>
          ))}
          {live && (
            <div className="mt-transcript-live">
              <p dir="auto">{partial || t(($) => $.meetingsPage.transcript.listening)}</p>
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
