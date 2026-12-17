import { Film, Menu, X } from 'lucide-react';
import { useState } from 'react';

export type WorkspaceTab = 'studio' | 'transcribe' | 'library';

interface TopNavProps {
  activeView: WorkspaceTab;
  onSelectView: (view: WorkspaceTab) => void;
  onOpenExport: () => void;
}

export function TopNav({ activeView, onSelectView, onOpenExport }: TopNavProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'studio', label: '3D 演奏舞台' },
    { id: 'transcribe', label: '视频扒谱' },
    { id: 'library', label: '曲库与导入' },
  ];

  return (
    <header className="w-full bg-[#141210] border-b border-white/10 px-4 md:px-6 h-14 flex items-center justify-between gap-8 shrink-0 z-30">
      {/* Zone 1: Single-element wordmark */}
      <button
        type="button"
        onClick={() => onSelectView('studio')}
        className="font-display text-lg font-bold tracking-tight text-[#F4F1EA] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-amber-500 rounded"
      >
        弦谱工坊 FretCraft
      </button>

      {/* Zone 2: Clean single-line text navigation links */}
      <nav
        aria-label="主导航"
        className="hidden md:flex items-center gap-7 text-sm font-medium"
      >
        {navItems.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative py-4 whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-amber-500 ${
                isActive
                  ? 'text-[#F4F1EA] font-semibold'
                  : 'text-[#A8A095] hover:text-[#F4F1EA]'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber-500"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single Primary Action */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenExport}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#11100E] bg-amber-500 hover:bg-amber-400 rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
        >
          <Film className="w-3.5 h-3.5" aria-hidden="true" />
          导出 3D 视频
        </button>

        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-label={mobileOpen ? '关闭导航菜单' : '打开导航菜单'}
          aria-expanded={mobileOpen}
          className="md:hidden p-2 text-[#D0C8BC] hover:text-white rounded-md focus-visible:outline-2 focus-visible:outline-amber-500"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Mobile Nav Drawer */}
      {mobileOpen && (
        <div className="md:hidden fixed top-14 left-0 right-0 bg-[#1B1916] border-b border-white/10 px-4 py-3 flex flex-col gap-1 z-40">
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectView(item.id);
                  setMobileOpen(false);
                }}
                className={`text-left px-3 py-2.5 rounded-md text-sm font-medium ${
                  isActive
                    ? 'bg-amber-500/15 text-amber-400'
                    : 'text-[#D0C8BC] hover:bg-white/5'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
}
