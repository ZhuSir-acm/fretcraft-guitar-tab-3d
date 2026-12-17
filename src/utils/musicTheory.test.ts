import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTabTimeline,
  computeFretDistance,
  computeFingerTargetDistance,
  exportAsciiTab,
  getNoteMidi,
  getPlaybackSnapshot,
  mapMidiToBestStringFret,
  midiToFreq,
  parseAsciiTab,
  solveLeftHandFingering,
} from './musicTheory';
import { PRESET_TABS } from '../data/presetTabs';

test('getNoteMidi and midiToFreq match standard 12-TET tuning', () => {
  // Open 1st string (E4) = MIDI 64
  assert.equal(getNoteMidi(1, 0), 64);
  // Open 6th string (E2) = MIDI 40
  assert.equal(getNoteMidi(6, 0), 40);
  // 1st string fret 5 = A4 = MIDI 69 = 440Hz
  const a4Midi = getNoteMidi(1, 5);
  assert.equal(a4Midi, 69);
  assert.ok(Math.abs(midiToFreq(a4Midi) - 440) < 1e-6);
  // Capo 2 shifts pitch up by 2 semitones
  assert.equal(getNoteMidi(1, 5, undefined, 2), 71);
});

test('12-TET fret spacing formula halves string length at fret 12', () => {
  const scaleLength = 65;
  const fret12 = computeFretDistance(scaleLength, 12);
  assert.ok(Math.abs(fret12 - scaleLength / 2) < 1e-6);
  const fingerTarget = computeFingerTargetDistance(scaleLength, 3);
  const fret2 = computeFretDistance(scaleLength, 2);
  const fret3 = computeFretDistance(scaleLength, 3);
  assert.ok(fingerTarget > fret2 && fingerTarget < fret3);
});

test('solveLeftHandFingering assigns distinct fingers 1..4 without collision', () => {
  const { assigned, anchorFret } = solveLeftHandFingering([
    { string: 5, fret: 3 },
    { string: 4, fret: 2 },
    { string: 2, fret: 1 },
    { string: 1, fret: 0 },
  ]);
  assert.equal(anchorFret, 1);
  const frettedFingers = assigned.filter((n) => n.fret > 0).map((n) => n.finger);
  assert.equal(new Set(frettedFingers).size, 3);
  assert.equal(assigned.find((n) => n.string === 1)?.finger, undefined);
});

test('buildTabTimeline and getPlaybackSnapshot synchronize beats and triggers', () => {
  const canon = PRESET_TABS[0];
  const timeline = buildTabTimeline(canon);
  assert.equal(timeline.measures.length, canon.measures.length);
  assert.ok(timeline.totalSeconds > 15);

  const snap0 = getPlaybackSnapshot(timeline, 0.02, -1);
  assert.equal(snap0.measureIndex, 0);
  assert.equal(snap0.currentChordName, 'C');
  assert.ok(snap0.activeNotes.length >= 2);
  assert.equal(snap0.justTriggeredEvents.length, 1);

  // Check second measure start
  const m2Start = timeline.measures[1].startSec + 0.05;
  const snapM2 = getPlaybackSnapshot(timeline, m2Start, m2Start - 0.1);
  assert.equal(snapM2.measureIndex, 1);
  assert.equal(snapM2.currentChordName, 'G');
});

test('ASCII tab export and parse round-trips notes cleanly', () => {
  const sunlit = PRESET_TABS[2];
  const ascii = exportAsciiTab(sunlit);
  const parsed = parseAsciiTab(ascii, 'Roundtrip', sunlit.tempo);
  assert.equal(parsed.measures.length, sunlit.measures.length);
  assert.ok(parsed.measures[0].events.length >= 6);
});

test('mapMidiToBestStringFret chooses playable fret near anchor', () => {
  // E4 (MIDI 64) near fret 5 prefers string 2 fret 5 over open string 1 if anchor=5, or valid fret
  const res = mapMidiToBestStringFret(64, 5);
  assert.ok(res !== null);
  assert.equal(getNoteMidi(res.string, res.fret), 64);
});
