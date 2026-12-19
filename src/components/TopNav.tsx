import { useRef } from 'react';
import type { TabId } from '../types/review';
import { RotateCcw } from 'lucide-react';

interface TopNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onResetDemo: () => void;
}

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'sources', label: 'Sources & Privacy' },
  { id: 'overview', label: 'Year Overview' },
  { id: 'chat', label: 'Ask & Challenge' },
  { id: 'plan', label: 'Next-Year Plan' },
  { id: 'story', label: 'Shareable Story' },
];

export function TopNav({ activeTab, onSelectTab, onResetDemo }: TopNavProps) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') {
      nextIdx = (currentIdx + 1) % TABS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (currentIdx - 1 + TABS.length) % TABS.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = TABS.length - 1;
    }

    if (nextIdx !== null) {
      e.preventDefault();
      const nextTab = TABS[nextIdx];
      onSelectTab(nextTab.id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <header className="sticky top-0 z-30 bg-[#FAF9F7]/95 backdrop-blur-sm border-b border-stone-200">
      <a
        href="#main-workspace"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-3.5 focus:py-2 focus:text-xs focus:font-semibold focus:bg-[#1E3A8A] focus:text-white focus:rounded-md"
      >
        Skip to main content
      </a>

      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-3 lg:gap-x-8 gap-y-2 py-2.5 lg:py-0 lg:h-16">
          {/* Zone 1: Single-element editorial wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            aria-label="Year-in-Review Analyst — open Year Overview"
            className="order-1 font-serif text-base lg:text-lg font-semibold tracking-tight text-stone-950 whitespace-nowrap shrink-0 hover:text-[#1E3A8A] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1E3A8A]"
          >
            Year-in-Review Analyst
          </button>

          {/* Zone 2: Single semantic tablist with roving ArrowLeft/ArrowRight/Home/End navigation */}
          <nav aria-label="Primary workspace navigation" className="order-3 lg:order-2 w-full lg:w-auto lg:h-full">
            <div
              role="tablist"
              aria-label="Workspace sections"
              className="flex items-center gap-5 lg:gap-6 lg:h-full overflow-x-auto pt-1 pb-1 lg:py-0"
            >
              {TABS.map((tab, idx) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[idx] = el;
                    }}
                    id={`tab-${tab.id}`}
                    type="button"
                    role="tab"
                    tabIndex={isActive ? 0 : -1}
                    aria-selected={isActive}
                    aria-controls={`tabpanel-${tab.id}`}
                    onClick={() => onSelectTab(tab.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx)}
                    className={`relative lg:h-full pb-1.5 lg:pb-0 inline-flex items-center text-xs lg:text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                      isActive
                        ? 'text-stone-950 font-semibold'
                        : 'text-stone-700 hover:text-stone-950'
                    }`}
                  >
                    {tab.label}
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#1E3A8A]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Zone 3: Single primary utility action */}
          <div className="order-2 lg:order-3 flex items-center shrink-0">
            <button
              type="button"
              onClick={onResetDemo}
              aria-label="Reset demo data to Solo Builder founder archive and clear cached state"
              className="inline-flex items-center gap-2 px-3 py-1.5 lg:px-3.5 lg:py-2 text-xs font-medium text-stone-800 bg-white border border-stone-300 rounded-md hover:bg-stone-50 hover:text-stone-950 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A]"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Reset Demo Data
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
