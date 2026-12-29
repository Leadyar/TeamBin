//! Live transcription of a meeting with TinyASR, on this device.
//!
//! The window records the microphone and sends 16 kHz samples here. A worker
//! thread recognizes them and appends each final piece to the note's
//! `transcript`, so a crash loses at most the last few seconds. The audio is
//! never written to disk and never leaves the device.
//!
//! The speech models are not part of the app: the pack of the chosen language
//! is downloaded once (about 35 MB) from a pinned revision and used only when
//! its SHA-256 matches [`catalog`].

mod catalog;
mod resample;

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use tinyasr::{Event, Files, Models, Options, Session, Word};
use uuid::Uuid;

use crate::application::documents::recordings;
use crate::application::meetings::ensure_meeting_note;
use crate::error::AppError;
use crate::infrastructure::system_audio::{self, SystemAudio};
use catalog::{ModelFile, VAD};
use resample::Resampler;

const MODEL_BASE_URL: &str = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/7a22af6ecb5b28aab96afb92be6b528b079a4d7d/models";
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// How often finished text is written to the note while recording.
const SAVE_INTERVAL: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionLanguage {
    /// Language codes joined with `+`; more than one means that the recognizer
    /// picks the language of each sentence.
    pub id: String,
    pub codes: Vec<&'static str>,
    pub download_bytes: u64,
    pub downloaded: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionStartInput {
    pub workspace_id: String,
    pub destination: Destination,
    /// An `id` of [`TranscriptionLanguage`].
    pub language: String,
    /// Also listens to the sound of the computer, and marks each line with who
    /// spoke: the user into the microphone, or the others in an online meeting.
    #[serde(default)]
    pub separate_voices: bool,
}

/// Where the recognized text goes.
#[derive(Debug, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Destination {
    MeetingNote {
        id: String,
    },
    /// A new note in the recordings folder of the Document center.
    Document {
        title: String,
        /// Names of the two sources in the text, in the user's language.
        microphone_label: String,
        computer_label: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionStarted {
    pub id: String,
    /// The note that was created for [`Destination::Document`].
    pub document_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TranscriptionEvent {
    Download {
        percent: u8,
    },
    /// Final text, ready to append to the transcript.
    Final {
        text: String,
    },
    /// The words still being recognized; replaces the speaker's previous one.
    Partial {
        speaker: Option<Speaker>,
        text: String,
    },
    /// How loud the computer's sound is, from 0 to 1, for each
    /// [`LEVEL_SAMPLES`]. Silence is not reported.
    ComputerLevel {
        level: f32,
    },
    /// The recording stopped because its text could not be saved; [`stop`]
    /// returns the error.
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Speaker {
    /// The microphone.
    Me,
    /// The sound of the computer.
    Others,
}

enum Audio {
    /// 16 kHz.
    Microphone(Vec<i16>),
    Computer {
        samples: Vec<f32>,
        sample_rate: f64,
    },
}

struct Recording {
    id: String,
    document_id: Option<String>,
    audio: Sender<Audio>,
    computer: Option<SystemAudio>,
    worker: JoinHandle<Result<(), AppError>>,
}

/// There is one microphone, so one recording at a time.
static RECORDING: Mutex<Option<Recording>> = Mutex::new(None);
/// Keeps two starts from downloading the same file at once.
static DOWNLOADING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn recording() -> std::sync::MutexGuard<'static, Option<Recording>> {
    RECORDING.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn languages(data_dir: &Path) -> Vec<TranscriptionLanguage> {
    let dir = models_dir(data_dir);
    catalog::choices()
        .into_iter()
        .map(|choice| TranscriptionLanguage {
            id: choice.codes.join("+"),
            downloaded: dir.join(choice.model.local_name()).is_file(),
            download_bytes: choice.model.bytes,
            codes: choice.codes,
        })
        .collect()
}

/// The text of a document that is being recorded is not the user's to change yet.
pub fn ensure_not_recorded(document_id: &str) -> Result<(), AppError> {
    match recording().as_ref() {
        Some(running) if running.document_id.as_deref() == Some(document_id) => {
            Err(AppError::invalid("errors.invalid.documentRecording"))
        }
        _ => Ok(()),
    }
}

/// Prepares the language's model and starts a recording; returns its id. A
/// recording that is still running is finished and saved first.
pub async fn start(
    pool: SqlitePool,
    http: &reqwest::Client,
    data_dir: &Path,
    input: TranscriptionStartInput,
    on_event: impl Fn(TranscriptionEvent) + Send + 'static,
) -> Result<TranscriptionStarted, AppError> {
    match &input.destination {
        Destination::MeetingNote { id } => {
            ensure_meeting_note(&pool, &input.workspace_id, id).await?;
        }
        Destination::Document { .. } => {
            recordings::require_folder(&pool, &input.workspace_id).await?;
        }
    }
    let choice = catalog::choices()
        .into_iter()
        .find(|choice| choice.codes.join("+") == input.language)
        .ok_or_else(|| AppError::invalid("errors.invalid.transcriptionLanguage"))?;

    let dir = models_dir(data_dir);
    let (asr, vad) = {
        let _one_at_a_time = DOWNLOADING.lock().await;
        let vad = ensure_model(http, &dir, &VAD, |_| {}).await?;
        let asr = ensure_model(http, &dir, choice.model, |percent| {
            on_event(TranscriptionEvent::Download { percent })
        })
        .await?;
        (asr, vad)
    };
    let models = blocking(move || load_models(&asr, &vad)).await?;

    if input.separate_voices && !system_audio::available() {
        return Err(AppError::invalid("errors.invalid.computerAudio"));
    }

    let previous = recording().take();
    finish(previous).await?;

    let id = Uuid::new_v4().to_string();
    let (audio, samples) = channel();
    let separate = input.separate_voices;
    let computer = if separate {
        let audio = audio.clone();
        let started = blocking(move || {
            SystemAudio::start(Box::new(move |samples, sample_rate| {
                // Fails only while the recording ends.
                let _ = audio.send(Audio::Computer {
                    samples,
                    sample_rate,
                });
            }))
            .map_err(|error| {
                eprintln!("[transcription] system audio: {error}");
                AppError::invalid("errors.invalid.computerAudio")
            })
        });
        Some(started.await?)
    } else {
        None
    };
    // Last, so that a recording that cannot start leaves no empty document.
    let document_id = match &input.destination {
        Destination::MeetingNote { .. } => None,
        Destination::Document { title, .. } => {
            Some(recordings::create(&pool, &input.workspace_id, title.clone()).await?)
        }
    };
    let recorded_document = document_id.clone();
    let runtime = tokio::runtime::Handle::current();
    let worker = std::thread::Builder::new()
        .name("transcription".to_owned())
        .spawn(move || {
            let save = |text: &str| {
                runtime.block_on(async {
                    match (&input.destination, &recorded_document) {
                        (Destination::MeetingNote { id }, _) => {
                            append(&pool, &input.workspace_id, id, text).await
                        }
                        (
                            Destination::Document {
                                microphone_label,
                                computer_label,
                                ..
                            },
                            Some(id),
                        ) => {
                            let paragraphs =
                                document_paragraphs(text, microphone_label, computer_label);
                            recordings::append(&pool, &input.workspace_id, id, paragraphs).await
                        }
                        (Destination::Document { .. }, None) => Ok(()),
                    }
                })
            };
            let mut result = recognize(&models, &choice.codes, separate, samples, &on_event, save);
            if let Some(id) = &recorded_document {
                let finished = runtime.block_on(recordings::finish(&pool, &input.workspace_id, id));
                result = result.and(finished);
            }
            if result.is_err() {
                on_event(TranscriptionEvent::Failed);
            }
            result
        })
        .map_err(|error| AppError::Unavailable(error.to_string()))?;
    let replaced = recording().replace(Recording {
        id: id.clone(),
        document_id: document_id.clone(),
        audio,
        computer,
        worker,
    });
    finish(replaced).await?;
    Ok(TranscriptionStarted { id, document_id })
}

/// Adds recorded samples (16 kHz, mono) to a running recording.
pub fn push_audio(id: &str, samples: Vec<i16>) -> Result<(), AppError> {
    recording()
        .as_mut()
        .filter(|recording| recording.id == id)
        .and_then(|recording| {
            if let Some(computer) = &mut recording.computer {
                computer.follow_output();
            }
            recording.audio.send(Audio::Microphone(samples)).ok()
        })
        .ok_or_else(|| AppError::invalid("errors.invalid.transcriptionStopped"))
}

/// Recognizes what is left, saves it, and ends the recording. Stopping one that
/// already ended does nothing.
pub async fn stop(id: &str) -> Result<(), AppError> {
    let current = recording().take_if(|recording| recording.id == id);
    finish(current).await
}

async fn finish(recording: Option<Recording>) -> Result<(), AppError> {
    let Some(Recording {
        audio,
        computer,
        worker,
        ..
    }) = recording
    else {
        return Ok(());
    };
    blocking(move || {
        // The worker ends when nobody can send audio any more.
        drop(computer);
        drop(audio);
        worker
            .join()
            .unwrap_or_else(|_| Err(AppError::Unavailable("speech recognition failed".into())))
    })
    .await
}

pub async fn transcript(
    pool: &SqlitePool,
    workspace_id: &str,
    note_id: &str,
) -> Result<String, AppError> {
    sqlx::query_scalar("SELECT transcript FROM meeting_notes WHERE id = ? AND workspace_id = ?")
        .bind(note_id)
        .bind(workspace_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("meeting note", note_id))
}

pub async fn clear(pool: &SqlitePool, workspace_id: &str, note_id: &str) -> Result<(), AppError> {
    ensure_meeting_note(pool, workspace_id, note_id).await?;
    sqlx::query(
        "UPDATE meeting_notes SET transcript = '', updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(Utc::now().to_rfc3339())
    .bind(note_id)
    .bind(workspace_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub(crate) async fn append(
    pool: &SqlitePool,
    workspace_id: &str,
    note_id: &str,
    text: &str,
) -> Result<(), AppError> {
    let result = sqlx::query(
        "UPDATE meeting_notes SET transcript = transcript || ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?",
    )
    .bind(text)
    .bind(Utc::now().to_rfc3339())
    .bind(note_id)
    .bind(workspace_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("meeting note", note_id));
    }
    Ok(())
}

/// One voice source with a recognizer of its own.
struct Track<'m> {
    speaker: Option<Speaker>,
    session: Session<'m>,
    /// Samples heard so far, which is the time in the recording.
    heard: usize,
}

impl<'m> Track<'m> {
    fn new(models: &'m Models, codes: &[&str], speaker: Option<Speaker>) -> Self {
        let clock = Instant::now();
        let options = Options {
            clock: Some(Box::new(move || clock.elapsed().as_secs_f64())),
            ..Options::default()
        };
        Self {
            speaker,
            session: Session::new(models, codes, options),
            heard: 0,
        }
    }

    fn push(&mut self, samples: &[f32]) -> Vec<Event> {
        self.heard += samples.len();
        self.session.push(samples)
    }
}

/// The computer's sound pauses while nothing plays. Beyond this many samples it
/// is filled with silence, so that both sources stay on one clock.
const MAX_LAG: usize = 16_000;
/// What is left of a lag, for sound that is still on its way.
const KEPT_LAG: usize = 4_000;

fn missing_silence(microphone: usize, computer: usize) -> usize {
    match microphone.saturating_sub(computer) {
        lag if lag > MAX_LAG => lag - KEPT_LAG,
        _ => 0,
    }
}

/// The bars of the microphone's wave are as long: three for a chunk of 2048.
const LEVEL_SAMPLES: usize = 683;

/// From 0 (silence) to 1 (loud); the same scale as `loudness` in
/// `src/lib/transcript.ts`.
fn loudness(samples: &[f32]) -> f32 {
    let power = samples.iter().map(|s| s * s).sum::<f32>() / samples.len().max(1) as f32;
    ((10.0 * (power + 1e-9).log10() + 55.0) / 45.0).clamp(0.0, 1.0)
}

/// Runs until every sender of `samples` is dropped.
fn recognize(
    models: &Models,
    codes: &[&str],
    separate: bool,
    samples: Receiver<Audio>,
    on_event: &impl Fn(TranscriptionEvent),
    mut save: impl FnMut(&str) -> Result<(), AppError>,
) -> Result<(), AppError> {
    let mut microphone = Track::new(models, codes, separate.then_some(Speaker::Me));
    let mut computer = separate.then(|| Track::new(models, codes, Some(Speaker::Others)));
    let mut resampler = Resampler::default();
    let mut unmeasured: Vec<f32> = Vec::new();
    // An empty line comes before each recording in the transcript.
    let mut separator = "\n";
    let mut unsaved = String::new();
    let mut saved_at = Instant::now();
    let mut report = |speaker: Option<Speaker>, events: Vec<Event>, unsaved: &mut String| {
        for event in events {
            match event {
                Event::Commit(words) if !words.is_empty() => {
                    let text = format!(
                        "{}{}",
                        std::mem::take(&mut separator),
                        transcript_line(&words, speaker)
                    );
                    unsaved.push_str(&text);
                    on_event(TranscriptionEvent::Final { text });
                }
                Event::Partial { open, tail } => {
                    let words: Vec<Word> = open.into_iter().chain(tail).collect();
                    on_event(TranscriptionEvent::Partial {
                        speaker,
                        text: join_words(&words),
                    });
                }
                _ => {}
            }
        }
    };
    loop {
        match samples.recv_timeout(SAVE_INTERVAL) {
            Ok(Audio::Microphone(chunk)) => {
                let audio: Vec<f32> = chunk.iter().map(|&s| f32::from(s) / 32768.0).collect();
                report(microphone.speaker, microphone.push(&audio), &mut unsaved);
            }
            Ok(Audio::Computer {
                samples,
                sample_rate,
            }) => {
                if let Some(track) = &mut computer {
                    let audio = resampler.push(&samples, sample_rate);
                    unmeasured.extend_from_slice(&audio);
                    let measured = unmeasured.len() / LEVEL_SAMPLES * LEVEL_SAMPLES;
                    for part in unmeasured
                        .drain(..measured)
                        .as_slice()
                        .chunks(LEVEL_SAMPLES)
                    {
                        let level = loudness(part);
                        if level > 0.0 {
                            on_event(TranscriptionEvent::ComputerLevel { level });
                        }
                    }
                    report(track.speaker, track.push(&audio), &mut unsaved);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        if let Some(track) = &mut computer {
            let silence = missing_silence(microphone.heard, track.heard);
            if silence > 0 {
                report(track.speaker, track.push(&vec![0.0; silence]), &mut unsaved);
            }
        }
        if !unsaved.is_empty() && saved_at.elapsed() >= SAVE_INTERVAL {
            save(&unsaved)?;
            unsaved.clear();
            saved_at = Instant::now();
        }
    }
    report(
        microphone.speaker,
        microphone.session.finish(),
        &mut unsaved,
    );
    if let Some(track) = &mut computer {
        report(track.speaker, track.session.finish(), &mut unsaved);
    }
    if !unsaved.is_empty() {
        save(&unsaved)?;
    }
    Ok(())
}

/// `[00:00:05] text`, or `[00:00:05 me] text` when the voices are separated.
fn transcript_line(words: &[Word], speaker: Option<Speaker>) -> String {
    let seconds = words.first().map_or(0.0, |word| word.start).max(0.0) as u64;
    let (hours, minutes, seconds) = (seconds / 3600, seconds / 60 % 60, seconds % 60);
    let speaker = match speaker {
        Some(Speaker::Me) => " me",
        Some(Speaker::Others) => " others",
        None => "",
    };
    format!(
        "[{hours:02}:{minutes:02}:{seconds:02}{speaker}] {}\n",
        join_words(words)
    )
}

/// Transcript lines as Markdown paragraphs: `**00:00:05** text`, or
/// `**00:00:05 Microphone:** text` when the voices are separated.
fn document_paragraphs(text: &str, microphone: &str, computer: &str) -> Vec<String> {
    text.lines()
        .filter_map(|line| line.strip_prefix('[')?.split_once("] "))
        .map(|(head, words)| match head.split_once(' ') {
            Some((time, speaker)) => {
                let label = if speaker == "me" {
                    microphone
                } else {
                    computer
                };
                format!("**{time} {label}:** {words}")
            }
            None => format!("**{head}** {words}"),
        })
        .collect()
}

fn join_words(words: &[Word]) -> String {
    let mut text = String::new();
    for word in words {
        if !text.is_empty() && !word.join {
            text.push(' ');
        }
        text.push_str(&word.text);
    }
    text
}

fn load_models(asr: &Path, vad: &Path) -> Result<Models, AppError> {
    let read = |path: &Path| std::fs::read(path).map_err(|e| AppError::Path(e.to_string()));
    let mut models = Models::load(Files {
        asr: &read(asr)?,
        vad: &read(vad)?,
    })
    .map_err(|error| AppError::Unavailable(format!("speech model: {error}")))?;
    // Half the cores at most: the meeting itself runs on this computer, too.
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    models.set_threads((cores / 2).clamp(1, 4));
    Ok(models)
}

fn models_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("speech-models")
}

/// The unpacked model file, downloaded first when it is not there yet.
async fn ensure_model(
    http: &reqwest::Client,
    dir: &Path,
    model: &'static ModelFile,
    on_percent: impl Fn(u8),
) -> Result<PathBuf, AppError> {
    let path = dir.join(model.local_name());
    if path.is_file() {
        return Ok(path);
    }
    let failed = |_: reqwest::Error| AppError::invalid("errors.invalid.speechModelDownload");
    let mut response = http
        .get(format!("{MODEL_BASE_URL}/{}", model.file))
        .timeout(DOWNLOAD_TIMEOUT)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(failed)?;
    let mut packed = Vec::with_capacity(model.bytes as usize);
    let mut reported = None;
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        packed.extend_from_slice(&chunk);
        if packed.len() as u64 > model.bytes {
            break;
        }
        let percent = (packed.len() as u64 * 100 / model.bytes) as u8;
        if reported.replace(percent) != Some(percent) {
            on_percent(percent);
        }
    }
    blocking(move || {
        unpack(&packed, model, &path)?;
        Ok(path)
    })
    .await
}

/// Checks a downloaded file against the catalog and stores it unpacked. The file
/// appears under its final name only when it is complete.
fn unpack(packed: &[u8], model: &ModelFile, path: &Path) -> Result<(), AppError> {
    let hash = crate::infrastructure::sync::encode_hex(&Sha256::digest(packed));
    if hash != model.sha256 {
        return Err(AppError::invalid("errors.invalid.speechModelDownload"));
    }
    let io = |error: std::io::Error| AppError::Path(error.to_string());
    let mut bytes = Vec::new();
    flate2::read::GzDecoder::new(packed)
        .read_to_end(&mut bytes)
        .map_err(io)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(io)?;
    }
    let partial = path.with_extension("part");
    std::fs::write(&partial, bytes).map_err(io)?;
    std::fs::rename(&partial, path).map_err(io)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|error| AppError::Unavailable(error.to_string()))?
}

#[cfg(test)]
mod tests;
