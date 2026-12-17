import type { NoteTechnique, TabNote } from '../types/tab';
import { STANDARD_TUNING_NAMES, getNoteMidi, midiToFreq } from './musicTheory';

export class AcousticGuitarSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private mediaDest: MediaStreamAudioDestinationNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.8;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.2;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      // Subtle body resonance delay
      const delay = this.ctx.createDelay();
      delay.delayTime.value = 0.022;
      const delayGain = this.ctx.createGain();
      delayGain.gain.value = 0.14;
      const bodyFilter = this.ctx.createBiquadFilter();
      bodyFilter.type = 'lowpass';
      bodyFilter.frequency.value = 1800;

      this.masterGain.connect(this.compressor);
      this.masterGain.connect(delay);
      delay.connect(bodyFilter);
      bodyFilter.connect(delayGain);
      delayGain.connect(this.compressor);

      this.compressor.connect(this.ctx.destination);

      this.mediaDest = this.ctx.createMediaStreamDestination();
      this.compressor.connect(this.mediaDest);

      // Keep MediaStreamAudioDestinationNode continuously clocked for MediaRecorder muxing
      const silentKeepAlive = this.ctx.createOscillator();
      const silentGain = this.ctx.createGain();
      silentGain.gain.value = 0;
      silentKeepAlive.connect(silentGain);
      silentGain.connect(this.mediaDest);
      silentKeepAlive.start();

      // Build short noise buffer for pluck transient
      const length = Math.floor(this.ctx.sampleRate * 0.03);
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.28));
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public getExportAudioStream(): MediaStream | null {
    this.ensureContext();
    return this.mediaDest?.stream ?? null;
  }

  public async resume() {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  }

  public pluckNote(
    note: TabNote,
    durationSec = 1.1,
    tuning: string[] = STANDARD_TUNING_NAMES,
    capo = 0,
    delayOffsetSec = 0,
  ) {
    const ctx = this.ensureContext();
    if (!this.masterGain) return;

    const midi = getNoteMidi(note.string, note.fret, tuning, capo);
    const freq = midiToFreq(midi);
    const now = ctx.currentTime + delayOffsetSec;
    const technique: NoteTechnique = note.technique || 'normal';

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = technique === 'harmonic' ? 'sine' : 'sawtooth';
    osc2.type = 'triangle';

    const baseFreq = technique === 'harmonic' ? freq * 2 : freq;
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.frequency.setValueAtTime(baseFreq * 1.0015, now);

    if (technique === 'bend') {
      osc1.frequency.exponentialRampToValueAtTime(baseFreq * 1.06, now + 0.14);
      osc2.frequency.exponentialRampToValueAtTime(baseFreq * 1.06, now + 0.14);
    } else if (technique === 'slide') {
      osc1.frequency.setValueAtTime(baseFreq * 0.92, now);
      osc1.frequency.exponentialRampToValueAtTime(baseFreq, now + 0.08);
      osc2.frequency.setValueAtTime(baseFreq * 0.92, now);
      osc2.frequency.exponentialRampToValueAtTime(baseFreq, now + 0.08);
    } else if (technique === 'vibrato') {
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 5.5;
      lfoGain.gain.value = baseFreq * 0.012;
      lfo.connect(lfoGain);
      lfoGain.connect(osc1.frequency);
      lfo.start(now);
      lfo.stop(now + Math.max(0.4, durationSec));
    }

    // String brightness filter (higher strings brighter, palm-mute darker)
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const startCutoff =
      technique === 'palm-mute'
        ? Math.min(1100, baseFreq * 3.5)
        : Math.min(7200, baseFreq * 10);
    const endCutoff =
      technique === 'palm-mute'
        ? Math.max(220, baseFreq * 1.2)
        : Math.max(420, baseFreq * 2.2);

    filter.frequency.setValueAtTime(startCutoff, now);
    filter.frequency.exponentialRampToValueAtTime(
      endCutoff,
      now + (technique === 'palm-mute' ? 0.18 : 0.65),
    );
    filter.Q.value = 1.4;

    // Warm acoustic body peak around 190Hz
    const bodyBump = ctx.createBiquadFilter();
    bodyBump.type = 'peaking';
    bodyBump.frequency.value = 195;
    bodyBump.gain.value = 3.2;

    const env = ctx.createGain();
    const decayTime =
      technique === 'palm-mute'
        ? Math.min(0.28, durationSec)
        : Math.max(0.65, Math.min(2.6, durationSec * 1.45));
    const peakGain =
      technique === 'hammer' || technique === 'pull' ? 0.18 : 0.24;

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peakGain, now + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0008, now + decayTime);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(bodyBump);
    bodyBump.connect(env);
    env.connect(this.masterGain);

    // Pick attack transient
    if (
      this.noiseBuffer &&
      technique !== 'hammer' &&
      technique !== 'pull' &&
      technique !== 'harmonic'
    ) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.value = 2400 - note.string * 200;
      noiseFilter.Q.value = 1.2;
      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.14, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
      noise.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(this.masterGain);
      noise.start(now);
    }

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + decayTime + 0.05);
    osc2.stop(now + decayTime + 0.05);
  }

  public pluckChord(
    notes: TabNote[],
    durationSec: number,
    tuning: string[] = STANDARD_TUNING_NAMES,
    capo = 0,
    strumDirection?: 'down' | 'up',
  ) {
    const ordered = [...notes].sort((a, b) =>
      strumDirection === 'up' ? a.string - b.string : b.string - a.string,
    );
    const stagger = notes.length > 2 ? 0.016 : 0.006;
    ordered.forEach((n, idx) => {
      this.pluckNote(n, durationSec, tuning, capo, idx * stagger);
    });
  }

  public playMetronomeClick(isAccent = false) {
    const ctx = this.ensureContext();
    if (!this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isAccent ? 1280 : 880, now);
    gain.gain.setValueAtTime(isAccent ? 0.18 : 0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.045);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }
}

export const sharedGuitarSynth = new AcousticGuitarSynth();
