import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  GuitarStringNumber,
  GuitarTab,
  NoteTechnique,
  TabMeasure,
} from '../types/tab';
import type { PlaybackSnapshot, TabTimeline } from '../utils/musicTheory';

interface TablatureTimelineProps {
  tab: GuitarTab;
  timeline: TabTimeline;
  snapshot: PlaybackSnapshot;
  isPlaying: boolean;
  onSeekSec: (sec: number) => void;
  onUpdateTab: (next: GuitarTab) => void;
}

const STRING_LABELS: Array<{ num: GuitarStringNumber; label: string }> = [
  { num: 1, label: 'e (1)' },
  { num: 2, label: 'B (2)' },
  { num: 3, label: 'G (3)' },
  { num: 4, label: 'D (4)' },
  { num: 5, label: 'A (5)' },
  { num: 6, label: 'E (6)' },
];

const TECHNIQUE_SYMBOLS: Record<NoteTechnique, string> = {
  normal: '',
  hammer: 'h',
  pull: 'p',
  slide: '/',
  bend: 'b',
  vibrato: '~',
  'palm-mute': 'PM',
  harmonic: '<>',
};

interface EditingCell {
  measureIndex: number;
  stringNum: GuitarStringNumber;
  beatSlot: number;
  fretValue: string;
  technique: NoteTechnique;
}

export function TablatureTimeline({
  tab,
  timeline,
  snapshot,
  isPlaying,
  onSeekSec,
  onUpdateTab,
}: TablatureTimelineProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const measureRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [editing, setEditing] = useState<EditingCell | null>(null);

  // Auto-scroll active measure into view during playback
  useEffect(() => {
    if (!isPlaying) return;
    const activeEl = measureRefs.current[snapshot.measureIndex];
    const container = scrollContainerRef.current;
    if (activeEl && container) {
      const elLeft = activeEl.offsetLeft;
      const elRight = elLeft + activeEl.offsetWidth;
      const viewLeft = container.scrollLeft;
      const viewRight = viewLeft + container.clientWidth;
      if (elLeft < viewLeft + 40 || elRight > viewRight - 40) {
        container.scrollTo({
          left: Math.max(0, elLeft - 80),
          behavior: 'smooth',
        });
      }
    }
  }, [snapshot.measureIndex, isPlaying]);

  const handleTempoChange = (nextTempo: number) => {
    const clamped = Math.max(40, Math.min(200, nextTempo));
    onUpdateTab({ ...tab, tempo: clamped });
  };

  const handleCapoChange = (nextCapo: number) => {
    const clamped = Math.max(0, Math.min(12, nextCapo));
    onUpdateTab({ ...tab, capo: clamped });
  };

  const handleAddMeasure = () => {
    const lastBeats = tab.measures[tab.measures.length - 1]?.beats || 4;
    const nextIdx = tab.measures.length;
    const newMeasure: TabMeasure = {
      id: `m-${Date.now()}-${nextIdx}`,
      index: nextIdx,
      beats: lastBeats,
      chordName: '',
      events: [],
    };
    onUpdateTab({
      ...tab,
      measures: [...tab.measures, newMeasure],
    });
  };

  const handleDeleteMeasure = (mIdx: number) => {
    if (tab.measures.length <= 1) return;
    const filtered = tab.measures
      .filter((_, idx) => idx !== mIdx)
      .map((m, idx) => ({ ...m, index: idx }));
    onUpdateTab({ ...tab, measures: filtered });
  };

  const handleUpdateChordName = (mIdx: number, chordName: string) => {
    const nextMeasures = tab.measures.map((m, idx) =>
      idx === mIdx ? { ...m, chordName } : m,
    );
    onUpdateTab({ ...tab, measures: nextMeasures });
  };

  const openCellEditor = (
    measureIndex: number,
    stringNum: GuitarStringNumber,
    beatSlot: number,
  ) => {
    const measure = tab.measures[measureIndex];
    const existingEv = measure.events.find(
      (ev) => Math.abs(ev.startBeat - beatSlot) < 0.08,
    );
    const existingNote = existingEv?.notes.find((n) => n.string === stringNum);
    setEditing({
      measureIndex,
      stringNum,
      beatSlot,
      fretValue: existingNote ? String(existingNote.fret) : '',
      technique: existingNote?.technique || 'normal',
    });
  };

  const commitCellEdit = () => {
    if (!editing) return;
    const { measureIndex, stringNum, beatSlot, fretValue, technique } = editing;
    const trimmed = fretValue.trim();

    const nextMeasures = tab.measures.map((m, idx) => {
      if (idx !== measureIndex) return m;

      const events = [...m.events];
      const evIdx = events.findIndex(
        (ev) => Math.abs(ev.startBeat - beatSlot) < 0.08,
      );

      if (trimmed === '') {
        // Remove note at (stringNum, beatSlot)
        if (evIdx >= 0) {
          const updatedNotes = events[evIdx].notes.filter(
            (n) => n.string !== stringNum,
          );
          if (updatedNotes.length === 0) {
            events.splice(evIdx, 1);
          } else {
            events[evIdx] = { ...events[evIdx], notes: updatedNotes };
          }
        }
      } else {
        const parsedFret = Math.max(0, Math.min(24, parseInt(trimmed, 10) || 0));
        if (evIdx >= 0) {
          const otherNotes = events[evIdx].notes.filter(
            (n) => n.string !== stringNum,
          );
          events[evIdx] = {
            ...events[evIdx],
            notes: [
              ...otherNotes,
              { string: stringNum, fret: parsedFret, technique },
            ],
          };
        } else {
          events.push({
            id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            startBeat: beatSlot,
            durationBeats: 0.5,
            notes: [{ string: stringNum, fret: parsedFret, technique }],
          });
          events.sort((a, b) => a.startBeat - b.startBeat);
        }
      }

      return { ...m, events };
    });

    onUpdateTab({ ...tab, measures: nextMeasures });
    setEditing(null);
  };

  return (
    <section
      aria-label="六线谱同步编辑器"
      className="w-full bg-[#161412] flex-1 flex flex-col min-h-[280px]"
    >
      {/* Tablature Workstation Toolbar */}
      <div className="px-4 md:px-6 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-4 bg-[#191613]">
        <div className="flex flex-wrap items-center gap-4">
          <h2 className="text-sm font-semibold text-[#F4F1EA]">
            六线谱同步轨道
          </h2>

          <div className="flex items-center gap-2 text-xs text-[#B5ADA1]">
            <label htmlFor="bpm-input" className="whitespace-nowrap">
              速度 BPM
            </label>
            <input
              id="bpm-input"
              type="number"
              min={40}
              max={200}
              value={tab.tempo}
              onChange={(e) => handleTempoChange(Number(e.target.value))}
              className="w-16 px-2 py-1 rounded bg-[#11100E] border border-white/15 text-[#F4F1EA] font-mono-tabular text-xs focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="flex items-center gap-2 text-xs text-[#B5ADA1]">
            <label htmlFor="capo-select" className="whitespace-nowrap">
              变调夹
            </label>
            <select
              id="capo-select"
              value={tab.capo}
              onChange={(e) => handleCapoChange(Number(e.target.value))}
              className="px-2 py-1 rounded bg-[#11100E] border border-white/15 text-[#F4F1EA] font-mono-tabular text-xs focus:outline-none focus:border-amber-500"
            >
              {Array.from({ length: 13 }, (_, i) => (
                <option key={i} value={i}>
                  {i === 0 ? '无变调夹' : `${i} 品`}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-[#9A9185] hidden sm:inline">
            点击六线谱任意格可编辑品位，点击拍号区域可跳转播放
          </span>
          <button
            type="button"
            onClick={handleAddMeasure}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#26221D] hover:bg-[#322C25] text-[#F4F1EA] border border-white/10 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            添加小节
          </button>
        </div>
      </div>

      {/* Inline Cell Editor Modal/Bar */}
      {editing && (
        <div className="px-4 md:px-6 py-2 bg-[#231E18] border-b border-amber-500/30 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-semibold text-amber-400 font-mono-tabular">
            编辑第 {editing.measureIndex + 1} 小节 · 第 {editing.stringNum} 弦 · 第{' '}
            {editing.beatSlot + 1} 拍
          </span>
          <label className="flex items-center gap-1.5 text-[#D8CFC2]">
            品位 (0-24, 留空删除):
            <input
              type="text"
              inputMode="numeric"
              autoFocus
              value={editing.fretValue}
              onChange={(e) =>
                setEditing({ ...editing, fretValue: e.target.value })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitCellEdit();
                if (e.key === 'Escape') setEditing(null);
              }}
              className="w-16 px-2 py-1 rounded bg-[#11100E] border border-amber-500/50 text-white font-mono-tabular focus:outline-none"
            />
          </label>
          <label className="flex items-center gap-1.5 text-[#D8CFC2]">
            演奏技巧:
            <select
              value={editing.technique}
              onChange={(e) =>
                setEditing({
                  ...editing,
                  technique: e.target.value as NoteTechnique,
                })
              }
              className="px-2 py-1 rounded bg-[#11100E] border border-white/15 text-white focus:outline-none"
            >
              <option value="normal">普通拨弦</option>
              <option value="hammer">击弦 (h)</option>
              <option value="pull">勾弦 (p)</option>
              <option value="slide">滑弦 (/)</option>
              <option value="bend">推弦 (b)</option>
              <option value="vibrato">揉弦 (~)</option>
              <option value="palm-mute">闷音 (PM)</option>
              <option value="harmonic">泛音 (&lt;&gt;)</option>
            </select>
          </label>
          <button
            type="button"
            onClick={commitCellEdit}
            className="px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 text-[#11100E] font-semibold"
          >
            确定
          </button>
          <button
            type="button"
            onClick={() => setEditing(null)}
            className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-[#D8CFC2]"
          >
            取消
          </button>
        </div>
      )}

      {/* Synchronized Horizontal 6-Line Tablature Staff */}
      <div
        ref={scrollContainerRef}
        className="studio-scroll flex-1 overflow-x-auto overflow-y-auto px-4 md:px-6 py-4"
      >
        <div className="inline-flex items-stretch min-w-full gap-0">
          {/* Fixed Left String Tuning Labels */}
          <div className="sticky left-0 z-10 bg-[#161412] pr-3 border-r border-white/15 flex flex-col justify-between pt-9 pb-2 shrink-0">
            {STRING_LABELS.map((s) => (
              <div
                key={s.num}
                className="h-7 flex items-center text-[11px] font-mono-tabular text-[#8E8579]"
              >
                {s.label}
              </div>
            ))}
          </div>

          {/* Measures */}
          {tab.measures.map((measure, mIdx) => {
            const mTiming = timeline.measures[mIdx];
            const isCurrentMeasure = snapshot.measureIndex === mIdx;
            // Union of standard 8th-note slots and any off-grid (e.g., 16th-note) event startBeat
            const baseSlots = Array.from(
              { length: Math.max(4, Math.round(measure.beats * 2)) },
              (_, idx) => idx * 0.5,
            );
            const slotsSet = [...baseSlots];
            for (const ev of measure.events) {
              const clampedBeat = Number(Math.max(0, Math.min(measure.beats - 0.05, ev.startBeat)).toFixed(2));
              if (!slotsSet.some((s) => Math.abs(s - clampedBeat) < 0.08)) {
                slotsSet.push(clampedBeat);
              }
            }
            const slots = slotsSet.sort((a, b) => a - b);
            const slotsCount = slots.length;

            const beatProgress =
              isCurrentMeasure && measure.beats > 0
                ? Math.min(1, Math.max(0, snapshot.beatInMeasure / measure.beats))
                : 0;

            return (
              <div
                key={measure.id}
                ref={(el) => {
                  measureRefs.current[mIdx] = el;
                }}
                data-testid={`tab-measure-${mIdx}`}
                className={`relative shrink-0 border-r border-white/15 px-2.5 pt-1 pb-2 transition-colors ${
                  isCurrentMeasure ? 'bg-amber-500/[0.05]' : 'bg-transparent'
                }`}
                style={{ width: `${Math.max(240, slotsCount * 36)}px` }}
              >
                {/* Measure Header: Measure # + Editable Chord + Delete */}
                <div className="h-8 flex items-center justify-between gap-2 mb-0.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => mTiming && onSeekSec(mTiming.startSec)}
                      className="text-[11px] font-mono-tabular text-[#8E8579] hover:text-amber-400 transition-colors"
                      title={`跳转到第 ${mIdx + 1} 小节`}
                    >
                      #{mIdx + 1}
                    </button>
                    <input
                      type="text"
                      value={measure.chordName || ''}
                      placeholder="和弦"
                      aria-label={`第 ${mIdx + 1} 小节和弦名称`}
                      onChange={(e) =>
                        handleUpdateChordName(mIdx, e.target.value)
                      }
                      className="w-16 bg-transparent text-xs font-semibold text-amber-400 placeholder-[#5A5349] focus:outline-none focus:bg-[#11100E] px-1 rounded"
                    />
                  </div>

                  {tab.measures.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteMeasure(mIdx)}
                      aria-label={`删除第 ${mIdx + 1} 小节`}
                      className="p-1 text-[#6E665C] hover:text-rose-400 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {/* Moving Playhead Line inside Active Measure */}
                {isCurrentMeasure && (
                  <div
                    aria-hidden="true"
                    className="absolute top-8 bottom-2 w-0.5 bg-amber-400 pointer-events-none z-10"
                    style={{ left: `calc(10px + (100% - 20px) * ${beatProgress})` }}
                  />
                )}

                {/* 6 Strings Grid */}
                <div className="relative flex flex-col">
                  {STRING_LABELS.map((s) => (
                    <div
                      key={s.num}
                      className="relative h-7 flex items-center"
                    >
                      {/* Horizontal Guitar String Hairline */}
                      <div
                        aria-hidden="true"
                        className="absolute left-0 right-0 bg-white/15 pointer-events-none"
                        style={{
                          height: `${1 + (s.num - 1) * 0.25}px`,
                        }}
                      />

                      {/* Beat Slots */}
                      <div className="relative z-[1] grid w-full h-full" style={{ gridTemplateColumns: `repeat(${slotsCount}, minmax(0, 1fr))` }}>
                        {slots.map((slotBeat) => {
                          const ev = measure.events.find(
                            (e) => Math.abs(e.startBeat - slotBeat) < 0.08,
                          );
                          const note = ev?.notes.find((n) => n.string === s.num);
                          const isActiveNote =
                            isCurrentMeasure &&
                            snapshot.activeNotes.some(
                              (an) =>
                                an.string === s.num &&
                                note &&
                                an.fret === note.fret &&
                                Math.abs(snapshot.beatInMeasure - slotBeat) < 0.6,
                            );

                          const sym =
                            note?.technique && note.technique !== 'normal'
                              ? TECHNIQUE_SYMBOLS[note.technique]
                              : '';

                          return (
                            <button
                              key={slotBeat}
                              type="button"
                              onClick={() =>
                                openCellEditor(mIdx, s.num, slotBeat)
                              }
                              aria-label={`第${mIdx + 1}小节 ${s.label} 第${slotBeat + 1}拍 ${
                                note ? `${note.fret}品` : '空'
                              }`}
                              className="h-full flex items-center justify-center group focus-visible:outline-1 focus-visible:outline-amber-400"
                            >
                              {note ? (
                                <span
                                  className={`px-1 py-0.5 text-xs font-mono-tabular font-semibold rounded transition-colors ${
                                    isActiveNote
                                      ? 'bg-amber-500 text-[#11100E]'
                                      : 'bg-[#161412] text-[#F4F1EA] group-hover:bg-[#2B2620]'
                                  }`}
                                >
                                  {note.fret}
                                  {sym && (
                                    <span className="text-[10px] text-amber-400 ml-0.5">
                                      {sym}
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="w-3 h-3 rounded-sm opacity-0 group-hover:opacity-100 bg-white/15 transition-opacity" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
