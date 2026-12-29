use super::*;
use flate2::{write::GzEncoder, Compression};
use std::io::Write;

fn word(text: &str, start: f32, join: bool) -> Word {
    Word {
        text: text.to_owned(),
        start,
        end: start,
        join,
    }
}

#[test]
fn every_choice_has_a_unique_id_and_a_pack_with_its_languages() {
    let choices = catalog::choices();
    let ids: std::collections::HashSet<_> = choices.iter().map(|c| c.codes.join("+")).collect();
    assert_eq!(ids.len(), choices.len());
    for id in ["en", "fa", "en+fa"] {
        assert!(ids.contains(id), "{id}");
    }
    for choice in &choices {
        assert!(choice.codes.iter().all(|c| choice.model.codes.contains(c)));
        assert_eq!(choice.model.sha256.len(), 64);
    }
}

#[test]
fn a_line_has_the_time_and_joins_syllables() {
    let words = [
        word("你", 3725.4, false),
        word("好", 3725.9, true),
        word("Sara", 3726.0, false),
    ];
    assert_eq!(transcript_line(&words, None), "[01:02:05] 你好 Sara\n");
    assert_eq!(
        transcript_line(&words, Some(Speaker::Others)),
        "[01:02:05 others] 你好 Sara\n"
    );
}

#[test]
fn only_a_model_with_the_expected_hash_is_stored() {
    let dir = std::env::temp_dir().join(format!("teambin-model-{}", Uuid::new_v4()));
    let path = dir.join("model.tzf");
    let mut gz = GzEncoder::new(Vec::new(), Compression::fast());
    gz.write_all(b"weights").unwrap();
    let packed = gz.finish().unwrap();
    let model = |sha256: String| ModelFile {
        file: "model.tzf.gz",
        bytes: packed.len() as u64,
        sha256: sha256.leak(),
        codes: &[],
    };

    assert!(unpack(&packed, &model("0".repeat(64)), &path).is_err());
    assert!(!path.exists());

    let hash = crate::infrastructure::sync::encode_hex(&Sha256::digest(&packed));
    unpack(&packed, &model(hash), &path).unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"weights");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn loudness_goes_from_silence_to_full_scale() {
    assert_eq!(loudness(&[0.0; 100]), 0.0);
    assert_eq!(loudness(&[1.0; 100]), 1.0);
    // The same value as in transcript.test.ts.
    assert!((0.3..0.8).contains(&loudness(&[1000.0 / 32768.0; 100])));
}

#[test]
fn a_quiet_computer_stays_on_the_clock_of_the_microphone() {
    // A small lag is sound on its way.
    assert_eq!(missing_silence(20_000, 5_000), 0);
    assert_eq!(missing_silence(5_000, 20_000), 0);
    assert_eq!(missing_silence(100_000, 0), 100_000 - KEPT_LAG);
}

/// Downloads the models of a language and recognizes a real recording. Uses the
/// network, so it runs only by hand:
/// `TINYASR_MODELS=<dir> TINYASR_PCM=<16 kHz mono s16le file> TINYASR_LANG=en+fa
/// cargo test real_speech -- --ignored --nocapture`
#[tokio::test]
#[ignore = "downloads speech models"]
async fn real_speech_is_recognized() {
    let env = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
    let dir = PathBuf::from(env("TINYASR_MODELS"));
    let language = env("TINYASR_LANG");
    let choice = catalog::choices()
        .into_iter()
        .find(|choice| choice.codes.join("+") == language)
        .unwrap();
    let http = reqwest::Client::new();
    let asr = ensure_model(&http, &dir, choice.model, |_| {})
        .await
        .unwrap();
    let vad = ensure_model(&http, &dir, &VAD, |_| {}).await.unwrap();
    let models = load_models(&asr, &vad).unwrap();
    let known = models.langs();
    assert!(choice.codes.iter().all(|code| known.contains(code)));

    let pcm: Vec<i16> = std::fs::read(env("TINYASR_PCM"))
        .unwrap()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| i16::from_le_bytes(*b))
        .collect();
    // The others' voices, 16-bit samples at 48 kHz.
    let others: Vec<f32> = std::env::var("TINYASR_OTHERS_PCM")
        .map(|path| std::fs::read(path).unwrap())
        .unwrap_or_default()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| f32::from(i16::from_le_bytes(*b)) / 32768.0)
        .collect();
    let (audio, samples) = channel();
    for (index, chunk) in pcm.chunks(4096).enumerate() {
        audio.send(Audio::Microphone(chunk.to_vec())).unwrap();
        if let Some(samples) = others.chunks(4096 * 3).nth(index) {
            let samples = samples.to_vec();
            let sample_rate = 48_000.0;
            audio
                .send(Audio::Computer {
                    samples,
                    sample_rate,
                })
                .unwrap();
        }
    }
    drop(audio);
    let started = Instant::now();
    let mut saved = String::new();
    recognize(
        &models,
        &choice.codes,
        !others.is_empty(),
        samples,
        &|_| {},
        |text| {
            saved.push_str(text);
            Ok(())
        },
    )
    .unwrap();
    println!(
        "{:.1} s of audio in {:.1} s\n{saved}",
        pcm.len() as f32 / 16_000.0,
        started.elapsed().as_secs_f32()
    );
    assert!(!saved.is_empty());
}

#[test]
fn a_document_gets_a_paragraph_for_each_line() {
    assert_eq!(
        document_paragraphs(
            "\n[00:00:05 me] Hi.\n[00:00:07 others] Hello [you].\n",
            "Mic",
            "Meeting"
        ),
        [
            "**00:00:05 Mic:** Hi.",
            "**00:00:07 Meeting:** Hello [you]."
        ]
    );
    assert_eq!(
        document_paragraphs("\n[01:00:05] Hi.\n", "", ""),
        ["**01:00:05** Hi."]
    );
}
