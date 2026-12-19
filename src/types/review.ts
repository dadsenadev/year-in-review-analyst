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

export interface EvidenceChunk {
  id: string;
  sourceFile: string;
  sourceType: SourceType;
  timestamp: string; // ISO YYYY-MM-DD or YYYY-MM-DDTHH:mm
  title: string;
  excerpt: string;
  isPrivate: boolean;
  tags?: string[];
}

export interface AnalystAdjustment {
  id: string;
  targetId: string;
  targetTitle: string;
  targetSection: 'turning_point' | 'pattern' | 'blind_spot' | 'synthesis' | 'chat' | 'plan';
  originalClaim: string;
  userOverride: string;
  rationale: string;
  createdAt: string;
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

export interface TurningPoint {
  id: string;
  month: string;
  title: string;
  summary: string;
  impact: 'win' | 'friction' | 'pivot';
  evidence_ids: string[];
  status: ClaimStatus;
  adjustmentNote?: string;
}

export interface PatternSignal {
  id: string;
  category: 'energy' | 'drain' | 'win' | 'friction';
  title: string;
  detail: string;
  evidence_ids: string[];
  status: ClaimStatus;
  adjustmentNote?: string;
}

export interface BlindSpot {
  id: string;
  statedGoal: string;
  actualBehavior: string;
  consequence: string;
  evidence_ids: string[];
  status: ClaimStatus;
  adjustmentNote?: string;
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
    adjustmentNote?: string;
  };
  monthlyTimeline: MonthlyMetric[];
  turningPoints: TurningPoint[];
  patterns: PatternSignal[];
  blindSpots: BlindSpot[];
  thinEvidenceDisclosures: ThinEvidenceDisclosure[];
}

export interface QuarterlyTheme {
  id: string;
  quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  theme: string;
  focus: string;
  evidence_ids: string[];
  status: ClaimStatus;
}

export interface ConcreteBet {
  id: string;
  title: string;
  metric: string;
  effort: 'low' | 'medium' | 'high';
  rationale: string;
  evidence_ids: string[];
  status: ClaimStatus;
}

export interface StopDoingItem {
  id: string;
  habit: string;
  whyStop: string;
  evidence_ids: string[];
  status: ClaimStatus;
}

export interface RiskMitigation {
  id: string;
  risk: string;
  mitigation: string;
  evidence_ids: string[];
  status: ClaimStatus;
}

export interface PlanAssumption {
  id: string;
  assumption: string;
  verificationCheck: string;
  evidence_ids: string[];
  status: ClaimStatus;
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
  timestamp: string;
  isStreaming?: boolean;
  adjustmentId?: string;
  adjustmentNote?: string;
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
