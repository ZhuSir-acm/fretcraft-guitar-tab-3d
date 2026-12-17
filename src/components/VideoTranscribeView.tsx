import {
  AlertCircle,
  AudioLines,
  CheckCircle2,
  FileAudio,
  Loader2,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GuitarTab } from '../types/tab';
import {
  AudioAnalysisSummary,
  analyzeAudioFeatures,
  buildTabFromAudioAnalysis,
  encodeWavMono16k,
} from '../utils/audioDsp';
import { STANDARD_TUNING_NAMES } from '../utils/musicTheory';

interface VideoTranscribeViewProps {
  onImportTab: (tab: GuitarTab) => void;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Generates a realistic 4-second acoustic fingerpicked WAV sample so users can test extraction immediately.
 */
function buildDemoRiffWav(): File {
  const sr = 22050;
  const dur = 4.2;
  const samples = new Float32Array(Math.floor(sr * dur));
  // Em -> C -> G -> D arpeggio sequence
  const sequence = [
    { t: 0.1, f: 164.81, d: 0.48 }, // E3
    { t: 0.55, f: 196.0, d: 0.48 }, // G3
    { t: 1.0, f: 246.94, d: 0.48 }, // B3
    { t: 1.45, f: 329.63, d: 0.48 }, // E4
    { t: 1.95, f: 261.63, d: 0.48 }, // C4
    { t: 2.4, f: 293.66, d: 0.48 }, // D4
    { t: 2.85, f: 329.63, d: 0.48 }, // E4
    { t: 3.3, f: 392.0, d: 0.7 }, // G4
  ];
  for (const n of sequence) {
    const start = Math.floor(n.t * sr);
    const end = Math.min(samples.length, Math.floor((n.t + n.d) * sr));
    for (let i = start; i < end; i++) {
      const dt = (i - start) / sr;
      const env = Math.min(1, dt / 0.008) * Math.exp(-dt * 3.2);
      samples[i] +=
        env *
        (0.62 * Math.sin(2 * Math.PI * n.f * dt) +
          0.26 * Math.sin(2 * Math.PI * n.f * 2 * dt) +
          0.12 * Math.sin(2 * Math.PI * n.f * 3 * dt));
    }
  }
  const wavBytes = encodeWavMono16k(samples, sr, 10);
  return new File([wavBytes.buffer as ArrayBuffer], 'demo_acoustic_riff.wav', {
    type: 'audio/wav',
  });
}

export function VideoTranscribeView({ onImportTab }: VideoTranscribeViewProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string>('');
  const [isVideo, setIsVideo] = useState(false);
  const [capo, setCapo] = useState(0);
  const [customTitle, setCustomTitle] = useState('');

  const [decoding, setDecoding] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AudioAnalysisSummary | null>(null);
  const [wavBase64, setWavBase64] = useState<string | null>(null);
  const [extractedTab, setExtractedTab] = useState<GuitarTab | null>(null);

  const waveCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    };
  }, [mediaUrl]);

  // Draw acoustic waveform + onset pins whenever analysis changes
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas || !analysis) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#12100E';
    ctx.fillRect(0, 0, w, h);

    // Center axis
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    // Waveform bars
    const peaks = analysis.waveformPeaks;
    const barW = w / Math.max(1, peaks.length);
    ctx.fillStyle = '#575047';
    peaks.forEach((amp, idx) => {
      const barH = Math.max(2, amp * (h * 0.78));
      ctx.fillRect(idx * barW, (h - barH) / 2, Math.max(1.5, barW - 1), barH);
    });

    // Detected onset markers
    if (analysis.durationSec > 0) {
      analysis.detectedNotes.forEach((n) => {
        const x = (n.timeSec / analysis.durationSec) * w;
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, 12);
        ctx.lineTo(x, h - 4);
        ctx.stroke();

        ctx.fillStyle = '#FBBF24';
        ctx.font = '10px JetBrains Mono, monospace';
        ctx.fillText(n.noteName, Math.min(w - 24, x + 3), 12);
      });
    }
  }, [analysis]);

  const handleFilePicked = async (file: File) => {
    setErrorMsg(null);
    setExtractedTab(null);
    setAnalysis(null);
    setWavBase64(null);

    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    const url = URL.createObjectURL(file);
    setSelectedFile(file);
    setMediaUrl(url);
    setIsVideo(file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv)$/i.test(file.name));
    setCustomTitle(file.name.replace(/\.[^.]+$/, ''));

    setDecoding(true);
    try {
      const arrayBuf = await file.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      try {
        const audioBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
        // Mix down to mono
        const len = audioBuffer.length;
        const mono = new Float32Array(len);
        const channels = audioBuffer.numberOfChannels;
        for (let ch = 0; ch < channels; ch++) {
          const chData = audioBuffer.getChannelData(ch);
          for (let i = 0; i < len; i++) {
            mono[i] += chData[i] / channels;
          }
        }
        const summary = analyzeAudioFeatures(mono, audioBuffer.sampleRate);
        setAnalysis(summary);

        const wavBytes = encodeWavMono16k(mono, audioBuffer.sampleRate, 45);
        setWavBase64(uint8ToBase64(wavBytes));
      } finally {
        await ctx.close();
      }
    } catch {
      // Fallback: if browser cannot decode container audio directly, encode raw file if <= 18MB
      if (file.size <= 18 * 1024 * 1024) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        setWavBase64(uint8ToBase64(bytes));
      } else {
        setErrorMsg(
          '浏览器无法直接解码该视频音轨且文件超过 18MB，请转换为常见 MP4 / WAV / MP3 后重试。',
        );
      }
    } finally {
      setDecoding(false);
    }
  };

  const handleRunAiTranscribe = async () => {
    if (!selectedFile || !wavBase64) return;
    setErrorMsg(null);
    setTranscribing(true);

    try {
      const mimeType =
        analysis !== null ? 'audio/wav' : selectedFile.type || 'video/mp4';

      const res = await fetch('/api/transcribe-tab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: wavBase64,
          mimeType,
          fileName: customTitle || selectedFile.name,
          tuning: STANDARD_TUNING_NAMES,
          capo,
          dspHints: analysis
            ? {
                durationSec: analysis.durationSec,
                estimatedTempo: analysis.estimatedTempo,
                detectedNotes: analysis.detectedNotes,
              }
            : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `请求失败 (${res.status})`);
      }

      const tab: GuitarTab = {
        ...data.tab,
        title: customTitle.trim() || data.tab.title,
      };
      setExtractedTab(tab);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'AI 扒谱失败';
      setErrorMsg(msg);
    } finally {
      setTranscribing(false);
    }
  };

  const handleRunLocalDspTranscribe = () => {
    if (!analysis) {
      setErrorMsg('当前文件尚未完成本地音轨解码，无法使用声学分析。');
      return;
    }
    setErrorMsg(null);
    const title = customTitle.trim() || selectedFile?.name.replace(/\.[^.]+$/, '') || '声学提取吉他谱';
    const tab = buildTabFromAudioAnalysis(analysis, title, capo, STANDARD_TUNING_NAMES);
    setExtractedTab(tab);
  };

  return (
    <main className="max-w-5xl mx-auto w-full px-4 md:px-8 py-6 space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">
          视频音频智能扒谱
        </h1>
        <p className="mt-1 text-sm text-[#A8A095]">
          上传吉他弹奏视频或音频，系统将分离音轨并识别起音时刻、音高与把位，生成可直接用于 3D 演奏的六线谱。
        </p>
      </div>

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) void handleFilePicked(f);
        }}
        className="border border-dashed border-white/20 bg-[#181613] rounded-lg p-6 md:p-8 flex flex-col items-center justify-center text-center gap-4"
      >
        <div className="w-12 h-12 rounded-lg bg-[#24201B] border border-white/10 flex items-center justify-center text-amber-400">
          <Upload className="w-6 h-6" aria-hidden="true" />
        </div>
        <div>
          <p className="text-sm font-medium text-[#F4F1EA]">
            拖拽弹奏视频或音频到此处，或点击下方按钮选择文件
          </p>
          <p className="mt-1 text-xs text-[#8E8579]">
            支持 MP4 / MOV / WebM 视频与 WAV / MP3 / M4A 音频（自动截取前 45 秒核心段落）
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,audio/*,.mp4,.mov,.webm,.wav,.mp3,.m4a"
            aria-label="选择弹奏视频或音频文件"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFilePicked(f);
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 hover:bg-amber-400 text-[#11100E] transition-colors whitespace-nowrap"
          >
            选择视频 / 音频文件
          </button>
          <button
            type="button"
            onClick={() => void handleFilePicked(buildDemoRiffWav())}
            className="px-4 py-2 text-xs font-medium rounded-md bg-[#26221D] hover:bg-[#312C25] text-[#F4F1EA] border border-white/10 transition-colors whitespace-nowrap"
          >
            使用测试吉他音频演示
          </button>
        </div>
      </div>

      {/* Media Preview & Acoustic Waveform Analysis */}
      {selectedFile && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 bg-[#181613] border border-white/10 rounded-lg p-5">
          {/* Left: Video / Audio Preview */}
          <div className="lg:col-span-5 flex flex-col gap-3">
            <div className="flex items-center gap-2 text-xs text-[#D8CFC2]">
              <FileAudio className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span className="font-medium truncate">{selectedFile.name}</span>
              <span className="text-[#8E8579] shrink-0 font-mono-tabular">
                {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
              </span>
            </div>

            {isVideo ? (
              <video
                src={mediaUrl}
                controls
                className="w-full rounded-md bg-black aspect-video object-contain border border-white/10"
              />
            ) : (
              <div className="w-full rounded-md bg-[#11100E] border border-white/10 p-4 flex flex-col justify-center gap-3">
                <div className="flex items-center gap-2 text-xs text-[#A8A095]">
                  <AudioLines className="w-4 h-4 text-amber-400" aria-hidden="true" />
                  <span>音频波形预览</span>
                </div>
                <audio src={mediaUrl} controls className="w-full" />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-1">
              <label className="flex flex-col gap-1 text-xs text-[#B5ADA1]">
                乐谱名称
                <input
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  className="px-2.5 py-1.5 rounded bg-[#11100E] border border-white/15 text-[#F4F1EA] focus:outline-none focus:border-amber-500"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-[#B5ADA1]">
                变调夹品位
                <select
                  value={capo}
                  onChange={(e) => setCapo(Number(e.target.value))}
                  className="px-2.5 py-1.5 rounded bg-[#11100E] border border-white/15 text-[#F4F1EA] font-mono-tabular focus:outline-none focus:border-amber-500"
                >
                  {Array.from({ length: 13 }, (_, i) => (
                    <option key={i} value={i}>
                      {i === 0 ? '无变调夹' : `${i} 品`}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* Right: Waveform + Acoustic Onset & Pitch Visualization + Actions */}
          <div className="lg:col-span-7 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-sm font-semibold text-[#F4F1EA]">
                  音轨波形与起音检测
                </h2>
                {analysis && (
                  <span className="text-xs text-[#B5ADA1] font-mono-tabular">
                    时长 {analysis.durationSec}s · 预估速度 {analysis.estimatedTempo} BPM · 检出{' '}
                    {analysis.detectedNotes.length} 个音高点
                  </span>
                )}
              </div>

              {decoding ? (
                <div className="h-32 rounded bg-[#12100E] border border-white/10 flex items-center justify-center gap-2 text-xs text-[#B5ADA1]">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-400" aria-hidden="true" />
                  正在解码视频音轨并提取声学特征...
                </div>
              ) : (
                <canvas
                  ref={waveCanvasRef}
                  width={640}
                  height={128}
                  className="w-full h-32 rounded border border-white/10 bg-[#12100E]"
                />
              )}
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3 rounded-md bg-rose-950/60 border border-rose-500/35 text-xs text-rose-200"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={decoding || transcribing || !wavBase64}
                onClick={handleRunAiTranscribe}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#11100E] transition-colors whitespace-nowrap"
              >
                {transcribing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    AI 正在识谱中...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                    AI 智能识谱 (Gemini 多模态)
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={decoding || !analysis}
                onClick={handleRunLocalDspTranscribe}
                data-testid="local-dsp-extract-btn"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-md bg-[#26221D] hover:bg-[#322C25] disabled:opacity-50 text-[#F4F1EA] border border-white/10 transition-colors whitespace-nowrap"
              >
                <AudioLines className="w-4 h-4 text-sky-400" aria-hidden="true" />
                本地声学快速扒谱 (DSP)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Extracted Tab Result Preview */}
      {extractedTab && (
        <div
          data-testid="extracted-tab-result"
          className="bg-[#181613] border border-emerald-500/35 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-emerald-400 text-sm font-semibold">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>吉他谱提取完成：{extractedTab.title}</span>
            </div>
            <p className="text-xs text-[#B5ADA1] font-mono-tabular">
              {extractedTab.tempo} BPM · {extractedTab.timeSignature} · 共{' '}
              {extractedTab.measures.length} 小节 ·{' '}
              {extractedTab.measures.reduce((acc, m) => acc + m.events.length, 0)} 个音符事件
            </p>
          </div>

          <button
            type="button"
            onClick={() => onImportTab(extractedTab)}
            className="px-5 py-2.5 text-xs font-semibold rounded-md bg-emerald-500 hover:bg-emerald-400 text-[#11100E] transition-colors whitespace-nowrap shrink-0"
          >
            载入到 3D 演奏台
          </button>
        </div>
      )}
    </main>
  );
}
