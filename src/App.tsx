import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GuitarViewport3D } from './components/GuitarViewport3D';
import { LibraryView } from './components/LibraryView';
import { TablatureTimeline } from './components/TablatureTimeline';
import { TopNav, WorkspaceTab } from './components/TopNav';
import { VideoExportModal } from './components/VideoExportModal';
import { VideoTranscribeView } from './components/VideoTranscribeView';
import { PRESET_TABS } from './data/presetTabs';
import type { GuitarSceneManager } from './three/GuitarSceneManager';
import type { GuitarTab } from './types/tab';
import { sharedGuitarSynth } from './utils/guitarSynth';
import {
  PlaybackSnapshot,
  buildTabTimeline,
  getPlaybackSnapshot,
} from './utils/musicTheory';

const STORAGE_SAVED_KEY = 'fretcraft_saved_tabs_v1';
const STORAGE_ACTIVE_ID_KEY = 'fretcraft_active_tab_id_v1';

function loadSavedTabs(): GuitarTab[] {
  try {
    const raw = localStorage.getItem(STORAGE_SAVED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [activeView, setActiveView] = useState<WorkspaceTab>('studio');
  const [savedTabs, setSavedTabs] = useState<GuitarTab[]>(() => loadSavedTabs());
  const [activeTab, setActiveTab] = useState<GuitarTab>(() => {
    const saved = loadSavedTabs();
    const savedId = localStorage.getItem(STORAGE_ACTIVE_ID_KEY);
    const found =
      saved.find((t) => t.id === savedId) ||
      PRESET_TABS.find((t) => t.id === savedId);
    return found || PRESET_TABS[0];
  });

  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);
  const [muted, setMuted] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const sceneManagerRef = useRef<GuitarSceneManager | null>(null);
  const [sceneManagerState, setSceneManagerState] = useState<GuitarSceneManager | null>(null);
  const timeline = useMemo(() => buildTabTimeline(activeTab), [activeTab]);

  const [snapshot, setSnapshot] = useState<PlaybackSnapshot>(() =>
    getPlaybackSnapshot(timeline, 0, -1, 1),
  );

  // Mutable playback refs so rAF loop never tears down on UI updates
  const currentSecRef = useRef(0);
  const prevSecRef = useRef(-0.01);
  const lastBeatIndexRef = useRef(-1);
  const lastAnchorFretRef = useRef(1);
  const lastUiSyncRef = useRef(0);
  const speedRef = useRef(playbackSpeed);
  const metronomeRef = useRef(metronomeEnabled);
  const tabRef = useRef(activeTab);
  const timelineRef = useRef(timeline);

  speedRef.current = playbackSpeed;
  metronomeRef.current = metronomeEnabled;
  tabRef.current = activeTab;
  timelineRef.current = timeline;

  // Persist savedTabs and activeTab id
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify(savedTabs));
    } catch {
      // Ignore quota issues
    }
  }, [savedTabs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ACTIVE_ID_KEY, activeTab.id);
    } catch {
      // Ignore
    }
  }, [activeTab.id]);

  // Recompute snapshot cleanly whenever active tab / timeline changes while paused
  useEffect(() => {
    const clampedSec = Math.min(currentSecRef.current, timeline.totalSeconds);
    currentSecRef.current = clampedSec;
    const snap = getPlaybackSnapshot(
      timeline,
      clampedSec,
      -1,
      lastAnchorFretRef.current,
    );
    setSnapshot(snap);
    sceneManagerRef.current?.applyPlaybackSnapshot(snap, activeTab);
  }, [timeline, activeTab]);

  // Playback scheduler loop
  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    let lastMs = performance.now();

    const step = () => {
      const nowMs = performance.now();
      const dt = Math.min(0.08, Math.max(0.001, (nowMs - lastMs) / 1000));
      lastMs = nowMs;

      const tl = timelineRef.current;
      const curTab = tabRef.current;
      const nextSec = currentSecRef.current + dt * speedRef.current;

      if (nextSec >= tl.totalSeconds) {
        currentSecRef.current = 0;
        prevSecRef.current = -0.01;
        lastBeatIndexRef.current = -1;
        setIsPlaying(false);
        const endSnap = getPlaybackSnapshot(tl, 0, -1, 1);
        setSnapshot(endSnap);
        sceneManagerRef.current?.applyPlaybackSnapshot(endSnap, curTab);
        return;
      }

      const snap = getPlaybackSnapshot(
        tl,
        nextSec,
        prevSecRef.current,
        lastAnchorFretRef.current,
      );
      prevSecRef.current = nextSec;
      currentSecRef.current = nextSec;
      lastAnchorFretRef.current = snap.handAnchorFret;

      // Trigger polyphonic Web Audio guitar synth for newly struck events
      for (const tev of snap.justTriggeredEvents) {
        const durSec = Math.max(0.3, (tev.endSec - tev.startSec) / speedRef.current);
        sharedGuitarSynth.pluckChord(
          tev.event.notes,
          durSec,
          curTab.tuning,
          curTab.capo,
          tev.event.strumDirection,
        );
      }

      // Optional metronome click on integer beats
      const currentBeatInt = Math.floor(snap.currentBeatGlobal);
      if (currentBeatInt !== lastBeatIndexRef.current) {
        lastBeatIndexRef.current = currentBeatInt;
        if (metronomeRef.current) {
          const isDownbeat = Math.floor(snap.beatInMeasure) === 0;
          sharedGuitarSynth.playMetronomeClick(isDownbeat);
        }
      }

      // Drive 3D scene immediately at full smoothness
      sceneManagerRef.current?.applyPlaybackSnapshot(snap, curTab);

      // Throttle React DOM state updates (~15Hz) or immediately on measure/note trigger
      if (
        nowMs - lastUiSyncRef.current >= 66 ||
        snap.justTriggeredEvents.length > 0
      ) {
        lastUiSyncRef.current = nowMs;
        setSnapshot(snap);
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const handleTogglePlay = useCallback(async () => {
    await sharedGuitarSynth.resume();
    setIsPlaying((prev) => {
      if (!prev) {
        prevSecRef.current = currentSecRef.current - 0.005;
        lastBeatIndexRef.current = -1;
      }
      return !prev;
    });
  }, []);

  const handleStopReset = useCallback(() => {
    setIsPlaying(false);
    currentSecRef.current = 0;
    prevSecRef.current = -0.01;
    lastBeatIndexRef.current = -1;
    lastAnchorFretRef.current = 1;
    const snap = getPlaybackSnapshot(timelineRef.current, 0, -1, 1);
    setSnapshot(snap);
    sceneManagerRef.current?.applyPlaybackSnapshot(snap, tabRef.current);
  }, []);

  const handleSeekSec = useCallback(
    async (sec: number) => {
      await sharedGuitarSynth.resume();
      const clamped = Math.max(0, Math.min(timeline.totalSeconds, sec));
      currentSecRef.current = clamped;
      prevSecRef.current = clamped - 0.005;
      lastBeatIndexRef.current = Math.floor(clamped / Math.max(0.01, timeline.beatDurationSec));
      const snap = getPlaybackSnapshot(timeline, clamped, -1, lastAnchorFretRef.current);
      setSnapshot(snap);
      sceneManagerRef.current?.applyPlaybackSnapshot(snap, activeTab);
    },
    [timeline, activeTab],
  );

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      sharedGuitarSynth.setVolume(next ? 0 : 0.8);
      return next;
    });
  }, []);

  // Spacebar play/pause shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        activeView !== 'studio' ||
        exportOpen ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        void handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView, exportOpen, handleTogglePlay]);

  const upsertSavedTab = useCallback((tab: GuitarTab) => {
    setSavedTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tab.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = tab;
        return copy;
      }
      return [tab, ...prev];
    });
  }, []);

  const handleUpdateActiveTab = useCallback(
    (next: GuitarTab) => {
      // If user edits a preset, promote it into savedTabs with its id or updated copy
      const editedTab: GuitarTab =
        next.source === 'preset'
          ? {
              ...next,
              id: `custom-from-${next.id}`,
              title: next.title.includes('(已编辑)') ? next.title : `${next.title} (已编辑)`,
              source: 'custom',
            }
          : next;
      setActiveTab(editedTab);
      upsertSavedTab(editedTab);
    },
    [upsertSavedTab],
  );

  const handleImportAndPlayTab = useCallback(
    (tab: GuitarTab) => {
      setIsPlaying(false);
      currentSecRef.current = 0;
      prevSecRef.current = -0.01;
      setActiveTab(tab);
      if (tab.source !== 'preset') {
        upsertSavedTab(tab);
      }
      setActiveView('studio');
    },
    [upsertSavedTab],
  );

  const handleDeleteSavedTab = useCallback(
    (id: string) => {
      setSavedTabs((prev) => prev.filter((t) => t.id !== id));
      if (activeTab.id === id) {
        setActiveTab(PRESET_TABS[0]);
      }
    },
    [activeTab.id],
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#11100E] text-[#F4F1EA]">
      <TopNav
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenExport={() => {
          setIsPlaying(false);
          setActiveView('studio');
          setExportOpen(true);
        }}
      />

      {activeView === 'studio' && (
        <main className="flex-1 flex flex-col min-h-0">
          <GuitarViewport3D
            tab={activeTab}
            isPlaying={isPlaying}
            playbackSpeed={playbackSpeed}
            metronomeEnabled={metronomeEnabled}
            muted={muted}
            snapshot={snapshot}
            onTogglePlay={() => void handleTogglePlay()}
            onStopReset={handleStopReset}
            onChangeSpeed={setPlaybackSpeed}
            onToggleMetronome={() => setMetronomeEnabled((v) => !v)}
            onToggleMute={handleToggleMute}
            onSceneReady={(mgr) => {
              sceneManagerRef.current = mgr;
              setSceneManagerState(mgr);
              if (mgr) {
                mgr.applyPlaybackSnapshot(snapshot, activeTab);
              }
            }}
          />

          <TablatureTimeline
            tab={activeTab}
            timeline={timeline}
            snapshot={snapshot}
            isPlaying={isPlaying}
            onSeekSec={(sec) => void handleSeekSec(sec)}
            onUpdateTab={handleUpdateActiveTab}
          />
        </main>
      )}

      {activeView === 'transcribe' && (
        <VideoTranscribeView onImportTab={handleImportAndPlayTab} />
      )}

      {activeView === 'library' && (
        <LibraryView
          presets={PRESET_TABS}
          savedTabs={savedTabs}
          activeTabId={activeTab.id}
          onSelectTab={handleImportAndPlayTab}
          onDeleteSavedTab={handleDeleteSavedTab}
          onSaveCustomTab={upsertSavedTab}
        />
      )}

      <VideoExportModal
        open={exportOpen}
        tab={activeTab}
        timeline={timeline}
        sceneManager={sceneManagerState}
        onClose={() => setExportOpen(false)}
        onSwitchToStudio={() => setActiveView('studio')}
      />
    </div>
  );
}
