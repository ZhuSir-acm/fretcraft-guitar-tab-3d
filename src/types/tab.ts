export type GuitarStringNumber = 1 | 2 | 3 | 4 | 5 | 6; // 1 = High E4, 6 = Low E2

export type NoteTechnique =
  | 'normal'
  | 'hammer'
  | 'pull'
  | 'slide'
  | 'bend'
  | 'vibrato'
  | 'palm-mute'
  | 'harmonic';

export interface TabNote {
  string: GuitarStringNumber;
  fret: number; // 0..24
  finger?: 1 | 2 | 3 | 4; // 1=Index, 2=Middle, 3=Ring, 4=Pinky
  technique?: NoteTechnique;
}

export interface TabEvent {
  id: string;
  startBeat: number; // 0-based beat offset inside measure (e.g., 0, 0.5, 1.5)
  durationBeats: number;
  notes: TabNote[];
  strumDirection?: 'down' | 'up';
  label?: string;
}

export interface TabMeasure {
  id: string;
  index: number;
  beats: number; // e.g. 4 for 4/4, 3 for 3/4
  chordName?: string;
  events: TabEvent[];
}

export interface GuitarTab {
  id: string;
  title: string;
  artist?: string;
  tempo: number; // BPM
  timeSignature: string; // e.g. "4/4" | "3/4" | "6/8"
  tuning: string[]; // strings 6->1 e.g. ["E2","A2","D3","G3","B3","E4"]
  capo: number;
  difficulty?: string;
  measures: TabMeasure[];
  source?: 'preset' | 'ai' | 'dsp' | 'custom';
  createdAt: number;
}

export type CameraPreset = 'overview' | 'fretboard' | 'picking' | 'firstPerson';
export type GuitarFinish = 'spruce' | 'ebony' | 'sunburst';
