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
  return (
    <header className="sticky top-0 z-30 bg-[#FAF9F7]/95 backdrop-blur-sm border-b border-stone-200">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-3 lg:gap-x-8 gap-y-2 py-2.5 lg:py-0 lg:h-16">
          {/* Zone 1: Single-element editorial wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            className="order-1 font-serif text-base lg:text-lg font-semibold tracking-tight text-stone-900 whitespace-nowrap shrink-0 hover:text-[#1E3A8A] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1E3A8A]"
          >
            Year-in-Review Analyst
          </button>

          {/* Zone 2: Single semantic tablist (inline on desktop, horizontal scroll row on mobile) */}
          <nav
            aria-label="Primary workspace sections"
            role="tablist"
            className="order-3 lg:order-2 w-full lg:w-auto flex items-center gap-5 lg:gap-6 lg:h-full overflow-x-auto pt-1 pb-1 lg:py-0"
          >
            {TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onSelectTab(tab.id)}
                  className={`relative lg:h-full pb-1.5 lg:pb-0 inline-flex items-center text-xs lg:text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                    isActive
                      ? 'text-stone-950'
                      : 'text-stone-600 hover:text-stone-950'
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
          </nav>

          {/* Zone 3: Single primary utility action */}
          <div className="order-2 lg:order-3 flex items-center shrink-0">
            <button
              type="button"
              onClick={onResetDemo}
              className="inline-flex items-center gap-2 px-3 py-1.5 lg:px-3.5 lg:py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 hover:text-stone-950 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A]"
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
