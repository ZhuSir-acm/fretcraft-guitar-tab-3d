import {
  ChevronDown,
  ChevronUp,
  Eye,
  Pause,
  Play,
  RotateCcw,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { GuitarSceneManager } from '../three/GuitarSceneManager';
import type { CameraPreset, GuitarFinish, GuitarTab } from '../types/tab';
import type { PlaybackSnapshot } from '../utils/musicTheory';

interface GuitarViewport3DProps {
  tab: GuitarTab;
  isPlaying: boolean;
  playbackSpeed: number;
  metronomeEnabled: boolean;
  muted: boolean;
  snapshot: PlaybackSnapshot;
  onTogglePlay: () => void;
  onStopReset: () => void;
  onChangeSpeed: (speed: number) => void;
  onToggleMetronome: () => void;
  onToggleMute: () => void;
  onSceneReady?: (manager: GuitarSceneManager | null) => void;
}

const CAMERA_OPTIONS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'overview', label: '全景视角' },
  { id: 'fretboard', label: '指板特写' },
  { id: 'picking', label: '音孔拨弦' },
  { id: 'firstPerson', label: '练琴俯视' },
];

const FINISH_OPTIONS: Array<{ id: GuitarFinish; label: string; swatch: string }> = [
  { id: 'spruce', label: '云杉原木', swatch: '#d89b52' },
  { id: 'ebony', label: '午夜黑檀', swatch: '#1d1e22' },
  { id: 'sunburst', label: '复古日落', swatch: '#c95c1e' },
];

export function GuitarViewport3D({
  tab,
  isPlaying,
  playbackSpeed,
  metronomeEnabled,
  muted,
  snapshot,
  onTogglePlay,
  onStopReset,
  onChangeSpeed,
  onToggleMetronome,
  onToggleMute,
  onSceneReady,
}: GuitarViewport3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const managerRef = useRef<GuitarSceneManager | null>(null);
  const onSceneReadyRef = useRef(onSceneReady);
  onSceneReadyRef.current = onSceneReady;

  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('overview');
  const [finish, setFinish] = useState<GuitarFinish>('spruce');
  const [showHighway, setShowHighway] = useState(true);
  const [showPerformer, setShowPerformer] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  // Mount WebGLRenderer and Three.js scene once
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const manager = new GuitarSceneManager(el, () => {
      setContextLost(true);
    });
    managerRef.current = manager;
    onSceneReadyRef.current?.(manager);

    return () => {
      onSceneReadyRef.current?.(null);
      manager.dispose();
      managerRef.current = null;
    };
  }, []);

  // Keyboard shortcut 'H' to toggle cinema mode
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((v) => !v);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  // Sync play state
  useEffect(() => {
    managerRef.current?.setPlaying(isPlaying);
  }, [isPlaying]);

  // Sync active notes, capo, and finger rigs
  useEffect(() => {
    managerRef.current?.applyPlaybackSnapshot(snapshot, tab);
  }, [snapshot, tab]);

  const handleSelectCamera = (preset: CameraPreset) => {
    setCameraPreset(preset);
    managerRef.current?.setCameraPreset(preset);
  };

  const handleSelectFinish = (f: GuitarFinish) => {
    setFinish(f);
    managerRef.current?.setFinish(f);
  };

  const handleToggleHighway = () => {
    const next = !showHighway;
    setShowHighway(next);
    managerRef.current?.setShowHighway(next);
  };

  const handleTogglePerformer = () => {
    const next = !showPerformer;
    setShowPerformer(next);
    managerRef.current?.setShowPerformer(next);
  };

  const activeNoteSummary =
    snapshot.activeNotes.length > 0
      ? snapshot.activeNotes
          .map((n) => `${n.string}弦${n.fret}品`)
          .join(' · ')
      : '准备就绪';

  return (
    <section
      aria-label="3D 吉他演奏视口"
      data-testid="guitar-3d-stage"
      data-playing={isPlaying ? 'true' : 'false'}
      data-measure={snapshot.measureIndex + 1}
      className="relative w-full h-[400px] md:h-[460px] lg:h-[500px] bg-[#141210] overflow-hidden select-none border-b border-white/10"
    >
      {/* Dedicated isolated WebGL canvas container */}
      <div
        ref={mountRef}
        data-testid="webgl-canvas-mount"
        className="w-full h-full"
      />

      {/* WebGL fallback if context lost */}
      {contextLost && (
        <div className="absolute inset-0 bg-[#141210] flex flex-col items-center justify-center p-6 text-center z-20">
          <p className="text-base font-semibold text-[#F4F1EA] mb-2">
            3D 图形渲染上下文已暂停
          </p>
          <p className="text-sm text-[#A8A095] mb-4">
            请刷新页面恢复实时 3D 吉他舞台。
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 text-xs font-semibold bg-amber-500 text-[#11100E] rounded-md"
          >
            重新加载舞台
          </button>
        </div>
      )}

      {/* Minimal Top-Left Title & Live Finger Readout (No pills, no pulsing dots, no backdrop-blur) */}
      <div className="absolute top-3 sm:top-4 left-3 sm:left-4 md:left-6 pointer-events-none z-10 max-w-[80vw]">
        <h1 className="font-display text-sm sm:text-base md:text-lg font-semibold text-[#F4F1EA] tracking-tight truncate">
          {tab.title}
        </h1>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-[#B5ADA1] font-mono-tabular">
          <span>{tab.tempo} BPM</span>
          <span aria-hidden="true">·</span>
          <span>{tab.timeSignature}</span>
          {tab.capo > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>变调夹 {tab.capo} 品</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>
            第 {snapshot.measureIndex + 1}/{tab.measures.length} 小节
          </span>
          {snapshot.currentChordName && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-400 font-semibold">
                和弦 {snapshot.currentChordName}
              </span>
            </>
          )}
        </div>
        <div
          data-testid="active-notes-readout"
          className="mt-1 text-[11px] sm:text-xs text-[#D8CFC2] font-mono-tabular"
        >
          当前指法：{activeNoteSummary}
        </div>
      </div>

      {/* Collapsible Unified Bottom Control Dock (Solid/RGBA fill, zero backdrop-blur over WebGL) */}
      <div
        className={`absolute left-1/2 -translate-x-1/2 bottom-2 sm:bottom-3 z-10 w-[min(1020px,96vw)] transition-transform duration-200 ease-out ${
          dockCollapsed ? 'translate-y-[calc(100%-30px)]' : 'translate-y-0'
        }`}
      >
        <div className="flex justify-center mb-1">
          <button
            type="button"
            onClick={() => setDockCollapsed((v) => !v)}
            aria-label={dockCollapsed ? '展开控制栏' : '收起控制栏'}
            className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-0.5 sm:py-1 text-[10px] sm:text-[11px] font-medium text-[#D8CFC2] bg-[#1D1A17]/95 hover:bg-[#2A2520] border border-white/10 rounded-t-md transition-colors whitespace-nowrap shrink-0"
          >
            {dockCollapsed ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                展开 3D 控制台 (H)
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                收起控制栏 (H)
              </>
            )}
          </button>
        </div>

        <div className="bg-[#1B1815]/95 border border-white/10 rounded-lg px-2 sm:px-3 py-1.5 sm:py-2 flex flex-wrap items-center justify-center md:justify-between gap-1.5 sm:gap-2 shadow-lg">
          {/* Transport Controls */}
          <div className="flex flex-wrap items-center justify-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={onTogglePlay}
              data-testid="play-pause-btn"
              className="inline-flex items-center gap-1 px-2.5 sm:px-3.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-semibold rounded-md bg-amber-500 hover:bg-amber-400 text-[#11100E] transition-colors whitespace-nowrap shrink-0"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                  暂停
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  播放
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onStopReset}
              aria-label="回到开头"
              className="p-1 sm:p-1.5 rounded-md text-[#C9C1B6] hover:text-white hover:bg-white/10 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
            </button>

            {/* Speed Selector */}
            <div className="flex items-center bg-[#12100E] rounded-md p-0.5 border border-white/10">
              {[0.5, 0.75, 1, 1.25].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => onChangeSpeed(sp)}
                  className={`px-1.5 sm:px-2 py-0.5 sm:py-1 text-[10px] sm:text-[11px] font-mono-tabular rounded transition-colors whitespace-nowrap shrink-0 ${
                    playbackSpeed === sp
                      ? 'bg-[#312C26] text-amber-400 font-semibold'
                      : 'text-[#9F9689] hover:text-[#F4F1EA]'
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onToggleMetronome}
              className={`px-2 sm:px-2.5 py-1 sm:py-1.5 text-[10px] sm:text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                metronomeEnabled
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : 'bg-[#12100E] border-white/10 text-[#9F9689] hover:text-[#F4F1EA]'
              }`}
            >
              节拍器 {metronomeEnabled ? '开' : '关'}
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? '取消静音' : '静音'}
              className="p-1 sm:p-1.5 rounded-md text-[#C9C1B6] hover:text-white hover:bg-white/10 transition-colors"
            >
              {muted ? (
                <VolumeX className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-rose-400" aria-hidden="true" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Camera Presets */}
          <div className="flex flex-wrap items-center justify-center gap-1 bg-[#12100E] rounded-md p-0.5 border border-white/10">
            {CAMERA_OPTIONS.map((cam) => (
              <button
                key={cam.id}
                type="button"
                onClick={() => handleSelectCamera(cam.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  cameraPreset === cam.id
                    ? 'bg-[#312C26] text-[#F4F1EA]'
                    : 'text-[#9F9689] hover:text-[#F4F1EA]'
                }`}
              >
                {cam.label}
              </button>
            ))}
          </div>

          {/* Guitar Finish Swatches & Note Highway Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1.5" role="group" aria-label="吉他漆面">
              {FINISH_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectFinish(opt.id)}
                  aria-label={`漆面：${opt.label}`}
                  title={opt.label}
                  className={`w-5 h-5 rounded-full border transition-transform ${
                    finish === opt.id
                      ? 'border-amber-400 scale-110'
                      : 'border-white/25 hover:scale-105'
                  }`}
                  style={{ backgroundColor: opt.swatch }}
                />
              ))}
            </div>

            <button
              type="button"
              onClick={handleTogglePerformer}
              data-testid="toggle-performer-btn"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                showPerformer
                  ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                  : 'bg-[#12100E] border-white/10 text-[#9F9689] hover:text-[#F4F1EA]'
              }`}
            >
              <User className="w-3.5 h-3.5" aria-hidden="true" />
              演奏人物
            </button>

            <button
              type="button"
              onClick={handleToggleHighway}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                showHighway
                  ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                  : 'bg-[#12100E] border-white/10 text-[#9F9689] hover:text-[#F4F1EA]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              指法引导
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
