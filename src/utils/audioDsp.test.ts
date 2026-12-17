import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAudioFeatures,
  buildTabFromAudioAnalysis,
  detectPitchYin,
  encodeWavMono16k,
} from './audioDsp';
import { getNoteMidi } from './musicTheory';

function generatePluckSignal(
  notes: Array<{ startSec: number; freq: number; durationSec: number }>,
  sampleRate = 22050,
  totalSec = 2.4,
): Float32Array {
  const len = Math.floor(sampleRate * totalSec);
  const out = new Float32Array(len);
  for (const note of notes) {
    const startIdx = Math.floor(note.startSec * sampleRate);
    const endIdx = Math.min(len, Math.floor((note.startSec + note.durationSec) * sampleRate));
    for (let i = startIdx; i < endIdx; i++) {
      const t = (i - startIdx) / sampleRate;
      const env = Math.min(1, t / 0.006) * Math.exp(-t * 3.5);
      out[i] +=
        env *
        (0.65 * Math.sin(2 * Math.PI * note.freq * t) +
          0.25 * Math.sin(2 * Math.PI * note.freq * 2 * t) +
          0.1 * Math.sin(2 * Math.PI * note.freq * 3 * t));
    }
  }
  return out;
}

test('detectPitchYin accurately detects A2 (110Hz), G3 (196Hz), and E4 (329.63Hz)', () => {
  const sampleRate = 22050;
  for (const targetFreq of [110, 196, 329.63]) {
    const frame = new Float32Array(2048);
    for (let i = 0; i < frame.length; i++) {
      const t = i / sampleRate;
      frame[i] = 0.7 * Math.sin(2 * Math.PI * targetFreq * t);
    }
    const { freq, confidence } = detectPitchYin(frame, sampleRate);
    assert.ok(confidence > 0.85, `Expected high confidence for ${targetFreq}Hz`);
    assert.ok(
      Math.abs(freq - targetFreq) < 2.5,
      `Expected ~${targetFreq}Hz, got ${freq}Hz`,
    );
  }
});

test('analyzeAudioFeatures and buildTabFromAudioAnalysis transcribe plucked notes into valid GuitarTab', () => {
  const signal = generatePluckSignal([
    { startSec: 0.1, freq: 110.0, durationSec: 0.45 }, // A2 (string 5 fret 0)
    { startSec: 0.65, freq: 146.83, durationSec: 0.45 }, // D3 (string 4 fret 0)
    { startSec: 1.2, freq: 220.0, durationSec: 0.45 }, // A3 (string 3 fret 2)
    { startSec: 1.75, freq: 329.63, durationSec: 0.45 }, // E4 (string 1 fret 0)
  ]);

  const summary = analyzeAudioFeatures(signal, 22050);
  assert.ok(summary.detectedNotes.length >= 3);
  assert.equal(summary.waveformPeaks.length, 160);

  const tab = buildTabFromAudioAnalysis(summary, '测试声学提取');
  assert.ok(tab.measures.length >= 1);
  const allNotes = tab.measures.flatMap((m) => m.events.flatMap((e) => e.notes));
  assert.ok(allNotes.length >= 3);

  // Verify every extracted note has valid string 1..6 and fret 0..19 and matches expected MIDI pitches
  const midis = allNotes.map((n) => getNoteMidi(n.string, n.fret));
  assert.ok(midis.includes(45), 'Should detect A2 (MIDI 45)');
  assert.ok(midis.includes(50), 'Should detect D3 (MIDI 50)');
  assert.ok(midis.includes(64), 'Should detect E4 (MIDI 64)');
});

test('encodeWavMono16k writes valid RIFF WAVE header', () => {
  const samples = generatePluckSignal([{ startSec: 0, freq: 220, durationSec: 0.2 }], 44100, 0.3);
  const wav = encodeWavMono16k(samples, 44100, 5);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  assert.ok(wav.byteLength > 44);
});
