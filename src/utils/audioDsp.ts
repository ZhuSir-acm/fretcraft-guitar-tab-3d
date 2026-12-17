import type { GuitarTab, TabEvent, TabMeasure } from '../types/tab';
import {
  STANDARD_TUNING_NAMES,
  freqToMidi,
  mapMidiToBestStringFret,
  midiToNoteName,
} from './musicTheory';

export interface DetectedOnsetNote {
  timeSec: number;
  durationSec: number;
  freqHz: number;
  midi: number;
  noteName: string;
  confidence: number;
  rms: number;
}

export interface AudioAnalysisSummary {
  durationSec: number;
  estimatedTempo: number;
  waveformPeaks: number[];
  detectedNotes: DetectedOnsetNote[];
}

/**
 * Downsamples mono Float32 samples to 16 kHz 16-bit PCM WAV bytes.
 */
export function encodeWavMono16k(
  samples: Float32Array,
  sourceSampleRate: number,
  maxDurationSec = 45,
): Uint8Array {
  const targetRate = 16000;
  const maxSourceSamples = Math.min(
    samples.length,
    Math.floor(sourceSampleRate * maxDurationSec),
  );
  const ratio = sourceSampleRate / targetRate;
  const targetLength = Math.max(1, Math.floor(maxSourceSamples / ratio));

  const buffer = new ArrayBuffer(44 + targetLength * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + targetLength * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, targetLength * 2, true);

  let offset = 44;
  for (let i = 0; i < targetLength; i++) {
    const srcIdx = Math.min(maxSourceSamples - 1, Math.floor(i * ratio));
    const clamped = Math.max(-1, Math.min(1, samples[srcIdx]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * YIN fundamental frequency estimator optimized for guitar range (75 Hz .. 1320 Hz).
 */
export function detectPitchYin(
  frame: Float32Array,
  sampleRate: number,
  minFreq = 75,
  maxFreq = 1320,
): { freq: number; confidence: number } {
  const n = frame.length;
  const half = Math.floor(n / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(half - 2, Math.floor(sampleRate / minFreq));
  if (maxTau <= minTau) return { freq: 0, confidence: 0 };

  // Check RMS energy first to ignore silence
  let energy = 0;
  for (let i = 0; i < n; i++) energy += frame[i] * frame[i];
  const rms = Math.sqrt(energy / n);
  if (rms < 0.008) return { freq: 0, confidence: 0 };

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < half; j++) {
      const d = frame[j] - frame[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmnd = new Float32Array(maxTau + 1);
  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmnd[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  const threshold = 0.16;
  let bestTau = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmnd[tau] < threshold) {
      while (tau + 1 <= maxTau && cmnd[tau + 1] < cmnd[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  if (bestTau === -1) {
    // Fallback to global minimum within guitar range
    let minVal = Infinity;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        bestTau = tau;
      }
    }
    if (bestTau === -1 || minVal > 0.45) {
      return { freq: 0, confidence: 0 };
    }
  }

  // Parabolic interpolation for sub-sample accuracy
  let betterTau = bestTau;
  if (bestTau > 1 && bestTau < maxTau) {
    const s0 = cmnd[bestTau - 1];
    const s1 = cmnd[bestTau];
    const s2 = cmnd[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-6) {
      betterTau = bestTau + (s2 - s0) / denom;
    }
  }

  const freq = sampleRate / betterTau;
  const confidence = Math.max(0, Math.min(1, 1 - cmnd[bestTau]));
  return { freq, confidence };
}

/**
 * Computes waveform peaks, acoustic note onsets, tempo estimate, and pitch candidates.
 */
export function analyzeAudioFeatures(
  samples: Float32Array,
  sampleRate: number,
  waveformBins = 160,
): AudioAnalysisSummary {
  const durationSec = samples.length / Math.max(1, sampleRate);

  // 1. Waveform peaks for UI visualization
  const waveformPeaks: number[] = [];
  const binSize = Math.max(1, Math.floor(samples.length / waveformBins));
  for (let b = 0; b < waveformBins; b++) {
    const start = b * binSize;
    const end = Math.min(samples.length, start + binSize);
    let maxAmp = 0;
    for (let i = start; i < end; i++) {
      const v = Math.abs(samples[i]);
      if (v > maxAmp) maxAmp = v;
    }
    waveformPeaks.push(Number(maxAmp.toFixed(3)));
  }

  // 2. Asymmetric forward/backward RMS flux for sharp pluck onset detection
  const hopSec = 0.015; // 15ms hop
  const hopSamples = Math.max(128, Math.floor(sampleRate * hopSec));
  const halfWin = Math.max(256, Math.floor(sampleRate * 0.03)); // 30ms half-window
  const flux: number[] = [];
  const forwardRms: number[] = [];
  const positions: number[] = [];

  for (let pos = halfWin; pos + halfWin < samples.length; pos += hopSamples) {
    let prevSq = 0;
    for (let i = pos - halfWin; i < pos; i++) {
      const s = samples[i];
      prevSq += s * s;
    }
    let nextSq = 0;
    for (let i = pos; i < pos + halfWin; i++) {
      const s = samples[i];
      nextSq += s * s;
    }
    const pRms = Math.sqrt(prevSq / halfWin);
    const nRms = Math.sqrt(nextSq / halfWin);
    forwardRms.push(nRms);
    positions.push(pos / sampleRate);
    flux.push(Math.max(0, nRms - pRms * 1.15));
  }

  const maxRms = Math.max(...forwardRms, 1e-5);
  const maxFlux = Math.max(...flux, 1e-5);
  const onsetIndices: number[] = [];
  const minOnsetGapFrames = Math.ceil(0.09 / hopSec); // >= 90ms between onsets

  for (let f = 1; f < flux.length - 1; f++) {
    const isPeak = flux[f] >= flux[f - 1] && flux[f] >= flux[f + 1];
    if (
      isPeak &&
      flux[f] > maxFlux * 0.12 &&
      forwardRms[f] > maxRms * 0.08 &&
      (onsetIndices.length === 0 || f - onsetIndices[onsetIndices.length - 1] >= minOnsetGapFrames)
    ) {
      onsetIndices.push(f);
    }
  }

  // 3. Extract pitch after each onset (offset +25ms to skip pick transient noise)
  const detectedNotes: DetectedOnsetNote[] = [];
  const pitchWinSize = Math.min(4096, Math.max(1024, Math.floor(sampleRate * 0.064)));

  for (let idx = 0; idx < onsetIndices.length; idx++) {
    const fIdx = onsetIndices[idx];
    const onsetTime = positions[fIdx];
    const nextOnsetTime =
      idx + 1 < onsetIndices.length ? positions[onsetIndices[idx + 1]] : durationSec;
    const duration = Math.max(0.15, Math.min(2.0, nextOnsetTime - onsetTime));

    const pitchStart = Math.min(
      samples.length - pitchWinSize,
      Math.floor((onsetTime + 0.025) * sampleRate),
    );
    if (pitchStart < 0 || pitchStart + pitchWinSize > samples.length) continue;

    const frame = samples.subarray(pitchStart, pitchStart + pitchWinSize);
    const { freq, confidence } = detectPitchYin(frame, sampleRate);
    if (freq > 0 && confidence >= 0.45) {
      const midi = Math.round(freqToMidi(freq));
      if (midi >= 40 && midi <= 88) {
        detectedNotes.push({
          timeSec: Number(onsetTime.toFixed(3)),
          durationSec: Number(duration.toFixed(3)),
          freqHz: Number(freq.toFixed(2)),
          midi,
          noteName: midiToNoteName(midi),
          confidence: Number(confidence.toFixed(2)),
          rms: Number(forwardRms[fIdx].toFixed(3)),
        });
      }
    }
  }

  // 4. Estimate BPM from inter-onset intervals
  const iois: number[] = [];
  for (let i = 1; i < detectedNotes.length; i++) {
    const dt = detectedNotes[i].timeSec - detectedNotes[i - 1].timeSec;
    if (dt >= 0.15 && dt <= 1.5) iois.push(dt);
  }
  let estimatedTempo = 96;
  if (iois.length >= 2) {
    iois.sort((a, b) => a - b);
    const medianIoi = iois[Math.floor(iois.length / 2)];
    let bpm = Math.round(60 / medianIoi);
    while (bpm > 150) bpm = Math.round(bpm / 2);
    while (bpm < 65) bpm = Math.round(bpm * 2);
    estimatedTempo = Math.max(60, Math.min(160, bpm));
  }

  return {
    durationSec: Number(durationSec.toFixed(2)),
    estimatedTempo,
    waveformPeaks,
    detectedNotes,
  };
}

/**
 * Local DSP acoustic transcription into a playable GuitarTab.
 */
export function buildTabFromAudioAnalysis(
  summary: AudioAnalysisSummary,
  title = '声学提取吉他谱',
  capo = 0,
  tuning: string[] = STANDARD_TUNING_NAMES,
): GuitarTab {
  const tempo = summary.estimatedTempo || 96;
  const beatSec = 60 / tempo;
  const beatsPerMeasure = 4;

  const eventsByMeasure = new Map<number, TabEvent[]>();
  let preferredAnchor = 2;

  for (let i = 0; i < summary.detectedNotes.length; i++) {
    const n = summary.detectedNotes[i];
    // Quantize onset to nearest 16th-note (0.25 beat)
    const rawBeat = n.timeSec / beatSec;
    const quantizedBeat = Math.round(rawBeat * 4) / 4;
    const measureIdx = Math.floor(quantizedBeat / beatsPerMeasure);
    const beatInMeasure = Number((quantizedBeat - measureIdx * beatsPerMeasure).toFixed(2));
    const durationBeats = Math.max(
      0.25,
      Math.min(beatsPerMeasure - beatInMeasure, Math.round((n.durationSec / beatSec) * 4) / 4 || 0.5),
    );

    const mapped = mapMidiToBestStringFret(n.midi, preferredAnchor, tuning, capo);
    if (!mapped) continue;
    if (mapped.fret > 0) {
      preferredAnchor = Math.max(1, mapped.fret);
    }

    const list = eventsByMeasure.get(measureIdx) ?? [];
    // Merge simultaneous notes on the same quantized beat
    const existing = list.find((ev) => Math.abs(ev.startBeat - beatInMeasure) < 0.05);
    if (existing) {
      if (!existing.notes.some((ex) => ex.string === mapped.string)) {
        existing.notes.push({ string: mapped.string, fret: mapped.fret, technique: 'normal' });
      }
    } else {
      list.push({
        id: `dsp-ev-${measureIdx}-${list.length}`,
        startBeat: beatInMeasure,
        durationBeats,
        notes: [{ string: mapped.string, fret: mapped.fret, technique: 'normal' }],
      });
    }
    eventsByMeasure.set(measureIdx, list);
  }

  const maxMeasureIdx = Math.max(0, ...Array.from(eventsByMeasure.keys()), 3);
  const measures: TabMeasure[] = [];
  for (let m = 0; m <= maxMeasureIdx; m++) {
    measures.push({
      id: `dsp-m-${m}`,
      index: m,
      beats: beatsPerMeasure,
      events: (eventsByMeasure.get(m) ?? []).sort((a, b) => a.startBeat - b.startBeat),
    });
  }

  return {
    id: `tab-dsp-${Date.now()}`,
    title,
    tempo,
    timeSignature: '4/4',
    tuning: [...tuning],
    capo,
    difficulty: '声学分析',
    measures,
    source: 'dsp',
    createdAt: Date.now(),
  };
}
