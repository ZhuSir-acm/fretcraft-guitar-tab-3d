import type {
  GuitarStringNumber,
  GuitarTab,
  TabEvent,
  TabMeasure,
  TabNote,
} from '../types/tab';

export const STANDARD_TUNING_NAMES = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'];
// Indexed by string number 1..6 (1 = High E4, 6 = Low E2)
export const STANDARD_STRING_MIDI: Record<GuitarStringNumber, number> = {
  1: 64, // E4
  2: 59, // B3
  3: 55, // G3
  4: 50, // D3
  5: 45, // A2
  6: 40, // E2
};

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function parseNoteNameToMidi(name: string): number {
  const match = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(name.trim());
  if (!match) return 64;
  const letter = match[1].toUpperCase();
  const accidental = match[2];
  const octave = parseInt(match[3], 10);
  const baseMap: Record<string, number> = {
    C: 0,
    D: 2,
    E: 4,
    F: 5,
    G: 7,
    A: 9,
    B: 11,
  };
  let semitone = baseMap[letter] ?? 0;
  if (accidental === '#') semitone += 1;
  if (accidental === 'b') semitone -= 1;
  return (octave + 1) * 12 + semitone;
}

export function getStringOpenMidi(
  stringNum: GuitarStringNumber,
  tuning: string[] = STANDARD_TUNING_NAMES,
): number {
  if (tuning.length === 6) {
    // tuning array is strings 6..1 (low E2 to high E4)
    const idx = 6 - stringNum;
    const parsed = parseNoteNameToMidi(tuning[idx]);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return STANDARD_STRING_MIDI[stringNum];
}

export function getNoteMidi(
  stringNum: GuitarStringNumber,
  fret: number,
  tuning: string[] = STANDARD_TUNING_NAMES,
  capo = 0,
): number {
  return getStringOpenMidi(stringNum, tuning) + capo + fret;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number): number {
  if (freq <= 0) return 0;
  return 69 + 12 * Math.log2(freq / 440);
}

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
}

export interface MeasureTiming {
  measureIndex: number;
  startBeat: number;
  endBeat: number;
  startSec: number;
  endSec: number;
  beats: number;
}

export interface TimedEvent {
  measureIndex: number;
  event: TabEvent;
  startBeatGlobal: number;
  endBeatGlobal: number;
  startSec: number;
  endSec: number;
  chordName?: string;
}

export interface TabTimeline {
  totalBeats: number;
  totalSeconds: number;
  beatDurationSec: number;
  measures: MeasureTiming[];
  events: TimedEvent[];
}

export function buildTabTimeline(tab: GuitarTab): TabTimeline {
  const tempo = Math.max(30, Math.min(240, tab.tempo || 100));
  const beatDurationSec = 60 / tempo;
  const measures: MeasureTiming[] = [];
  const events: TimedEvent[] = [];

  let cursorBeat = 0;
  for (let mIdx = 0; mIdx < tab.measures.length; mIdx++) {
    const m = tab.measures[mIdx];
    const beats = Math.max(1, m.beats || 4);
    const startBeat = cursorBeat;
    const endBeat = cursorBeat + beats;
    const startSec = startBeat * beatDurationSec;
    const endSec = endBeat * beatDurationSec;

    measures.push({
      measureIndex: mIdx,
      startBeat,
      endBeat,
      startSec,
      endSec,
      beats,
    });

    const sortedEvents = [...m.events].sort((a, b) => a.startBeat - b.startBeat);
    for (const ev of sortedEvents) {
      const evStartBeat = startBeat + Math.max(0, Math.min(beats - 0.01, ev.startBeat));
      const evDuration = Math.max(0.125, ev.durationBeats || 0.5);
      const evEndBeat = evStartBeat + evDuration;
      events.push({
        measureIndex: mIdx,
        event: ev,
        startBeatGlobal: evStartBeat,
        endBeatGlobal: evEndBeat,
        startSec: evStartBeat * beatDurationSec,
        endSec: evEndBeat * beatDurationSec,
        chordName: m.chordName,
      });
    }

    cursorBeat = endBeat;
  }

  return {
    totalBeats: cursorBeat,
    totalSeconds: cursorBeat * beatDurationSec,
    beatDurationSec,
    measures,
    events,
  };
}

export interface ActiveGuitarNote extends TabNote {
  ageSec: number; // time since pluck onset
  durationSec: number;
  intensity: number; // 0..1 decaying string vibration amplitude
}

export interface PlaybackSnapshot {
  currentSec: number;
  currentBeatGlobal: number;
  measureIndex: number;
  beatInMeasure: number;
  currentChordName: string;
  activeNotes: ActiveGuitarNote[];
  justTriggeredEvents: TimedEvent[];
  upcomingEvents: TimedEvent[];
  handAnchorFret: number;
}

/**
 * Assigns realistic left-hand finger numbers (1..4) and computes neck hand anchor fret.
 */
export function solveLeftHandFingering(
  notes: TabNote[],
  prevAnchorFret = 1,
): { assigned: TabNote[]; anchorFret: number } {
  const fretted = notes.filter((n) => n.fret > 0);
  if (fretted.length === 0) {
    return {
      assigned: notes.map((n) => ({ ...n })),
      anchorFret: Math.max(1, prevAnchorFret),
    };
  }

  const minFret = Math.min(...fretted.map((n) => n.fret));
  const maxFret = Math.max(...fretted.map((n) => n.fret));
  const anchorFret =
    maxFret - minFret <= 3
      ? minFret
      : Math.max(1, Math.round((minFret + maxFret) / 2) - 1);

  const usedFingers = new Set<number>();
  const assigned = notes.map((note) => {
    if (note.fret === 0) return { ...note, finger: undefined };
    if (note.finger && !usedFingers.has(note.finger)) {
      usedFingers.add(note.finger);
      return { ...note };
    }
    const offset = note.fret - anchorFret;
    let candidate = Math.max(1, Math.min(4, offset + 1)) as 1 | 2 | 3 | 4;
    if (usedFingers.has(candidate)) {
      for (const f of [1, 2, 3, 4] as const) {
        if (!usedFingers.has(f)) {
          candidate = f;
          break;
        }
      }
    }
    usedFingers.add(candidate);
    return { ...note, finger: candidate };
  });

  return { assigned, anchorFret };
}

export function getPlaybackSnapshot(
  timeline: TabTimeline,
  currentSec: number,
  prevSec = -1,
  lastAnchorFret = 1,
): PlaybackSnapshot {
  const clampedSec = Math.max(0, Math.min(currentSec, timeline.totalSeconds));
  const currentBeatGlobal =
    timeline.beatDurationSec > 0 ? clampedSec / timeline.beatDurationSec : 0;

  let measureIndex = 0;
  let beatInMeasure = 0;
  for (const m of timeline.measures) {
    if (clampedSec >= m.startSec && (clampedSec < m.endSec || m.measureIndex === timeline.measures.length - 1)) {
      measureIndex = m.measureIndex;
      beatInMeasure = Math.max(0, currentBeatGlobal - m.startBeat);
      break;
    }
  }

  const activeNotes: ActiveGuitarNote[] = [];
  const justTriggeredEvents: TimedEvent[] = [];
  const upcomingEvents: TimedEvent[] = [];
  let currentChordName = '';

  // Keep track of latest note per string so a new pluck replaces previous vibration on that string
  const latestByString = new Map<GuitarStringNumber, ActiveGuitarNote>();
  const anchorCandidateNotes: TabNote[] = [];

  for (const tev of timeline.events) {
    if (tev.measureIndex === measureIndex && tev.chordName) {
      currentChordName = tev.chordName;
    }

    if (prevSec >= 0 && tev.startSec > prevSec && tev.startSec <= clampedSec) {
      justTriggeredEvents.push(tev);
    } else if (prevSec < 0 && tev.startSec === 0 && clampedSec >= 0 && clampedSec < 0.05) {
      justTriggeredEvents.push(tev);
    }

    if (tev.startSec > clampedSec && tev.startSec <= clampedSec + 2.0) {
      upcomingEvents.push(tev);
    }

    const durationSec = Math.max(0.25, tev.endSec - tev.startSec);
    // String resonates slightly past formal duration for visual realism
    const sustainWindow = Math.max(durationSec, 0.9);
    if (tev.startSec <= clampedSec && clampedSec <= tev.startSec + sustainWindow) {
      const ageSec = clampedSec - tev.startSec;
      const isHeld = clampedSec <= tev.endSec;
      const intensity = Math.exp(-ageSec * 2.4);
      for (const note of tev.event.notes) {
        if (isHeld) {
          anchorCandidateNotes.push(note);
        }
        const existing = latestByString.get(note.string);
        if (!existing || ageSec < existing.ageSec) {
          latestByString.set(note.string, {
            ...note,
            ageSec,
            durationSec,
            intensity,
          });
        }
      }
    }
  }

  const { assigned, anchorFret } = solveLeftHandFingering(
    Array.from(latestByString.values()),
    lastAnchorFret,
  );
  for (const note of assigned) {
    const base = latestByString.get(note.string);
    if (base) {
      activeNotes.push({
        ...base,
        finger: note.finger,
      });
    }
  }

  // Fallback chord name from current measure if events didn't carry one
  if (!currentChordName && timeline.events.length > 0) {
    const mEv = timeline.events.find((e) => e.measureIndex === measureIndex && e.chordName);
    if (mEv?.chordName) currentChordName = mEv.chordName;
  }

  return {
    currentSec: clampedSec,
    currentBeatGlobal,
    measureIndex,
    beatInMeasure,
    currentChordName,
    activeNotes,
    justTriggeredEvents,
    upcomingEvents,
    handAnchorFret: anchorCandidateNotes.length > 0 ? anchorFret : lastAnchorFret,
  };
}

/**
 * Exact 12-TET equal temperament fret position from nut (0) to fret n along scale length L.
 * d_n = L * (1 - 2^(-n/12))
 */
export function computeFretDistance(scaleLength: number, fret: number): number {
  if (fret <= 0) return 0;
  return scaleLength * (1 - Math.pow(2, -fret / 12));
}

/**
 * Returns the finger press position slightly behind the target fret wire (toward nut).
 */
export function computeFingerTargetDistance(scaleLength: number, fret: number): number {
  if (fret <= 0) return 0;
  const dPrev = computeFretDistance(scaleLength, fret - 1);
  const dCurr = computeFretDistance(scaleLength, fret);
  // Real guitarists press ~70% toward the fret wire for clean tone without buzz
  return dPrev + (dCurr - dPrev) * 0.68;
}

/**
 * Maps a MIDI pitch to the best playable (string, fret) on standard guitar, minimizing hand jump.
 */
export function mapMidiToBestStringFret(
  midi: number,
  preferredAnchorFret = 2,
  tuning: string[] = STANDARD_TUNING_NAMES,
  capo = 0,
): { string: GuitarStringNumber; fret: number } | null {
  let best: { string: GuitarStringNumber; fret: number; cost: number } | null = null;
  for (const s of [1, 2, 3, 4, 5, 6] as GuitarStringNumber[]) {
    const openMidi = getStringOpenMidi(s, tuning) + capo;
    const fret = Math.round(midi - openMidi);
    if (fret < 0 || fret > 19) continue;
    // Slight preference for open strings and frets near preferredAnchorFret
    const distanceCost = fret === 0 ? 0.4 : Math.abs(fret - preferredAnchorFret);
    const highFretPenalty = fret > 12 ? (fret - 12) * 0.5 : 0;
    const cost = distanceCost + highFretPenalty;
    if (!best || cost < best.cost) {
      best = { string: s, fret, cost };
    }
  }
  return best ? { string: best.string, fret: best.fret } : null;
}

/**
 * Parses standard 6-line ASCII guitar tablature into a GuitarTab.
 */
export function parseAsciiTab(
  ascii: string,
  title = '导入六线谱',
  tempo = 96,
): GuitarTab {
  const rawLines = ascii
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // Group into blocks of 6 consecutive lines containing '-' or '|'
  const blocks: string[][] = [];
  let currentBlock: string[] = [];
  for (const line of rawLines) {
    if (/^[eEBGDAE]?\s*\|/.test(line) || (line.includes('-') && line.includes('|'))) {
      currentBlock.push(line);
      if (currentBlock.length === 6) {
        blocks.push(currentBlock);
        currentBlock = [];
      }
    }
  }

  const measures: TabMeasure[] = [];
  let measureCounter = 0;

  for (const block of blocks) {
    // Strip leading string name and '|' and split by '|' into measure chunks
    const splitByBar = block.map((line) => {
      const firstPipe = line.indexOf('|');
      const body = firstPipe >= 0 ? line.slice(firstPipe + 1) : line;
      return body.split('|').filter((seg) => seg.trim().length > 0);
    });

    const numMeasuresInBlock = Math.max(...splitByBar.map((s) => s.length), 0);
    for (let m = 0; m < numMeasuresInBlock; m++) {
      const cols = splitByBar.map((row) => row[m] ?? '');
      const maxLen = Math.max(...cols.map((c) => c.length), 1);
      const eventsMap = new Map<number, TabNote[]>();

      for (let sIdx = 0; sIdx < 6; sIdx++) {
        const stringNum = (sIdx + 1) as GuitarStringNumber; // row 0 = high e (string 1)
        const strLine = cols[sIdx];
        let i = 0;
        while (i < strLine.length) {
          const ch = strLine[i];
          if (/\d/.test(ch)) {
            let numStr = ch;
            if (i + 1 < strLine.length && /\d/.test(strLine[i + 1])) {
              numStr += strLine[i + 1];
            }
            const fret = Math.min(24, parseInt(numStr, 10));
            const techChar = strLine[i + numStr.length];
            const technique =
              techChar === 'h'
                ? 'hammer'
                : techChar === 'p'
                  ? 'pull'
                  : techChar === '/' || techChar === '\\'
                    ? 'slide'
                    : techChar === 'b'
                      ? 'bend'
                      : techChar === '~'
                        ? 'vibrato'
                        : 'normal';
            const existing = eventsMap.get(i) ?? [];
            existing.push({ string: stringNum, fret, technique });
            eventsMap.set(i, existing);
            i += numStr.length;
          } else {
            i += 1;
          }
        }
      }

      const sortedCols = Array.from(eventsMap.keys()).sort((a, b) => a - b);
      const beats = 4;
      const events: TabEvent[] = sortedCols.map((col, idx) => {
        const startBeat = Number(((col / Math.max(1, maxLen)) * beats).toFixed(2));
        const nextCol = sortedCols[idx + 1] ?? maxLen;
        const durationBeats = Math.max(
          0.25,
          Number((((nextCol - col) / Math.max(1, maxLen)) * beats).toFixed(2)),
        );
        return {
          id: `ev-${measureCounter}-${idx}`,
          startBeat,
          durationBeats,
          notes: eventsMap.get(col) ?? [],
        };
      });

      measures.push({
        id: `m-${measureCounter}`,
        index: measureCounter,
        beats,
        events,
      });
      measureCounter += 1;
    }
  }

  return {
    id: `tab-${Date.now()}`,
    title,
    tempo,
    timeSignature: '4/4',
    tuning: [...STANDARD_TUNING_NAMES],
    capo: 0,
    measures:
      measures.length > 0
        ? measures
        : [
            {
              id: 'm-0',
              index: 0,
              beats: 4,
              events: [],
            },
          ],
    source: 'custom',
    createdAt: Date.now(),
  };
}

/**
 * Exports a GuitarTab back into clean 6-line ASCII tablature.
 */
export function exportAsciiTab(tab: GuitarTab): string {
  const labels = ['e', 'B', 'G', 'D', 'A', 'E'];
  const slotsPerBeat = 4; // 16th-note grid
  const measureStrings = tab.measures.map((measure) => {
    const totalCols = Math.max(8, Math.round(measure.beats * slotsPerBeat));
    const grid: string[][] = Array.from({ length: 6 }, () =>
      Array.from({ length: totalCols }, () => '--'),
    );
    for (const ev of measure.events) {
      const col = Math.max(0, Math.min(totalCols - 1, Math.round(ev.startBeat * slotsPerBeat)));
      for (const note of ev.notes) {
        const row = note.string - 1;
        const txt = String(note.fret);
        grid[row][col] = txt.length === 1 ? `${txt}-` : txt.slice(0, 2);
      }
    }
    return grid.map((row) => row.join(''));
  });

  // Render in chunks of 4 measures per system
  const lines: string[] = [`# ${tab.title} (${tab.tempo} BPM · ${tab.timeSignature})`, ''];
  for (let start = 0; start < measureStrings.length; start += 4) {
    const chunk = measureStrings.slice(start, start + 4);
    for (let s = 0; s < 6; s++) {
      const joined = chunk.map((m) => m[s]).join('|');
      lines.push(`${labels[s]}|-${joined}|`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
