import { Copy, Download, FileCode2, Play, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { GuitarTab } from '../types/tab';
import { exportAsciiTab, parseAsciiTab } from '../utils/musicTheory';

interface LibraryViewProps {
  presets: GuitarTab[];
  savedTabs: GuitarTab[];
  activeTabId: string;
  onSelectTab: (tab: GuitarTab) => void;
  onDeleteSavedTab: (id: string) => void;
  onSaveCustomTab: (tab: GuitarTab) => void;
}

const SAMPLE_ASCII = `e|---0-----2-----3-----2---|---0-----------|
B|-----3-----3-----3-----3-|-----1---1-----|
G|-------2-----2-----2-----|-------0---0---|
D|-0-----------------------|---------------|
A|-------------------------|-3-------------|
E|-------------------------|---------------|`;

export function LibraryView({
  presets,
  savedTabs,
  activeTabId,
  onSelectTab,
  onDeleteSavedTab,
  onSaveCustomTab,
}: LibraryViewProps) {
  const [asciiInput, setAsciiInput] = useState('');
  const [asciiTitle, setAsciiTitle] = useState('自定义文本六线谱');
  const [asciiTempo, setAsciiTempo] = useState(96);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleImportAscii = () => {
    const raw = asciiInput.trim() || SAMPLE_ASCII;
    const parsed = parseAsciiTab(raw, asciiTitle.trim() || '导入六线谱', asciiTempo);
    onSaveCustomTab(parsed);
    onSelectTab(parsed);
  };

  const handleCopyAscii = async (tab: GuitarTab) => {
    const text = exportAsciiTab(tab);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(tab.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Fallback download
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${tab.title}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const handleDownloadJson = (tab: GuitarTab) => {
    const blob = new Blob([JSON.stringify(tab, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${tab.title}.fretcraft.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderTabRow = (tab: GuitarTab, isSaved: boolean) => {
    const isCurrent = tab.id === activeTabId;
    const totalNotes = tab.measures.reduce(
      (sum, m) => sum + m.events.reduce((es, e) => es + e.notes.length, 0),
      0,
    );

    return (
      <div
        key={tab.id}
        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg border transition-colors ${
          isCurrent
            ? 'bg-amber-500/10 border-amber-500/40'
            : 'bg-[#181613] border-white/10 hover:border-white/20'
        }`}
      >
        <div className="space-y-1 min-w-0">
          <h3 className="text-sm font-semibold text-[#F4F1EA] truncate">
            {tab.title}
          </h3>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9F9689] font-mono-tabular">
            {tab.artist && (
              <>
                <span>{tab.artist}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>{tab.tempo} BPM</span>
            <span aria-hidden="true">·</span>
            <span>{tab.timeSignature}</span>
            <span aria-hidden="true">·</span>
            <span>{tab.measures.length} 小节</span>
            <span aria-hidden="true">·</span>
            <span>{totalNotes} 个音符</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onSelectTab(tab)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-amber-500 hover:bg-amber-400 text-[#11100E] transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            {isCurrent ? '正在舞台中' : '载入演奏'}
          </button>

          <button
            type="button"
            onClick={() => void handleCopyAscii(tab)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#26221D] hover:bg-[#322C25] text-[#D8CFC2] border border-white/10 whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            {copiedId === tab.id ? '已复制文本谱' : '导出文本谱'}
          </button>

          <button
            type="button"
            onClick={() => handleDownloadJson(tab)}
            aria-label={`下载 ${tab.title} JSON`}
            className="p-1.5 rounded-md bg-[#26221D] hover:bg-[#322C25] text-[#D8CFC2] border border-white/10"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          {isSaved && (
            <button
              type="button"
              onClick={() => onDeleteSavedTab(tab.id)}
              aria-label={`删除 ${tab.title}`}
              className="p-1.5 rounded-md bg-[#26221D] hover:bg-rose-950/60 text-[#9F9689] hover:text-rose-400 border border-white/10"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <main className="max-w-5xl mx-auto w-full px-4 md:px-8 py-6 space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">
          曲库与六线谱导入
        </h1>
        <p className="mt-1 text-sm text-[#A8A095]">
          选择内置经典指弹曲目、管理你提取或编辑保存的吉他谱，或粘贴标准六线谱文本快速生成 3D 演奏。
        </p>
      </div>

      {/* Saved / Custom Tabs */}
      {savedTabs.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-[#D8CFC2]">
            我的乐谱 ({savedTabs.length})
          </h2>
          <div className="space-y-2.5">
            {savedTabs.map((t) => renderTabRow(t, true))}
          </div>
        </section>
      )}

      {/* Built-in Classics */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#D8CFC2]">
          内置精选示范曲目
        </h2>
        <div className="space-y-2.5">
          {presets.map((t) => renderTabRow(t, false))}
        </div>
      </section>

      {/* ASCII Tab Importer */}
      <section className="bg-[#181613] border border-white/10 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-amber-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#F4F1EA]">
              粘贴标准文本六线谱 (ASCII Tab)
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setAsciiInput(SAMPLE_ASCII)}
            className="text-xs text-amber-400 hover:text-amber-300 underline"
          >
            填入示例文本谱
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-xs text-[#B5ADA1]">
            曲目标题
            <input
              type="text"
              value={asciiTitle}
              onChange={(e) => setAsciiTitle(e.target.value)}
              className="px-3 py-1.5 rounded bg-[#11100E] border border-white/15 text-[#F4F1EA] focus:outline-none focus:border-amber-500"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#B5ADA1]">
            演奏速度 (BPM)
            <input
              type="number"
              min={40}
              max={200}
              value={asciiTempo}
              onChange={(e) => setAsciiTempo(Number(e.target.value))}
              className="px-3 py-1.5 rounded bg-[#11100E] border border-white/15 text-[#F4F1EA] font-mono-tabular focus:outline-none focus:border-amber-500"
            />
          </label>
        </div>

        <textarea
          rows={7}
          value={asciiInput}
          onChange={(e) => setAsciiInput(e.target.value)}
          placeholder={SAMPLE_ASCII}
          aria-label="粘贴六线谱文本"
          className="w-full p-3 rounded bg-[#11100E] border border-white/15 text-xs font-mono text-[#F4F1EA] placeholder-[#575047] focus:outline-none focus:border-amber-500"
        />

        <button
          type="button"
          onClick={handleImportAscii}
          className="px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 hover:bg-amber-400 text-[#11100E] transition-colors"
        >
          解析并载入到 3D 舞台
        </button>
      </section>
    </main>
  );
}
