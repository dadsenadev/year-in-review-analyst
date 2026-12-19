export type TabId = 'sources' | 'overview' | 'chat' | 'plan' | 'story';

export type SourceType =
  | 'journal'
  | 'calendar'
  | 'expense'
  | 'project_log'
  | 'commit'
  | 'retrospective'
  | 'activity';

export type DatasetId = 'solo-builder' | 'engineering-team' | 'custom';

export type ClaimStatus = 'evidence_backed' | 'adjusted' | 'thin_evidence';

export type EvidenceMetadataValue = string | number | boolean | string[] | null;

export interface EvidenceMetadata {
  format?: 'csv' | 'json' | 'ndjson' | 'ics' | 'markdown' | 'txt';
  missingDate?: boolean;
  rowNumber?: number;
  entryIndex?: number;
  sectionIndex?: number;
  truncated?: boolean;
  [key: string]: EvidenceMetadataValue | undefined;
}

export interface EvidenceChunk {
  id: string;
  sourceFile: string;
  sourceType: SourceType;
  timestamp: string; // ISO YYYY-MM-DD or YYYY-MM-DDTHH:mm
  title: string;
  excerpt: string;
  metadata?: EvidenceMetadata;
  isPrivate: boolean;
  tags?: string[];
}

export interface AdjustmentDiffEntry {
  surface: 'overview' | 'plan' | 'story' | 'chat';
  itemId: string;
  itemTitle: string;
  before: string;
  after: string;
}

export interface AnalystAdjustment {
  id: string;
  targetId: string;
  targetTitle: string;
  targetSection:
    | 'turning_point'
    | 'pattern'
    | 'blind_spot'
    | 'synthesis'
    | 'chat'
    | 'plan'
    | 'story';
  originalClaim: string;
  userOverride: string;
  rationale: string;
  createdAt: string;
  affectedSurfaces?: Array<'overview' | 'plan' | 'story' | 'chat'>;
  resynthesisMode?: 'gemini' | 'local';
  diffs?: AdjustmentDiffEntry[];
}

export interface MonthlyMetric {
  month: string; // 'Jan'..'Dec'
  monthIndex: number; // 1..12
  evidenceCount: number;
  energyScore: number; // 0..100
  frictionScore: number; // 0..100
  isSparse: boolean;
  highlight?: string;
}

export interface InsightClaim {
  id: string;
  evidence_ids: string[];
  status: ClaimStatus;
  thinEvidenceReason?: string;
  adjustmentNote?: string;
  previousClaim?: string;
}

export interface TurningPoint extends InsightClaim {
  month: string;
  title: string;
  summary: string;
  impact: 'win' | 'friction' | 'pivot';
}

export interface PatternSignal extends InsightClaim {
  category: 'energy' | 'drain' | 'win' | 'friction';
  title: string;
  detail: string;
}

export interface BlindSpot extends InsightClaim {
  statedGoal: string;
  actualBehavior: string;
  consequence: string;
}

export interface ThinEvidenceDisclosure {
  id: string;
  area: string;
  reason: string;
  missingMonths?: string[];
  evidence_ids: string[];
}

export interface YearAnalysis {
  generatedAt: string;
  isAiGenerated: boolean;
  executiveSynthesis: {
    headline: string;
    narrative: string;
    confidenceScore: number; // 0..100
    confidenceRationale: string;
    coverageSummary: string;
    evidence_ids: string[];
    status: ClaimStatus;
    thinEvidenceReason?: string;
    adjustmentNote?: string;
    previousClaim?: string;
  };
  monthlyTimeline: MonthlyMetric[];
  turningPoints: TurningPoint[];
  patterns: PatternSignal[];
  blindSpots: BlindSpot[];
  thinEvidenceDisclosures: ThinEvidenceDisclosure[];
}

export interface QuarterlyTheme extends InsightClaim {
  quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  theme: string;
  focus: string;
}

export interface ConcreteBet extends InsightClaim {
  title: string;
  metric: string;
  effort: 'low' | 'medium' | 'high';
  rationale: string;
}

export interface StopDoingItem extends InsightClaim {
  habit: string;
  whyStop: string;
}

export interface RiskMitigation extends InsightClaim {
  risk: string;
  mitigation: string;
}

export interface PlanAssumption extends InsightClaim {
  assumption: string;
  verificationCheck: string;
}

export interface NextYearPlan {
  generatedAt: string;
  isAiGenerated: boolean;
  capacityLevel: number; // 1 (Conservative) to 100 (Ambitious)
  capacitySummary: string;
  quarterlyThemes: QuarterlyTheme[];
  concreteBets: ConcreteBet[];
  stopDoing: StopDoingItem[];
  riskMitigations: RiskMitigation[];
  assumptions: PlanAssumption[];
}

export interface StorySlide {
  id: string;
  kicker: string;
  headline: string;
  body: string;
  keyStat?: string;
  evidence_ids: string[];
  status?: ClaimStatus;
  thinEvidenceReason?: string;
  adjustmentNote?: string;
  previousClaim?: string;
}

export interface ShareableStory {
  generatedAt: string;
  isAiGenerated: boolean;
  title: string;
  subtitle: string;
  audienceNote: string;
  slides: StorySlide[];
  includedChunkIds: string[];
  redactedChunkIds: string[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citedIds: string[];
  strippedCitationIds?: string[];
  groundingStatus?: ClaimStatus;
  thinEvidenceReason?: string;
  timestamp: string;
  isStreaming?: boolean;
  adjustmentId?: string;
  adjustmentNote?: string;
  previousClaim?: string;
}

export interface WorkspaceState {
  datasetId: DatasetId;
  datasetLabel: string;
  reviewYear: number;
  chunks: EvidenceChunk[];
  adjustments: AnalystAdjustment[];
  analysis: YearAnalysis | null;
  plan: NextYearPlan | null;
  story: ShareableStory | null;
  chatMessages: ChatMessage[];
}
