//! Brings the computer's sound to the 16 kHz the recognizer expects.

use std::f64::consts::PI;

const OUTPUT_RATE: f64 = 16_000.0;
/// Zero crossings of the filter on each side.
const LOBES: f64 = 8.0;

/// Windowed-sinc resampler for a stream of chunks.
#[derive(Default)]
pub struct Resampler {
    rate: f64,
    /// Input that later output still needs.
    input: Vec<f32>,
    /// Where the next output sample lies in `input`.
    position: f64,
}

impl Resampler {
    pub fn push(&mut self, samples: &[f32], rate: f64) -> Vec<f32> {
        if self.rate != rate {
            *self = Self {
                rate,
                ..Self::default()
            };
        }
        self.input.extend_from_slice(samples);
        let step = rate / OUTPUT_RATE;
        // Removes what 16 kHz cannot hold; it would come back as noise.
        let cutoff = (1.0 / step).min(1.0);
        let reach = LOBES / cutoff;
        let mut output = Vec::with_capacity((samples.len() as f64 / step) as usize + 1);
        while self.position + reach < self.input.len() as f64 {
            let first = (self.position - reach).ceil().max(0.0) as usize;
            let last = (self.position + reach).floor() as usize;
            let mut sum = 0.0;
            for (index, sample) in self.input[first..=last].iter().enumerate() {
                let distance = (first + index) as f64 - self.position;
                let x = PI * distance * cutoff;
                let sinc = if x.abs() < 1e-9 { 1.0 } else { x.sin() / x };
                let window = 0.5 + 0.5 * (PI * distance / reach).cos();
                sum += f64::from(*sample) * sinc * window * cutoff;
            }
            output.push(sum as f32);
            self.position += step;
        }
        let done = (self.position - reach).max(0.0) as usize;
        self.input.drain(..done.min(self.input.len()));
        self.position -= done as f64;
        output
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Loudness of a tone after resampling in chunks, without the start and end.
    fn tone(rate: f64, hertz: f64) -> (usize, f32) {
        let input: Vec<f32> = (0..rate as usize)
            .map(|i| (2.0 * PI * hertz * i as f64 / rate).sin() as f32)
            .collect();
        let mut resampler = Resampler::default();
        let output: Vec<f32> = input
            .chunks(480)
            .flat_map(|chunk| resampler.push(chunk, rate))
            .collect();
        let peak = output[200..output.len() - 200]
            .iter()
            .fold(0.0_f32, |max, sample| max.max(sample.abs()));
        (output.len(), peak)
    }

    #[test]
    fn speech_passes_and_what_16_khz_cannot_hold_does_not() {
        for rate in [48_000.0, 44_100.0, 24_000.0, 16_000.0] {
            let (length, peak) = tone(rate, 1_000.0);
            assert!((15_950..=16_000).contains(&length), "{rate}: {length}");
            assert!((0.97..1.03).contains(&peak), "{rate}: {peak}");
        }
        assert!(tone(48_000.0, 12_000.0).1 < 0.02);
    }
}
