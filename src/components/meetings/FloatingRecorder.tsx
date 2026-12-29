import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import { microphoneFailure } from "../../lib/microphone";
import { clockText, transcriptRecordings } from "../../lib/transcript";
import { Maximize2Icon, SquareIcon, XIcon } from "../shared/Icons";
import { VoiceWave } from "./VoiceWave";
import { computerLevels, dismissRecording, stopRecording, useMeetingRecording, useRecordingSeconds, voiceLevels, type MeetingRecording } from "./meetingRecorder";

type Props = {
  /** Something lies over the note, so its own recorder cannot be reached. */
  covered: boolean;
  /** Goes to the recorded note or document; false when another window has to be closed first. */
  onOpen: (recording: MeetingRecording) => boolean;
};

const EDGE = 8;
const LAST_WORDS = 12;

/** The running meeting recording, above every page and window. It can be dragged out of the way. */
export function FloatingRecorder({ covered, onOpen }: Props) {
  const { t, locale } = useI18n();
  const recording = useMeetingRecording();
  const seconds = useRecordingSeconds(recording);
  const [blocked, setBlocked] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const grip = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!blocked) return;
    const timer = setTimeout(() => setBlocked(false), 4000);
    return () => clearTimeout(timer);
  }, [blocked]);

  // Back to its corner, rather than outside a smaller window.
  useEffect(() => {
    const reset = () => setPosition(null);
    window.addEventListener("resize", reset);
    return () => window.removeEventListener("resize", reset);
  }, []);

  const { phase, error, outcome, title, percent, partials, transcript } = recording;
  if ((phase === "idle" && !error && !outcome) || (recording.docked && !covered)) return null;

  function grab(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as Element).closest("button")) return;
    const box = event.currentTarget.getBoundingClientRect();
    grip.current = { x: event.clientX - box.left, y: event.clientY - box.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function drag(event: PointerEvent<HTMLElement>) {
    if (!grip.current) return;
    const { offsetWidth, offsetHeight } = event.currentTarget;
    const within = (value: number, size: number) => Math.max(EDGE, Math.min(value, size - EDGE));
    setPosition({
      left: within(event.clientX - grip.current.x, window.innerWidth - offsetWidth),
      top: within(event.clientY - grip.current.y, window.innerHeight - offsetHeight),
    });
  }

  const drop = () => {
    grip.current = null;
  };

  const failure = microphoneFailure(error);
  const line = error
    ? failure
      ? t(($) => $.meetingsPage.transcript.microphone[failure])
      : formatCommandError(error)
    : outcome && !blocked
      ? outcome === "saved"
        ? t(($) => $.meetingsPage.transcript.savedIn, { folder: recording.folderTitle ?? "" })
        : t(($) => $.meetingsPage.transcript.nothingSaid)
    : blocked
      ? t(($) => $.meetingsPage.transcript.closeWindowFirst)
      : phase === "preparing"
        ? percent !== null && percent < 100
          ? t(($) => $.meetingsPage.transcript.downloading, { percent })
          : t(($) => $.meetingsPage.transcript.preparing)
        : phase === "stopping"
          ? t(($) => $.meetingsPage.transcript.stopping)
          : null;

  const openLabel = recording.noteId ? t(($) => $.meetingsPage.transcript.openMeeting) : t(($) => $.meetingsPage.transcript.openDocument);
  const latest = partials.at(-1) ?? transcriptRecordings(transcript).at(-1)?.at(-1);

  return createPortal(
    <section
      className={`rec-float is-${phase} ${error ? "is-error" : ""}`}
      aria-label={t(($) => $.meetingsPage.transcript.floating)}
      style={position ? { ...position, right: "auto", bottom: "auto" } : undefined}
      onPointerDown={grab}
      onPointerMove={drag}
      onPointerUp={drop}
      onPointerCancel={drop}
    >
      <span className="rec-float-orb" aria-hidden="true" />
      <div className="rec-float-text">
        <div className="rec-float-head">
          <strong dir="auto">{title || t(($) => $.meetingsPage.editor.untitled)}</strong>
          {phase === "recording" && <span role="timer">{clockText(seconds, intlLocale(locale))}</span>}
        </div>
        {/* What is said is not announced: it would talk over the meeting. */}
        {line === null ? (
          <p dir="auto">
            {latest?.speaker && <b dir="auto">{t(($) => $.meetingsPage.transcript.speaker[latest.speaker!])}: </b>}
            {latest ? lastWords(latest.text) : t(($) => $.meetingsPage.transcript.listening)}
          </p>
        ) : (
          <p role={error ? "alert" : "status"} className="is-status">
            {line}
          </p>
        )}
      </div>
      {phase === "recording" && (
        <div className="rec-float-wave">
          <span className="is-me">
            <VoiceWave levels={voiceLevels} moving />
          </span>
          {recording.separateVoices && (
            <span className="is-others">
              <VoiceWave levels={computerLevels} moving />
            </span>
          )}
        </div>
      )}
      <div className="rec-float-actions">
        {/* A document can be opened when it is complete. */}
        {(recording.noteId || (phase === "idle" && recording.documentId)) && (
          <button
            type="button"
            aria-label={openLabel}
            title={openLabel}
            onClick={() => {
              const opened = onOpen(recording);
              setBlocked(!opened);
              if (opened && outcome) dismissRecording();
            }}
          >
            <Maximize2Icon size={15} />
          </button>
        )}
        {phase === "idle" ? (
          <button type="button" aria-label={t(($) => $.common.close)} title={t(($) => $.common.close)} onClick={dismissRecording}>
            <XIcon size={15} />
          </button>
        ) : (
          <button
            type="button"
            className="is-stop"
            disabled={phase === "stopping"}
            aria-label={t(($) => $.meetingsPage.transcript.stopRecording)}
            title={t(($) => $.meetingsPage.transcript.stopRecording)}
            onClick={() => void stopRecording()}
          >
            <SquareIcon size={13} />
          </button>
        )}
      </div>
    </section>,
    document.body,
  );
}

/** The end of a long sentence: the newest words matter. */
function lastWords(text: string): string {
  const words = text.trim().split(/\s+/);
  return words.length > LAST_WORDS ? `… ${words.slice(-LAST_WORDS).join(" ")}` : words.join(" ");
}
