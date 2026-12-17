import { Download, Film, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GuitarSceneManager } from '../three/GuitarSceneManager';
import type { GuitarTab } from '../types/tab';
import { sharedGuitarSynth } from '../utils/guitarSynth';
import {
  TabTimeline,
  getPlaybackSnapshot,
} from '../utils/musicTheory';

interface VideoExportModalProps {
  open: boolean;
  tab: GuitarTab;
  timeline: TabTimeline;
  sceneManager: GuitarSceneManager | null;
  onClose: () => void;
  onSwitchToStudio: () => void;
}

export function VideoExportModal({
  open,
  tab,
  timeline,
  sceneManager,
  onClose,
  onSwitchToStudio,
}: VideoExportModalProps) {
  const [includeTabHud, setIncludeTabHud] = useState(true);
  const [recording, setRecording] = useState(false);
  const [progress, setProgress] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const rafRef = useRef<number>(0);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  if (!open) return null;

  const stopRecordingInternal = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    sceneManager?.setPlaying(false);
    setRecording(false);
  };

  const handleStartExport = async () => {
    if (!sceneManager) {
      onSwitchToStudio();
      setErrorMsg('请先切换到“3D 演奏舞台”以初始化 3D 吉他画面，然后再开始录制导出。');
      return;
    }

    if (typeof MediaRecorder === 'undefined') {
      setErrorMsg('当前浏览器不支持 MediaRecorder 视频录制，请使用最新版 Chrome 或 Edge。');
      return;
    }

    setErrorMsg(null);
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      setVideoUrl('');
    }
    chunksRef.current = [];

    await sharedGuitarSynth.resume();
    const webglCanvas = sceneManager.getCanvas();
    const audioStream = sharedGuitarSynth.getExportAudioStream();

    // Composite 1280x720 canvas combining 3D WebGL stage + optional live chord/tab overlay
    const compCanvas = document.createElement('canvas');
    compCanvas.width = 1280;
    compCanvas.height = 720;
    const ctx = compCanvas.getContext('2d')!;

    // Paint initial frame immediately so captureStream emits frame 0 before recorder starts
    const initialSnap = getPlaybackSnapshot(timeline, 0, -1, 1);
    sceneManager.applyPlaybackSnapshot(initialSnap, tab);
    sceneManager.stepAndRenderForExport(0.016);
    ctx.fillStyle = '#141210';
    ctx.fillRect(0, 0, 1280, 720);
    ctx.drawImage(webglCanvas, 0, 0, 1280, 720);

    const videoStream = compCanvas.captureStream(30);
    const combinedTracks = [
      ...videoStream.getVideoTracks(),
      ...(audioStream ? audioStream.getAudioTracks() : []),
    ];
    const combinedStream = new MediaStream(combinedTracks);

    const mimeCandidates = [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm',
    ];
    const supportedMime =
      mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    const recorder = supportedMime
      ? new MediaRecorder(combinedStream, { mimeType: supportedMime, videoBitsPerSecond: 3_500_000 })
      : new MediaRecorder(combinedStream);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      const totalBytes = chunksRef.current.reduce((acc, c) => acc + c.size, 0);
      if (totalBytes === 0) {
        setErrorMsg('视频录制未生成有效数据，请延长录制时间后重试。');
        setRecording(false);
        return;
      }
      const blob = new Blob(chunksRef.current, { type: supportedMime || 'video/webm' });
      const url = URL.createObjectURL(blob);
      setVideoUrl(url);
      setRecording(false);
    };

    recorderRef.current = recorder;
    recorder.start(200);
    setRecording(true);
    setProgress(0);
    setElapsedSec(0);

    const totalSec = Math.max(2, timeline.totalSeconds);
    const startMs = performance.now();
    let prevMs = startMs;
    let prevSimSec = -0.01;
    let lastAnchorFret = 1;

    const renderFrame = () => {
      const nowMs = performance.now();
      const dt = Math.min(0.08, Math.max(0.008, (nowMs - prevMs) / 1000));
      prevMs = nowMs;
      const simSec = (nowMs - startMs) / 1000;

      if (simSec >= totalSec) {
        setProgress(100);
        setElapsedSec(totalSec);
        stopRecordingInternal();
        return;
      }

      const snap = getPlaybackSnapshot(timeline, simSec, prevSimSec, lastAnchorFret);
      prevSimSec = simSec;
      lastAnchorFret = snap.handAnchorFret;

      for (const tev of snap.justTriggeredEvents) {
        const dur = Math.max(0.35, tev.endSec - tev.startSec);
        sharedGuitarSynth.pluckChord(
          tev.event.notes,
          dur,
          tab.tuning,
          tab.capo,
          tev.event.strumDirection,
        );
      }

      sceneManager.applyPlaybackSnapshot(snap, tab);
      sceneManager.stepAndRenderForExport(dt);

      // Draw WebGL frame onto 1280x720 composite canvas
      ctx.fillStyle = '#141210';
      ctx.fillRect(0, 0, 1280, 720);
      ctx.drawImage(webglCanvas, 0, 0, 1280, 720);

      if (includeTabHud) {
        // Clean bottom bar overlay with current measure, chord, and active frets
        ctx.fillStyle = 'rgba(17, 16, 14, 0.84)';
        ctx.fillRect(0, 624, 1280, 96);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.beginPath();
        ctx.moveTo(0, 624);
        ctx.lineTo(1280, 624);
        ctx.stroke();

        ctx.fillStyle = '#F4F1EA';
        ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(tab.title, 36, 662);

        ctx.fillStyle = '#F59E0B';
        ctx.font = '600 20px "JetBrains Mono", monospace';
        const chordText = snap.currentChordName ? `和弦 ${snap.currentChordName}` : '';
        ctx.fillText(
          `第 ${snap.measureIndex + 1}/${tab.measures.length} 小节   ${chordText}`,
          36,
          696,
        );

        const activeTxt =
          snap.activeNotes.length > 0
            ? snap.activeNotes.map((n) => `${n.string}弦${n.fret}品`).join(' · ')
            : '空弦待奏';
        ctx.fillStyle = '#D8CFC2';
        ctx.font = '500 18px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(activeTxt, 1244, 678);
        ctx.textAlign = 'left';

        // Progress bar at very bottom
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(0, 715, (simSec / totalSec) * 1280, 5);
      }

      setProgress(Math.min(99, Math.round((simSec / totalSec) * 100)));
      setElapsedSec(simSec);
      rafRef.current = requestAnimationFrame(renderFrame);
    };

    rafRef.current = requestAnimationFrame(renderFrame);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-xl bg-[#191613] border border-white/15 rounded-xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-amber-400" aria-hidden="true" />
            <h2 id="export-modal-title" className="font-display text-base font-semibold text-[#F4F1EA]">
              生成 3D 吉他弹奏视频
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              if (recording) stopRecordingInternal();
              onClose();
            }}
            aria-label="关闭导出窗口"
            className="p-1 text-[#A8A095] hover:text-white rounded"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="text-xs text-[#B5ADA1] space-y-1 font-mono-tabular">
            <p>曲目：{tab.title}</p>
            <p>
              时长：{timeline.totalSeconds.toFixed(1)} 秒 · {tab.tempo} BPM · 输出分辨率 1280×720 (WebM 含同步原声音频)
            </p>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-[#E5DEC9] cursor-pointer">
            <input
              type="checkbox"
              checked={includeTabHud}
              disabled={recording}
              onChange={(e) => setIncludeTabHud(e.target.checked)}
              className="accent-amber-500"
            />
            在视频底部叠加实时小节、和弦与指法字幕条
          </label>

          {errorMsg && (
            <div className="p-3 rounded-md bg-rose-950/60 border border-rose-500/35 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {recording && (
            <div className="space-y-2 p-4 rounded-lg bg-[#12100E] border border-amber-500/30">
              <div className="flex items-center justify-between text-xs font-mono-tabular">
                <span className="text-amber-400 font-semibold">正在实时渲染并录制音画视频...</span>
                <span className="text-[#F4F1EA]">
                  {elapsedSec.toFixed(1)}s / {timeline.totalSeconds.toFixed(1)}s ({progress}%)
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-150"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {videoUrl && (
            <div className="space-y-3">
              <video
                src={videoUrl}
                controls
                className="w-full rounded-lg bg-black border border-white/10 aspect-video"
              />
              <a
                href={videoUrl}
                download={`${tab.title}-3D吉他弹奏.webm`}
                className="inline-flex items-center justify-center gap-2 w-full py-2.5 text-xs font-semibold rounded-md bg-emerald-500 hover:bg-emerald-400 text-[#11100E] transition-colors"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                下载 3D 弹奏视频 (.webm)
              </a>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-white/10 bg-[#141210] flex items-center justify-end gap-3">
          {!recording ? (
            <button
              type="button"
              onClick={() => void handleStartExport()}
              data-testid="start-video-export-btn"
              className="px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 hover:bg-amber-400 text-[#11100E] transition-colors"
            >
              {videoUrl ? '重新录制导出' : '开始录制 3D 视频'}
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecordingInternal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-500 text-white transition-colors"
            >
              <Square className="w-3.5 h-3.5" aria-hidden="true" />
              提前结束并生成
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
