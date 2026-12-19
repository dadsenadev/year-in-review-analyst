import { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarRange,
  FileUp,
  Lock,
  Play,
  Search,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { DatasetId, EvidenceChunk } from '../types/review';
import { SAMPLE_DATASETS } from '../data/sampleDatasets';
import { parseArtifactFile } from '../lib/parsers';
import { InlineErrorBanner, PrivateBadge } from './EditorialBadges';

interface SourcesPrivacyTabProps {
  datasetId: DatasetId;
  datasetLabel: string;
  chunks: EvidenceChunk[];
  onLoadSample: (id: Exclude<DatasetId, 'custom'>) => void;
  onAddChunks: (newChunks: EvidenceChunk[]) => void;
  onToggleChunkPrivacy: (id: string) => void;
  onToggleFilePrivacy: (fileName: string, markPrivate: boolean) => void;
  onApplyDateRangePrivacy: (start: string, end: string, markPrivate: boolean) => void;
  onDeleteChunk: (id: string) => void;
  onRunAnalysis: () => void;
  isAnalyzing: boolean;
}

export function SourcesPrivacyTab({
  datasetId,
  datasetLabel,
  chunks,
  onLoadSample,
  onAddChunks,
  onToggleChunkPrivacy,
  onToggleFilePrivacy,
  onApplyDateRangePrivacy,
  onDeleteChunk,
  onRunAnalysis,
  isAnalyzing,
}: SourcesPrivacyTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [privacyFilter, setPrivacyFilter] = useState<'all' | 'public' | 'private'>('all');
  const [rangeStart, setRangeStart] = useState('2026-08-01');
  const [rangeEnd, setRangeEnd] = useState('2026-09-30');
  const [rangeFeedback, setRangeFeedback] = useState<string | null>(null);

  const fileGroups = useMemo(() => {
    const map = new Map<string, { fileName: string; total: number; privateCount: number }>();
    for (const c of chunks) {
      const entry = map.get(c.sourceFile) ?? {
        fileName: c.sourceFile,
        total: 0,
        privateCount: 0,
      };
      entry.total += 1;
      if (c.isPrivate) entry.privateCount += 1;
      map.set(c.sourceFile, entry);
    }
    return Array.from(map.values());
  }, [chunks]);

  const publicCount = chunks.filter((c) => !c.isPrivate).length;
  const privateCount = chunks.length - publicCount;

  const filteredChunks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return chunks.filter((c) => {
      if (privacyFilter === 'public' && c.isPrivate) return false;
      if (privacyFilter === 'private' && !c.isPrivate) return false;
      if (!q) return true;
      return (
        c.id.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.excerpt.toLowerCase().includes(q) ||
        c.sourceFile.toLowerCase().includes(q) ||
        c.timestamp.includes(q)
      );
    });
  }, [chunks, searchQuery, privacyFilter]);

  const processFiles = async (fileList: FileList | File[]) => {
    setParseError(null);
    setUploadNotice(null);
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const added: EvidenceChunk[] = [];
    const errors: string[] = [];
    const warnings: string[] = [];

    for (const file of files) {
      try {
        const text = await file.text();
        const res = parseArtifactFile(file.name, text, chunks.length + added.length);
        added.push(...res.chunks);
        warnings.push(...res.warnings);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to parse ${file.name}`);
      }
    }

    if (added.length > 0) {
      onAddChunks(added);
      setUploadNotice(
        `Parsed ${added.length} evidence chunk(s) from ${files.length - errors.length} file(s).${
          warnings.length ? ` ${warnings[0]}` : ''
        }`
      );
    }

    if (errors.length > 0) {
      setParseError(errors.join(' '));
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    void processFiles(e.dataTransfer.files);
  };

  const handleDateRangeAction = (markPrivate: boolean) => {
    if (!rangeStart || !rangeEnd || rangeStart > rangeEnd) {
      setRangeFeedback('Select a valid start and end date (start must be on or before end).');
      return;
    }
    onApplyDateRangePrivacy(rangeStart, rangeEnd, markPrivate);
    setRangeFeedback(
      `Marked entries between ${rangeStart} and ${rangeEnd} as ${markPrivate ? 'Private / Redacted' : 'Public'}.`
    );
  };

  return (
    <div className="space-y-10">
      {/* Editorial Intro & Sample Year Switcher */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-stone-200">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-stone-500">
            Step 01 · Artifact Normalization &amp; Privacy Boundaries
          </p>
          <h1 className="mt-2 font-serif text-3xl sm:text-4xl font-semibold text-stone-950 leading-tight">
            Sources &amp; Privacy Ledger
          </h1>
          <p className="mt-3 text-sm sm:text-base text-stone-600 leading-relaxed">
            Upload journals, calendar exports, expense CSVs, commits, or retrospectives—all parsed locally in your browser into cited <span className="font-mono text-xs text-stone-800">EvidenceChunk</span> records. Mark anything private before generating your shareable story.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onRunAnalysis}
            disabled={isAnalyzing || chunks.length === 0}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1E3A8A] rounded-md hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            {isAnalyzing ? 'Analyzing Year with Gemini…' : 'Run Gemini Year Analysis'}
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* 1-Click Sample Year Switcher + Drag-and-Drop Uploader */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Sample Year Switcher */}
        <div className="lg:col-span-5 bg-white border border-stone-200 rounded-md p-6 flex flex-col justify-between">
          <div>
            <h2 className="font-serif text-lg font-semibold text-stone-950">
              Load Sample Year
            </h2>
            <p className="mt-1 text-xs text-stone-600 leading-relaxed">
              Test every workflow immediately with realistic, multi-source annual archives including blind spots, missing months, and private records.
            </p>

            <div className="mt-4 space-y-3">
              {(['solo-builder', 'engineering-team'] as const).map((id) => {
                const ds = SAMPLE_DATASETS[id];
                const isSelected = datasetId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setParseError(null);
                      setUploadNotice(null);
                      onLoadSample(id);
                    }}
                    className={`w-full text-left p-4 rounded-md border transition-colors ${
                      isSelected
                        ? 'bg-[#EFF6FF] border-[#1E3A8A] text-stone-950'
                        : 'bg-[#FAF9F7] border-stone-200 hover:border-stone-400 text-stone-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{ds.label}</span>
                      <span className="text-xs font-mono text-[#1E3A8A]">
                        {isSelected ? 'Active' : 'Load'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-stone-600 leading-relaxed">
                      {ds.tagline}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-stone-200 flex items-center justify-between text-xs text-stone-600">
            <span>Active Archive: <strong className="text-stone-900">{datasetLabel}</strong></span>
            <span className="font-mono tabular-nums">{chunks.length} chunks</span>
          </div>
        </div>

        {/* Drag-and-Drop Artifact Uploader */}
        <div className="lg:col-span-7 bg-white border border-stone-200 rounded-md p-6 flex flex-col justify-between">
          <div>
            <h2 className="font-serif text-lg font-semibold text-stone-950">
              Upload Your Own Artifacts
            </h2>
            <p className="mt-1 text-xs text-stone-600">
              Parsed 100% client-side. Accepts <span className="font-mono">.csv</span>, <span className="font-mono">.json</span>, <span className="font-mono">.ics</span>, <span className="font-mono">.md</span>, and <span className="font-mono">.txt</span> files.
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`mt-4 flex-1 min-h-[168px] flex flex-col items-center justify-center text-center p-6 rounded-md border border-dashed transition-colors ${
              isDragging
                ? 'border-[#1E3A8A] bg-[#EFF6FF]'
                : 'border-stone-300 bg-[#FAF9F7] hover:border-stone-400'
            }`}
          >
            <FileUp className="w-7 h-7 text-stone-500" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-stone-900">
              Drop annual logs, calendars, or CSV exports here
            </p>
            <p className="mt-1 text-xs text-stone-500">
              Normalized automatically into timestamped EvidenceChunks stored in localStorage
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".csv,.json,.ics,.md,.markdown,.txt"
              aria-label="Upload evidence artifact files"
              onChange={(e) => {
                if (e.target.files) void processFiles(e.target.files);
                e.target.value = '';
              }}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 px-4 py-2 text-xs font-medium text-stone-900 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors"
            >
              Browse Files from Computer
            </button>
          </div>

          {uploadNotice && (
            <p className="mt-3 text-xs text-[#14532D] bg-[#F0FDF4] border border-[#BBF7D0] px-3 py-2 rounded">
              {uploadNotice}
            </p>
          )}
          {parseError && (
            <div className="mt-3">
              <InlineErrorBanner
                message={parseError}
                onDismiss={() => setParseError(null)}
              />
            </div>
          )}
        </div>
      </section>

      {/* Privacy Controls: File-level & Date-Range Bulk Tagging */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Per-File Privacy Toggles */}
        <div className="lg:col-span-7 bg-white border border-stone-200 rounded-md p-6">
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-stone-200">
            <div>
              <h2 className="font-serif text-lg font-semibold text-stone-950">
                File-Level Privacy Controls
              </h2>
              <p className="text-xs text-stone-600 mt-0.5">
                Mark an entire uploaded file Private or Public with one click.
              </p>
            </div>
            <div className="text-xs font-mono tabular-nums text-stone-600 whitespace-nowrap">
              {publicCount} public · {privateCount} private
            </div>
          </div>

          {fileGroups.length === 0 ? (
            <p className="py-6 text-sm text-stone-500">No source files loaded yet.</p>
          ) : (
            <ul className="divide-y divide-stone-200 mt-2">
              {fileGroups.map((fg) => {
                const allPrivate = fg.privateCount === fg.total;
                return (
                  <li key={fg.fileName} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-medium text-stone-900 truncate">
                        {fg.fileName}
                      </p>
                      <p className="text-xs text-stone-500 tabular-nums mt-0.5">
                        {fg.total} entries · {fg.privateCount} private
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleFilePrivacy(fg.fileName, !allPrivate)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-800 bg-[#FAF9F7] border border-stone-300 rounded hover:bg-stone-100 transition-colors whitespace-nowrap shrink-0"
                    >
                      {allPrivate ? (
                        <>
                          <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                          Make File Public
                        </>
                      ) : (
                        <>
                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                          Mark File Private
                        </>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Date Range Privacy Tagging */}
        <div className="lg:col-span-5 bg-white border border-stone-200 rounded-md p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 pb-3 border-b border-stone-200">
              <CalendarRange className="w-4 h-4 text-stone-600" aria-hidden="true" />
              <h2 className="font-serif text-lg font-semibold text-stone-950">
                Date-Range Privacy Rule
              </h2>
            </div>
            <p className="mt-3 text-xs text-stone-600 leading-relaxed">
              Quickly redact or restore all evidence entries falling within a sensitive period (such as medical leave, fundraising, or personal transition).
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="privacy-start" className="block text-xs font-medium text-stone-700 mb-1">
                  Start Date
                </label>
                <input
                  id="privacy-start"
                  type="date"
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#1E3A8A]"
                />
              </div>
              <div>
                <label htmlFor="privacy-end" className="block text-xs font-medium text-stone-700 mb-1">
                  End Date
                </label>
                <input
                  id="privacy-end"
                  type="date"
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#1E3A8A]"
                />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleDateRangeAction(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md hover:bg-[#FEE2E2] transition-colors whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                Mark Range Private
              </button>
              <button
                type="button"
                onClick={() => handleDateRangeAction(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-800 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap"
              >
                <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                Mark Range Public
              </button>
            </div>
          </div>

          {rangeFeedback && (
            <p className="mt-4 text-xs text-stone-700 bg-stone-50 border border-stone-200 px-3 py-2 rounded">
              {rangeFeedback}
            </p>
          )}
        </div>
      </section>

      {/* Searchable Evidence Chunk Ledger */}
      <section className="bg-white border border-stone-200 rounded-md overflow-hidden">
        <div className="px-6 py-4 border-b border-stone-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-serif text-lg font-semibold text-stone-950">
              Normalized Evidence Chunks
            </h2>
            <p className="text-xs text-stone-600 mt-0.5 tabular-nums">
              Showing {filteredChunks.length} of {chunks.length} records · {privateCount} marked Private / Redacted
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Filter evidence records"
                placeholder="Search ID, title, or file…"
                className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF9F7] border border-stone-300 rounded-md w-56 focus:outline-none focus:border-[#1E3A8A]"
              />
            </div>

            <div className="inline-flex items-center p-0.5 bg-stone-100 rounded-md border border-stone-200">
              {(
                [
                  { id: 'all', label: `All (${chunks.length})` },
                  { id: 'public', label: `Public (${publicCount})` },
                  { id: 'private', label: `Private (${privateCount})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPrivacyFilter(opt.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    privacyFilter === opt.id
                      ? 'bg-white text-stone-950 shadow-xs'
                      : 'text-stone-600 hover:text-stone-950'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-stone-200 bg-[#FAF9F7] text-xs font-medium text-stone-500">
                <th className="py-3 pl-6 pr-3 whitespace-nowrap">ID</th>
                <th className="py-3 px-3 whitespace-nowrap">Date</th>
                <th className="py-3 px-3">Source &amp; Excerpt</th>
                <th className="py-3 px-3 whitespace-nowrap">Privacy</th>
                <th className="py-3 pl-3 pr-6 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200 text-sm">
              {filteredChunks.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-stone-500">
                    No evidence records match your current filter.
                  </td>
                </tr>
              ) : (
                filteredChunks.map((chunk) => (
                  <tr
                    key={chunk.id}
                    className={`hover:bg-[#FAF9F7] transition-colors ${
                      chunk.isPrivate ? 'bg-[#FEF2F2]/30' : ''
                    }`}
                  >
                    <td className="py-3.5 pl-6 pr-3 align-top font-mono text-xs font-semibold text-[#1E3A8A] whitespace-nowrap">
                      {chunk.id}
                    </td>
                    <td className="py-3.5 px-3 align-top font-mono text-xs tabular-nums text-stone-600 whitespace-nowrap">
                      {chunk.timestamp}
                    </td>
                    <td className="py-3.5 px-3 align-top max-w-xl">
                      <p className="text-sm font-medium text-stone-950">{chunk.title}</p>
                      <p className="mt-1 text-xs text-stone-600 line-clamp-2 leading-relaxed">
                        {chunk.excerpt}
                      </p>
                      <p className="mt-1.5 text-[11px] font-mono text-stone-500">
                        {chunk.sourceFile} · {chunk.sourceType.replace('_', ' ')}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 align-top whitespace-nowrap">
                      {chunk.isPrivate ? (
                        <PrivateBadge />
                      ) : (
                        <span className="text-xs text-[#14532D] font-medium">Public</span>
                      )}
                    </td>
                    <td className="py-3.5 pl-3 pr-6 align-top text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleChunkPrivacy(chunk.id)}
                          aria-label={
                            chunk.isPrivate
                              ? `Mark ${chunk.id} public`
                              : `Mark ${chunk.id} private`
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded hover:bg-stone-50 transition-colors"
                        >
                          {chunk.isPrivate ? (
                            <>
                              <Unlock className="w-3 h-3" aria-hidden="true" />
                              Public
                            </>
                          ) : (
                            <>
                              <Lock className="w-3 h-3" aria-hidden="true" />
                              Private
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteChunk(chunk.id)}
                          aria-label={`Remove evidence ${chunk.id}`}
                          className="p-1.5 text-stone-400 hover:text-[#991B1B] hover:bg-[#FEF2F2] rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
