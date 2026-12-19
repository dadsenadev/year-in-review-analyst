import type {
  DatasetId,
  EvidenceChunk,
  NextYearPlan,
  ShareableStory,
  YearAnalysis,
} from '../types/review';
import { sanitizeShareableStory, validateNextYearPlan, validateYearAnalysis } from '../lib/evidenceValidation';

export interface SampleDatasetBundle {
  id: Exclude<DatasetId, 'custom'>;
  label: string;
  tagline: string;
  reviewYear: number;
  chunks: EvidenceChunk[];
  initialAnalysis: YearAnalysis;
  initialPlan: NextYearPlan;
  initialStory: ShareableStory;
  suggestedQuestions: string[];
}

const SOLO_CHUNKS: EvidenceChunk[] = [
  {
    id: 'ev-01',
    sourceFile: 'founder-journal-2026.md',
    sourceType: 'journal',
    timestamp: '2026-01-08',
    title: '2026 Annual Manifesto: Protect Deep Work Mornings',
    excerpt:
      'Top non-negotiable rule for 2026: zero meetings before 1:00 PM, ship public product updates weekly, and keep SaaS infrastructure burn under $600/month while reaching $12k MRR.',
    metadata: { format: 'markdown', sectionIndex: 1, mrrTargetUsd: 12000, infraCapUsd: 600, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-02',
    sourceFile: 'ship-log-commits.json',
    sourceType: 'commit',
    timestamp: '2026-01-24',
    title: 'v1.4 Billing & Usage Metering Release',
    excerpt:
      'Merged 34 commits across Stripe webhook metering and seat-based tiers. First 18 paying customers migrated without downtime; MRR crossed $4,200.',
    metadata: { format: 'json', entryIndex: 1, commitsMerged: 34, mrrUsd: 4200, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-03',
    sourceFile: 'founder-journal-2026.md',
    sourceType: 'journal',
    timestamp: '2026-02-19',
    title: 'Product Hunt Launch Stall & Churn Shock',
    excerpt:
      'Launch brought 1,400 signups in 48 hours, but 78% never finished onboarding because CSV import choked on malformed headers. Spent 11 straight nights manually fixing customer files.',
    metadata: { format: 'markdown', sectionIndex: 2, signups: 1400, onboardingDropoffPct: 78, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-04',
    sourceFile: 'operating-expenses-2026.csv',
    sourceType: 'expense',
    timestamp: '2026-02-27',
    title: 'Cloud & AI API Overrun ($1,840)',
    excerpt:
      'Category: Infrastructure · Amount: $1,840 · Note: Unbounded retry loops during launch spike tripled token and worker spend; exceeded $600 monthly cap by 3x.',
    metadata: { format: 'csv', rowNumber: 2, category: 'Infrastructure', amount: 1840, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-05',
    sourceFile: 'health-energy-notes.txt',
    sourceType: 'journal',
    timestamp: '2026-03-12',
    title: '[Private] Therapy Session — Runway Anxiety & Perfectionism',
    excerpt:
      'Discussed waking up at 4:30 AM checking Stripe dashboard and feeling personally defective after February churn. Agreed to step back from Twitter comparisons and cap workdays at 6:30 PM.',
    metadata: { format: 'txt', sectionIndex: 1, sensitivity: 'personal_health', missingDate: false },
    isPrivate: true,
  },
  {
    id: 'ev-06',
    sourceFile: 'calendar-export-2026.ics',
    sourceType: 'calendar',
    timestamp: '2026-03-22',
    title: 'Advisory & Coffee Chats (14 Morning Slots Booked)',
    excerpt:
      'Recurring 9:30 AM and 10:30 AM investor/founder intro calls across March. Average fragmented coding window shrank to 42 minutes before lunch.',
    metadata: { format: 'ics', entryIndex: 1, morningSlotsBooked: 14, avgFocusWindowMin: 42, missingDate: false },
    isPrivate: false,
  },
  // Note: April intentionally has 0 entries to demonstrate authentic Thin-Evidence Disclosure!
  {
    id: 'ev-07',
    sourceFile: 'founder-journal-2026.md',
    sourceType: 'journal',
    timestamp: '2026-05-09',
    title: 'Pricing Pivot: Killed $19 Starter Tier',
    excerpt:
      'Stopped supporting $19 self-serve plans that generated 81% of support tickets. Launched $149/mo Team Analytics tier with guided schema templates. Closed 6 annual contracts in 10 days.',
    metadata: { format: 'markdown', sectionIndex: 3, newTierPriceUsd: 149, annualContractsClosed: 6, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-08',
    sourceFile: 'calendar-export-2026.ics',
    sourceType: 'calendar',
    timestamp: '2026-05-26',
    title: 'Q2 Morning Calendar Audit (62% Booked Before Noon)',
    excerpt:
      'Calendar export shows 31 of 50 weekday mornings in May–June interrupted by ad-hoc demos, podcast pre-chats, and unpaid advisory calls despite January deep-work rule.',
    metadata: { format: 'ics', entryIndex: 2, morningsInterruptedPct: 62, interruptedMornings: 31, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-09',
    sourceFile: 'operating-expenses-2026.csv',
    sourceType: 'expense',
    timestamp: '2026-06-14',
    title: '[Private] Personal Tax Settlement & Emergency Reserve Draw',
    excerpt:
      'Category: Personal Finance · Amount: $9,400 · Note: Quarterly estimated tax bill forced temporary pause on founder salary draw for June.',
    metadata: { format: 'csv', rowNumber: 3, category: 'Personal Finance', amount: 9400, missingDate: false },
    isPrivate: true,
  },
  {
    id: 'ev-10',
    sourceFile: 'ship-log-commits.json',
    sourceType: 'commit',
    timestamp: '2026-06-28',
    title: 'Async Onboarding Queue & Interactive Validator',
    excerpt:
      'Rewrote onboarding pipeline with live client-side error highlighting. Activation rate jumped from 22% to 61% within two weeks; support ticket volume dropped 58%.',
    metadata: { format: 'json', entryIndex: 2, activationPct: 61, ticketReductionPct: 58, missingDate: false },
    isPrivate: false,
  },
  // Note: July & August intentionally have only 1 artifact each (thin/sparse months).
  {
    id: 'ev-11',
    sourceFile: 'founder-journal-2026.md',
    sourceType: 'journal',
    timestamp: '2026-07-18',
    title: 'Mid-Year Deep Focus Sprint in Lisbon',
    excerpt:
      'Blocked calendar completely for 14 days. Designed the entire V2 collaborative workspace architecture and felt genuine creative momentum for the first time since January.',
    metadata: { format: 'markdown', sectionIndex: 4, focusDays: 14, location: 'Lisbon', missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-12',
    sourceFile: 'ship-log-commits.json',
    sourceType: 'commit',
    timestamp: '2026-08-22',
    title: 'V2 Core Engine Sprint — 94 Commits in 3 Weeks',
    excerpt:
      'Built real-time diff engine, role permissions, and audit trails for V2. Logged 62-hour weeks across August with zero marketing posts published.',
    metadata: { format: 'json', entryIndex: 3, commitsMerged: 94, weeklyHours: 62, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-13',
    sourceFile: 'health-energy-notes.txt',
    sourceType: 'activity',
    timestamp: '2026-09-11',
    title: 'Sleep Deficit & Post-Sprint Exhaustion Log',
    excerpt:
      'Average sleep fell to 5.4 hrs/night across Aug 15–Sep 10. Missed 9 consecutive workouts and caught a 6-day flu immediately after pushing V2 release candidate.',
    metadata: { format: 'txt', sectionIndex: 2, avgSleepHours: 5.4, missedWorkouts: 9, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-14',
    sourceFile: 'founder-journal-2026.md',
    sourceType: 'journal',
    timestamp: '2026-09-24',
    title: '[Private] Co-Founder Advisor Equity Dispute Draft',
    excerpt:
      'Drafted email to terminate informal advisor agreement after missed intros and conflicting scope expectations. Kept strictly confidential pending legal review.',
    metadata: { format: 'markdown', sectionIndex: 5, sensitivity: 'legal_confidential', missingDate: false },
    isPrivate: true,
  },
  // Note: October intentionally has 0 entries to demonstrate authentic Thin-Evidence Disclosure!
  {
    id: 'ev-15',
    sourceFile: 'founder-journal-2026.md',
    sourceType: 'journal',
    timestamp: '2026-11-06',
    title: 'Distribution Breakthrough: Technical Teardown Series',
    excerpt:
      'Published two candid engineering teardowns on real customer data migrations. Drove 420 qualified trial signups, 11 Team tier conversions, and pushed MRR to $13,800 (beating $12k goal).',
    metadata: { format: 'markdown', sectionIndex: 6, qualifiedTrials: 420, teamConversions: 11, mrrUsd: 13800, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-16',
    sourceFile: 'operating-expenses-2026.csv',
    sourceType: 'expense',
    timestamp: '2026-11-29',
    title: 'Unit Economics Stabilized ($510/mo Infra Spend)',
    excerpt:
      'Category: Infrastructure · Amount: $510 · Note: Implemented prompt caching and batch queues; gross margin reached 91.4% at $13.8k MRR.',
    metadata: { format: 'csv', rowNumber: 4, category: 'Infrastructure', amount: 510, grossMarginPct: 91.4, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-17',
    sourceFile: 'calendar-export-2026.ics',
    sourceType: 'calendar',
    timestamp: '2026-12-04',
    title: '[Private] Annual Physical & Bloodwork Follow-Up',
    excerpt:
      'Doctor noted elevated cortisol and vitamin D deficiency after Q3 crunch; prescribed structured recovery blocks and consistent sleep schedule.',
    metadata: { format: 'ics', entryIndex: 3, classification: 'PRIVATE', sensitivity: 'medical', missingDate: false },
    isPrivate: true,
  },
  {
    id: 'ev-18',
    sourceFile: 'founder-journal-2026.md',
    sourceType: 'journal',
    timestamp: '2026-12-14',
    title: 'Year-End Reflection: Fewer Channels, Deeper Artifacts',
    excerpt:
      'Biggest surprise of 2026: two deeply researched technical posts outperformed 10 months of daily social threads. Ready to hire first part-time customer engineer in Q1 2027.',
    metadata: { format: 'markdown', sectionIndex: 7, missingDate: false },
    isPrivate: false,
  },
];

const SOLO_RAW_ANALYSIS: YearAnalysis = {
  generatedAt: '2026-12-18T12:00:00.000Z',
  isAiGenerated: false,
  executiveSynthesis: {
    headline: 'You beat your $12k MRR target through decisive pricing and technical writing—despite breaking your deep-work rule for half the year.',
    narrative:
      'Your 2026 records show a sharp two-act year. H1 was dominated by reactive firefighting after a brittle February launch and unguarded morning calendars. The real inflection arrived when you eliminated the $19 tier in May, rebuilt onboarding in June, and traded daily social chatter for deep technical teardowns in November—bringing MRR to $13,800 at 91.4% gross margin. However, Q3 V2 shipping exacted a measurable physical toll, and April and October contain zero logged evidence.',
    confidenceScore: 79,
    confidenceRationale:
      'Strong multi-source triangulation across 10 months (journal, calendar, expenses, commits), penalized by complete logging blackouts in April and October.',
    coverageSummary: '18 normalized records across 5 files covering 10 of 12 months (April and October unlogged).',
    evidence_ids: ['ev-01', 'ev-07', 'ev-10', 'ev-15', 'ev-16'],
    status: 'evidence_backed',
  },
  monthlyTimeline: [
    { month: 'Jan', monthIndex: 1, evidenceCount: 2, energyScore: 82, frictionScore: 22, isSparse: false, highlight: 'Goal manifesto & v1.4 metering release' },
    { month: 'Feb', monthIndex: 2, evidenceCount: 2, energyScore: 44, frictionScore: 86, isSparse: false, highlight: 'Launch churn & 3x infra overrun' },
    { month: 'Mar', monthIndex: 3, evidenceCount: 2, energyScore: 48, frictionScore: 74, isSparse: false, highlight: 'Morning calendar fragmentation' },
    { month: 'Apr', monthIndex: 4, evidenceCount: 0, energyScore: 0, frictionScore: 0, isSparse: true, highlight: 'No records logged' },
    { month: 'May', monthIndex: 5, evidenceCount: 2, energyScore: 76, frictionScore: 52, isSparse: false, highlight: 'Killed $19 tier; closed 6 annual plans' },
    { month: 'Jun', monthIndex: 6, evidenceCount: 2, energyScore: 71, frictionScore: 48, isSparse: false, highlight: 'Onboarding rewrite lifted activation to 61%' },
    { month: 'Jul', monthIndex: 7, evidenceCount: 1, energyScore: 88, frictionScore: 18, isSparse: true, highlight: 'Lisbon 14-day deep focus sprint' },
    { month: 'Aug', monthIndex: 8, evidenceCount: 1, energyScore: 68, frictionScore: 64, isSparse: true, highlight: '94 V2 commits in 3 weeks (62hr weeks)' },
    { month: 'Sep', monthIndex: 9, evidenceCount: 2, energyScore: 29, frictionScore: 89, isSparse: false, highlight: 'Sleep deficit (5.4 hrs) & post-sprint flu' },
    { month: 'Oct', monthIndex: 10, evidenceCount: 0, energyScore: 0, frictionScore: 0, isSparse: true, highlight: 'No records logged' },
    { month: 'Nov', monthIndex: 11, evidenceCount: 2, energyScore: 91, frictionScore: 24, isSparse: false, highlight: 'Teardowns drove $13.8k MRR & 91% margin' },
    { month: 'Dec', monthIndex: 12, evidenceCount: 2, energyScore: 78, frictionScore: 31, isSparse: false, highlight: 'Year-end synthesis & health reset' },
  ],
  turningPoints: [
    {
      id: 'tp-solo-1',
      month: 'February',
      title: 'Brittle Onboarding Turned Viral Traffic Into Support Debt',
      summary: '1,400 launch signups collided with fragile CSV parsing and unbounded API retries, causing 78% drop-off and a $1,840 infrastructure spike.',
      impact: 'friction',
      evidence_ids: ['ev-03', 'ev-04'],
      status: 'evidence_backed',
    },
    {
      id: 'tp-solo-2',
      month: 'May–June',
      title: 'Pricing Pruning & Onboarding Rewrite Unlocked Sustainable Growth',
      summary: 'Retiring the $19 tier eliminated 81% of ticket load, while the June validator raised activation from 22% to 61%.',
      impact: 'pivot',
      evidence_ids: ['ev-07', 'ev-10'],
      status: 'evidence_backed',
    },
    {
      id: 'tp-solo-3',
      month: 'August–September',
      title: 'Q3 V2 Crunch Triggered Measurable Burnout & Illness',
      summary: 'Shipping 94 V2 commits in 62-hour weeks dropped sleep to 5.4 hours/night, stalled marketing to zero, and ended in a 6-day flu.',
      impact: 'friction',
      evidence_ids: ['ev-12', 'ev-13'],
      status: 'evidence_backed',
    },
    {
      id: 'tp-solo-4',
      month: 'November',
      title: 'Long-Form Technical Teardowns Outperformed Daily Social Posting',
      summary: 'Two migration teardowns generated 420 qualified trials and pushed MRR to $13,800 while infra spend dropped back to $510/mo.',
      impact: 'win',
      evidence_ids: ['ev-15', 'ev-16', 'ev-18'],
      status: 'evidence_backed',
    },
  ],
  patterns: [
    {
      id: 'pt-solo-1',
      category: 'energy',
      title: 'Multi-Day Uninterrupted Architecture Blocks Drive Peak Output',
      detail: 'Your highest creative momentum and cleanest product breakthroughs occurred during calendar-locked sprints (Lisbon in July, onboarding rewrite in June).',
      evidence_ids: ['ev-10', 'ev-11'],
      status: 'evidence_backed',
    },
    {
      id: 'pt-solo-2',
      category: 'drain',
      title: 'Ad-Hoc Morning Calls & Low-Tier Support Eroded Maker Energy',
      detail: 'March and May–June calendar exports show morning coding windows compressed to 42 minutes while low-ACV users consumed most support capacity.',
      evidence_ids: ['ev-06', 'ev-07', 'ev-08'],
      status: 'evidence_backed',
    },
    {
      id: 'pt-solo-3',
      category: 'win',
      title: 'High-Depth Proof Artifacts Beat High-Frequency Promotion',
      detail: 'Two candid technical teardowns converted 11 Team accounts—more than ten months of lightweight social updates combined.',
      evidence_ids: ['ev-15', 'ev-18'],
      status: 'evidence_backed',
    },
    {
      id: 'pt-solo-4',
      category: 'friction',
      title: 'Heroic Sprints Create Downstream Recovery Blackouts',
      detail: 'Intense multi-week pushes (February launch rescue, August V2 crunch) consistently preceded physical crashes and unlogged recovery gaps.',
      evidence_ids: ['ev-03', 'ev-12', 'ev-13'],
      status: 'evidence_backed',
    },
  ],
  blindSpots: [
    {
      id: 'bs-solo-1',
      statedGoal: 'Zero meetings before 1:00 PM to protect morning deep work',
      actualBehavior: '62% of weekday mornings in Q2 (31 of 50) and 14 March morning slots were booked with demos, intros, and unpaid advisory chats.',
      consequence: 'Fragmented coding windows to ~42 minutes, delaying V2 until an unsustainable 62-hour-week August crunch.',
      evidence_ids: ['ev-01', 'ev-06', 'ev-08'],
      status: 'evidence_backed',
    },
    {
      id: 'bs-solo-2',
      statedGoal: 'Ship weekly public updates consistently all year',
      actualBehavior: 'Distribution went completely silent during heavy build cycles (August–September had zero posts) instead of documenting builds in progress.',
      consequence: 'Pipeline stalled during Q3, forcing a compressed Q4 revenue catch-up.',
      evidence_ids: ['ev-01', 'ev-12', 'ev-15'],
      status: 'evidence_backed',
    },
  ],
  thinEvidenceDisclosures: [
    {
      id: 'disc-solo-1',
      area: 'Missing Months: April & October 2026',
      reason: 'Zero journal, calendar, commit, or expense artifacts exist for April or October. Any trajectory claim across those two months is omitted rather than guessed.',
      missingMonths: ['Apr', 'Oct'],
      evidence_ids: [],
    },
    {
      id: 'disc-solo-2',
      area: 'Single-Artifact Months: July & August',
      reason: 'July and August each contain only one logged source record; energy and friction signals in those months rely on narrow self-reporting without calendar cross-checks.',
      missingMonths: ['Jul', 'Aug'],
      evidence_ids: ['ev-11', 'ev-12'],
    },
  ],
};

const SOLO_RAW_PLAN: NextYearPlan = {
  generatedAt: '2026-12-18T12:00:00.000Z',
  isAiGenerated: false,
  capacityLevel: 65,
  capacitySummary: 'Balanced Sustainable Pace — protects 20 hours/week of deep maker blocks while scaling one proven acquisition channel.',
  quarterlyThemes: [
    {
      id: 'qt-s1',
      quarter: 'Q1',
      theme: 'Calendar Firewall & First Support Hire',
      focus: 'Enforce automated afternoon-only scheduling links and onboard a part-time customer engineer to keep ticket load off founder mornings.',
      evidence_ids: ['ev-06', 'ev-08', 'ev-18'],
      status: 'evidence_backed',
    },
    {
      id: 'qt-s2',
      quarter: 'Q2',
      theme: 'Repeatable Technical Teardown Engine',
      focus: 'Publish one deep engineering teardown per month tied to real customer migration benchmarks rather than daily social posting.',
      evidence_ids: ['ev-15', 'ev-18'],
      status: 'evidence_backed',
    },
    {
      id: 'qt-s3',
      quarter: 'Q3',
      theme: 'Paced V2.5 Enterprise Hardening',
      focus: 'Ship collaborative workspace upgrades in capped 42-hour weeks with mandatory recovery weeks after every major release.',
      evidence_ids: ['ev-11', 'ev-12', 'ev-13'],
      status: 'evidence_backed',
    },
    {
      id: 'qt-s4',
      quarter: 'Q4',
      theme: 'Annual Contract Expansion & Unit-Cost Discipline',
      focus: 'Convert monthly Team accounts to annual plans while maintaining >90% gross margin and automated spend circuit breakers.',
      evidence_ids: ['ev-04', 'ev-07', 'ev-16'],
      status: 'evidence_backed',
    },
  ],
  concreteBets: [
    {
      id: 'bet-s1',
      title: 'Monthly Long-Form Technical Teardown Cadence (12 Posts/Year)',
      metric: '300+ qualified trials per teardown and $25k MRR by Q4',
      effort: 'medium',
      rationale: 'November proved two deep teardowns outperformed 10 months of daily social chatter.',
      evidence_ids: ['ev-15', 'ev-18'],
      status: 'evidence_backed',
    },
    {
      id: 'bet-s2',
      title: 'Part-Time Customer Engineer for Onboarding & Integrations',
      metric: 'Maintain >60% activation while cutting founder support hours below 3 hrs/wk',
      effort: 'medium',
      rationale: 'Rewriting onboarding and pruning low tiers already cut tickets 58%; offloading the remainder protects deep work.',
      evidence_ids: ['ev-07', 'ev-10', 'ev-18'],
      status: 'evidence_backed',
    },
    {
      id: 'bet-s3',
      title: 'Hard API & Cloud Spend Circuit Breakers',
      metric: 'Zero unbudgeted monthly infra spikes >15% above baseline',
      effort: 'low',
      rationale: 'Prevents a repeat of February’s 3x token/worker retry overrun.',
      evidence_ids: ['ev-04', 'ev-16'],
      status: 'evidence_backed',
    },
  ],
  stopDoing: [
    {
      id: 'stop-s1',
      habit: 'Booking ad-hoc demos or unpaid advisory calls before 1:00 PM',
      whyStop: 'Q2 calendar data showed morning meetings consumed 62% of deep work slots and forced late-night crunch.',
      evidence_ids: ['ev-01', 'ev-06', 'ev-08'],
      status: 'evidence_backed',
    },
    {
      id: 'stop-s2',
      habit: 'Launching new features without client-side input validation',
      whyStop: 'Malformed CSV uploads caused 78% onboarding abandonment in February.',
      evidence_ids: ['ev-03', 'ev-10'],
      status: 'evidence_backed',
    },
    {
      id: 'stop-s3',
      habit: 'Multi-week 60+ hour coding sprints without sleep guardrails',
      whyStop: 'August–September proved 5.4-hour sleep weeks end in multi-day illness and lost momentum.',
      evidence_ids: ['ev-12', 'ev-13'],
      status: 'evidence_backed',
    },
  ],
  riskMitigations: [
    {
      id: 'risk-s1',
      risk: 'Build cycles again silence marketing for 6–8 weeks',
      mitigation: 'Turn every sprint architecture doc into a pre-scheduled teardown draft before merging.',
      evidence_ids: ['ev-12', 'ev-15'],
      status: 'evidence_backed',
    },
    {
      id: 'risk-s2',
      risk: 'Blind periods return during busy quarters (like April & October)',
      mitigation: 'Automate a 10-minute Friday calendar + spend + energy snapshot so no month goes unlogged.',
      evidence_ids: ['ev-08', 'ev-13'],
      status: 'evidence_backed',
    },
  ],
  assumptions: [
    {
      id: 'assump-s1',
      assumption: 'Technical teardown conversion rate (~2.6% trial-to-Team) holds across 12 topics.',
      verificationCheck: 'Review trial-to-paid conversion after the first 3 Q1–Q2 posts.',
      evidence_ids: ['ev-15'],
      status: 'evidence_backed',
    },
    {
      id: 'assump-s2',
      assumption: 'Gross margin stays above 90% as V2 real-time features scale.',
      verificationCheck: 'Audit per-customer API and compute cost at the end of each month.',
      evidence_ids: ['ev-16'],
      status: 'evidence_backed',
    },
  ],
};

const SOLO_RAW_STORY: ShareableStory = {
  generatedAt: '2026-12-18T12:00:00.000Z',
  isAiGenerated: false,
  title: '2026 Solo Builder Retrospective: From Launch Debt to $13.8k MRR',
  subtitle: 'An evidence-backed public summary of what actually moved the needle this year.',
  audienceNote: 'Privacy-filtered for public readers, customers, and peers. Personal finance, therapy, medical, and confidential advisor notes are completely excluded.',
  includedChunkIds: [],
  redactedChunkIds: [],
  slides: [
    {
      id: 'slide-s1',
      kicker: 'Headline',
      headline: 'Crossed $13.8k MRR by Doing Fewer Things Much Deeper',
      body: 'We entered 2026 aiming for $12k MRR and disciplined unit economics. By year-end, revenue reached $13,800/month with 91.4% gross margins—not from viral hype, but from fixing onboarding fundamentals and publishing deeply technical customer teardowns.',
      keyStat: '$13.8k MRR · 91.4% Margin',
      evidence_ids: ['ev-01', 'ev-15', 'ev-16'],
    },
    {
      id: 'slide-s2',
      kicker: 'Hard Lesson',
      headline: 'Viral Traffic Without Resilient Onboarding Is Just Support Debt',
      body: 'February brought 1,400 launch signups in 48 hours, but fragile import handling caused 78% drop-off and a 3x infrastructure overrun. Rebuilding the onboarding validator in June lifted activation from 22% to 61% and cut support tickets by 58%.',
      keyStat: '22% → 61% Activation',
      evidence_ids: ['ev-03', 'ev-04', 'ev-10'],
    },
    {
      id: 'slide-s3',
      kicker: 'Strategic Pivot',
      headline: 'Retiring Our $19 Plan Freed Up the Product Roadmap',
      body: 'In May we sunset the $19 starter tier—which drove 81% of support volume—and focused on a $149/month Team tier with guided templates. Six annual contracts closed in the first ten days.',
      keyStat: '−58% Support Volume',
      evidence_ids: ['ev-07', 'ev-10'],
    },
    {
      id: 'slide-s4',
      kicker: 'What Worked Best',
      headline: 'Two Technical Teardowns Outperformed Ten Months of Daily Posting',
      body: 'In November we shared two candid engineering write-ups on real customer migrations. Those two artifacts drove 420 qualified trials and 11 Team conversions—proving our audience rewards depth over noise.',
      keyStat: '420 Qualified Trials',
      evidence_ids: ['ev-15', 'ev-18'],
    },
    {
      id: 'slide-s5',
      kicker: 'Looking to 2027',
      headline: 'Protected Maker Mornings, Sustainable Sprints, First Hire',
      body: 'Next year is built around three guardrails: enforcing afternoon-only meetings, shipping one technical teardown per month, and hiring our first part-time customer engineer to keep quality high without 62-hour crunch weeks.',
      keyStat: '2027 Focus: Depth + Pace',
      evidence_ids: ['ev-08', 'ev-13', 'ev-18'],
    },
  ],
};

// ---------------- ENGINEERING TEAM DATASET ----------------

const TEAM_CHUNKS: EvidenceChunk[] = [
  {
    id: 'ev-t01',
    sourceFile: 'sprint-retros-2026.md',
    sourceType: 'retrospective',
    timestamp: '2026-01-15',
    title: '2026 Engineering Charter: Zero Weekend Deploys & P99 < 250ms',
    excerpt:
      'Team agreed on three annual principles: no Friday afternoon production deploys, P99 checkout latency under 250ms, and 20% sprint allocation reserved for tech debt.',
    metadata: { format: 'markdown', sectionIndex: 1, p99TargetMs: 250, techDebtTargetPct: 20, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t02',
    sourceFile: 'incident-postmortems.json',
    sourceType: 'retrospective',
    timestamp: '2026-02-07',
    title: 'SEV-1 Checkout Monolith Connection Pool Exhaustion',
    excerpt:
      'Saturday 09:15 UTC outage lasted 74 minutes after a Friday 16:40 schema migration locked hot order tables. Root cause: missing canary rollback and Friday deploy bypass.',
    metadata: { format: 'json', entryIndex: 1, severity: 'SEV-1', outageMinutes: 74, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t03',
    sourceFile: 'velocity-metrics-2026.csv',
    sourceType: 'activity',
    timestamp: '2026-02-26',
    title: 'Q1 Sprint Velocity & Unplanned Work (43% Interrupts)',
    excerpt:
      'Sprint 4 metrics · Planned points: 52 · Completed: 31 · Unplanned incident/hotfix load: 43% · Tech debt allocation delivered: 4% (target 20%).',
    metadata: { format: 'csv', rowNumber: 2, plannedPoints: 52, completedPoints: 31, interruptPct: 43, missingDate: false },
    isPrivate: false,
  },
  // Note: March intentionally has 0 entries for Thin Evidence disclosure!
  {
    id: 'ev-t04',
    sourceFile: 'sprint-retros-2026.md',
    sourceType: 'retrospective',
    timestamp: '2026-04-12',
    title: 'Read-Replica Split & Queue Decoupling Completed',
    excerpt:
      'Separated analytics queries from primary Postgres cluster. Checkout P99 latency fell from 680ms to 190ms within 48 hours of rollout.',
    metadata: { format: 'markdown', sectionIndex: 2, p99BeforeMs: 680, p99AfterMs: 190, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t05',
    sourceFile: 'team-pulse-notes.txt',
    sourceType: 'journal',
    timestamp: '2026-04-28',
    title: '[Private] 1:1 Performance Improvement Plan — Backend Sr. Eng',
    excerpt:
      'Confidential HR/manager notes documenting missed design review milestones and agreed 60-day coaching checkpoints.',
    metadata: { format: 'txt', sectionIndex: 1, sensitivity: 'hr_confidential', missingDate: false },
    isPrivate: true,
  },
  {
    id: 'ev-t06',
    sourceFile: 'oncall-calendar-2026.ics',
    sourceType: 'calendar',
    timestamp: '2026-05-16',
    title: 'Friday Production Hotfixes Triggered 4 Consecutive Weekend Pages',
    excerpt:
      'On-call calendar shows 4 of 5 May weekends disrupted by Friday release regressions despite the January "zero Friday deploys" charter.',
    metadata: { format: 'ics', entryIndex: 1, weekendPages: 4, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t07',
    sourceFile: 'velocity-metrics-2026.csv',
    sourceType: 'activity',
    timestamp: '2026-06-19',
    title: 'PR Review Cycle Time Spiked to 41 Hours',
    excerpt:
      'Median PR wait time climbed from 9 hours in Q1 to 41 hours in June as 2 staff engineers became sole code owners for 78% of core repositories.',
    metadata: { format: 'csv', rowNumber: 3, prWaitHours: 41, ownerConcentrationPct: 78, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t08',
    sourceFile: 'team-pulse-notes.txt',
    sourceType: 'journal',
    timestamp: '2026-06-25',
    title: '[Private] Compensation Band Adjustment & Retention Risk Memo',
    excerpt:
      'Confidential salary market benchmarking for two senior platform engineers receiving external offers; approved Q3 equity refresh.',
    metadata: { format: 'txt', sectionIndex: 2, sensitivity: 'compensation_confidential', missingDate: false },
    isPrivate: true,
  },
  // Note: July intentionally has 0 entries for Thin Evidence disclosure!
  {
    id: 'ev-t09',
    sourceFile: 'sprint-retros-2026.md',
    sourceType: 'retrospective',
    timestamp: '2026-08-14',
    title: 'Three New Hires Onboarded — Documentation Gap Exposed',
    excerpt:
      'Onboarding 3 new engineers took 5 weeks to reach first production PR because local environment setup depended on undocumented Slack threads.',
    metadata: { format: 'markdown', sectionIndex: 3, newHires: 3, timeToFirstPrWeeks: 5, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t10',
    sourceFile: 'oncall-calendar-2026.ics',
    sourceType: 'calendar',
    timestamp: '2026-08-29',
    title: 'Meeting Creep: 19 Hours/Week of Status Syncs per Engineer',
    excerpt:
      'Calendar audit across the 9-person team revealed 19 hours/week spent in recurring cross-squad status syncs, leaving only 2 uninterrupted afternoons.',
    metadata: { format: 'ics', entryIndex: 2, syncHoursPerWeek: 19, teamSize: 9, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t11',
    sourceFile: 'team-pulse-notes.txt',
    sourceType: 'journal',
    timestamp: '2026-09-18',
    title: '[Private] Individual Medical Burnout Leave Coordination',
    excerpt:
      'Arranged 3 weeks of paid medical recovery leave for primary on-call lead following Q2–Q3 pager fatigue. Reassigned rotation privately.',
    metadata: { format: 'txt', sectionIndex: 3, sensitivity: 'medical_hr', missingDate: false },
    isPrivate: true,
  },
  {
    id: 'ev-t12',
    sourceFile: 'incident-postmortems.json',
    sourceType: 'retrospective',
    timestamp: '2026-09-27',
    title: 'CI Deploy Freeze Policy Enforced in GitHub Actions',
    excerpt:
      'Replaced honor-system deploy rule with automated Friday 12:00 PM CI deploy lock plus mandatory staging canary soak. Weekend pages dropped from 4/mo to 0.',
    metadata: { format: 'json', entryIndex: 2, weekendPagesAfter: 0, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t13',
    sourceFile: 'velocity-metrics-2026.csv',
    sourceType: 'activity',
    timestamp: '2026-10-21',
    title: 'CODEOWNERS Decentralization Cut PR Wait to 6.5 Hours',
    excerpt:
      'Expanded repository ownership to 6 engineers with automated preview environments. Median PR cycle time fell from 41 hours to 6.5 hours; deploy frequency doubled.',
    metadata: { format: 'csv', rowNumber: 4, prWaitHours: 6.5, repoOwners: 6, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t14',
    sourceFile: 'incident-postmortems.json',
    sourceType: 'retrospective',
    timestamp: '2026-11-11',
    title: '[Private] Confidential Pen-Test Findings & Vendor Remediation',
    excerpt:
      'Third-party security audit flagged overly permissive staging IAM role; patched within 18 hours. Report restricted under NDA.',
    metadata: { format: 'json', entryIndex: 3, remediationHours: 18, sensitivity: 'security_nda', missingDate: false },
    isPrivate: true,
  },
  {
    id: 'ev-t15',
    sourceFile: 'sprint-retros-2026.md',
    sourceType: 'retrospective',
    timestamp: '2026-11-24',
    title: 'Black Friday Peak Traffic: 99.99% Uptime & 172ms P99',
    excerpt:
      'Handled 3.4x peak order throughput with zero SEV-1/SEV-2 incidents and 172ms P99 latency—beating the annual 250ms reliability goal.',
    metadata: { format: 'markdown', sectionIndex: 4, uptimePct: 99.99, p99LatencyMs: 172, trafficMultiplier: 3.4, missingDate: false },
    isPrivate: false,
  },
  {
    id: 'ev-t16',
    sourceFile: 'sprint-retros-2026.md',
    sourceType: 'retrospective',
    timestamp: '2026-12-10',
    title: 'Q4 Retro: Automation Beat Honor Systems Every Time',
    excerpt:
      'Team consensus: our biggest cultural wins (zero weekend pages, fast PR reviews) only stuck once encoded into CI/CODEOWNERS tooling instead of verbal agreements.',
    metadata: { format: 'markdown', sectionIndex: 5, missingDate: false },
    isPrivate: false,
  },
];

const TEAM_RAW_ANALYSIS: YearAnalysis = {
  generatedAt: '2026-12-18T12:00:00.000Z',
  isAiGenerated: false,
  executiveSynthesis: {
    headline: 'Your engineering team hit 99.99% Black Friday uptime—but cultural rules only worked once enforced in CI automation.',
    narrative:
      'Across 2026, your team transformed reliability from a brittle 680ms monolith with 43% interrupt load into a resilient 172ms P99 platform that sailed through 3.4x Black Friday traffic. The turning point was recognizing that honor-system agreements ("no Friday deploys", "20% tech debt") failed under deadline pressure until encoded into GitHub Actions deploy freezes and decentralized CODEOWNERS in Q3–Q4. March and July have zero logged artifacts and are flagged as evidence gaps.',
    confidenceScore: 81,
    confidenceRationale:
      'Strong quantitative grounding from incident postmortems, velocity CSVs, and calendar exports across 10 months; reduced slightly by missing March and July logs.',
    coverageSummary: '16 normalized records across 5 files covering 10 of 12 months (March and July unlogged).',
    evidence_ids: ['ev-t01', 'ev-t04', 'ev-t12', 'ev-t13', 'ev-t15', 'ev-t16'],
    status: 'evidence_backed',
  },
  monthlyTimeline: [
    { month: 'Jan', monthIndex: 1, evidenceCount: 1, energyScore: 76, frictionScore: 28, isSparse: true, highlight: '2026 Charter established' },
    { month: 'Feb', monthIndex: 2, evidenceCount: 2, energyScore: 34, frictionScore: 91, isSparse: false, highlight: '74m SEV-1 outage & 43% interrupt load' },
    { month: 'Mar', monthIndex: 3, evidenceCount: 0, energyScore: 0, frictionScore: 0, isSparse: true, highlight: 'No records logged' },
    { month: 'Apr', monthIndex: 4, evidenceCount: 2, energyScore: 78, frictionScore: 38, isSparse: false, highlight: 'Read-replica split cut P99 to 190ms' },
    { month: 'May', monthIndex: 5, evidenceCount: 1, energyScore: 42, frictionScore: 82, isSparse: true, highlight: '4 weekend pages from Friday hotfixes' },
    { month: 'Jun', monthIndex: 6, evidenceCount: 2, energyScore: 46, frictionScore: 79, isSparse: false, highlight: 'PR review wait spiked to 41 hours' },
    { month: 'Jul', monthIndex: 7, evidenceCount: 0, energyScore: 0, frictionScore: 0, isSparse: true, highlight: 'No records logged' },
    { month: 'Aug', monthIndex: 8, evidenceCount: 2, energyScore: 54, frictionScore: 68, isSparse: false, highlight: '3 hires slowed by docs + 19h/wk meetings' },
    { month: 'Sep', monthIndex: 9, evidenceCount: 2, energyScore: 72, frictionScore: 52, isSparse: false, highlight: 'Automated Friday CI deploy lock shipped' },
    { month: 'Oct', monthIndex: 10, evidenceCount: 1, energyScore: 86, frictionScore: 26, isSparse: true, highlight: 'PR cycle time cut from 41h to 6.5h' },
    { month: 'Nov', monthIndex: 11, evidenceCount: 2, energyScore: 94, frictionScore: 18, isSparse: false, highlight: 'Black Friday 99.99% uptime at 172ms P99' },
    { month: 'Dec', monthIndex: 12, evidenceCount: 1, energyScore: 84, frictionScore: 21, isSparse: true, highlight: 'Q4 retro codified tooling-first norms' },
  ],
  turningPoints: [
    {
      id: 'tp-team-1',
      month: 'February',
      title: 'Friday Migration Triggered 74-Minute SEV-1 Checkout Outage',
      summary: 'A Friday 16:40 schema migration locked order tables and drove unplanned interrupt work to 43% of sprint capacity.',
      impact: 'friction',
      evidence_ids: ['ev-t02', 'ev-t03'],
      status: 'evidence_backed',
    },
    {
      id: 'tp-team-2',
      month: 'April',
      title: 'Read-Replica Architecture Cut P99 Latency by 72%',
      summary: 'Decoupling analytics workloads from primary Postgres reduced checkout P99 from 680ms to 190ms in 48 hours.',
      impact: 'win',
      evidence_ids: ['ev-t04'],
      status: 'evidence_backed',
    },
    {
      id: 'tp-team-3',
      month: 'September–October',
      title: 'CI Deploy Freeze & Decentralized CODEOWNERS Eliminated Bottlenecks',
      summary: 'Automating the Friday noon lock dropped weekend pages to zero, while broadening repo ownership slashed PR wait times from 41 hours to 6.5 hours.',
      impact: 'pivot',
      evidence_ids: ['ev-t07', 'ev-t12', 'ev-t13'],
      status: 'evidence_backed',
    },
    {
      id: 'tp-team-4',
      month: 'November',
      title: 'Zero-Incident Black Friday at 3.4x Peak Load',
      summary: 'Sustained 99.99% uptime and 172ms P99 latency during peak holiday commerce without emergency weekend heroics.',
      impact: 'win',
      evidence_ids: ['ev-t15'],
      status: 'evidence_backed',
    },
  ],
  patterns: [
    {
      id: 'pt-team-1',
      category: 'win',
      title: 'Tooling Guardrails Outperform Verbal Engineering Agreements',
      detail: 'Both deploy safety and code review velocity only improved after moving from handbook expectations to automated CI locks and CODEOWNERS.',
      evidence_ids: ['ev-t12', 'ev-t13', 'ev-t16'],
      status: 'evidence_backed',
    },
    {
      id: 'pt-team-2',
      category: 'drain',
      title: 'Concentrated Code Ownership & Sync Overload Stalled Flow',
      detail: 'Two staff engineers bottlenecked 78% of core PRs while recurring cross-squad syncs consumed 19 hours/week per engineer.',
      evidence_ids: ['ev-t07', 'ev-t10'],
      status: 'evidence_backed',
    },
  ],
  blindSpots: [
    {
      id: 'bs-team-1',
      statedGoal: 'Zero Friday afternoon production deploys to protect on-call sustainability',
      actualBehavior: 'Both February’s SEV-1 and four consecutive May weekend outages stemmed from Friday hotfixes bypassing the verbal agreement.',
      consequence: 'Severe on-call fatigue through Q2–Q3 until CI enforcement removed human bypasses in September.',
      evidence_ids: ['ev-t01', 'ev-t02', 'ev-t06', 'ev-t12'],
      status: 'evidence_backed',
    },
    {
      id: 'bs-team-2',
      statedGoal: 'Reserve 20% of sprint capacity for tech debt and developer experience',
      actualBehavior: 'Q1 delivered only 4% tech debt work, and undocumented setup forced 3 August hires to wait 5 weeks for their first production PR.',
      consequence: 'Hiring expansion temporarily reduced net velocity instead of increasing it.',
      evidence_ids: ['ev-t01', 'ev-t03', 'ev-t09'],
      status: 'evidence_backed',
    },
  ],
  thinEvidenceDisclosures: [
    {
      id: 'disc-team-1',
      area: 'Missing Months: March & July 2026',
      reason: 'No sprint retros, velocity CSVs, or incident postmortems were uploaded for March or July; those months remain uninterpolated.',
      missingMonths: ['Mar', 'Jul'],
      evidence_ids: [],
    },
    {
      id: 'disc-team-2',
      area: 'Thin Single-Artifact Months: Jan, May, Oct & Dec',
      reason: 'January, May, October, and December each contain only one uploaded artifact; conclusions for those months rely on single-source evidence without cross-file triangulation.',
      missingMonths: ['Jan', 'May', 'Oct', 'Dec'],
      evidence_ids: ['ev-t01', 'ev-t06', 'ev-t13', 'ev-t16'],
    },
  ],
};

const TEAM_RAW_PLAN: NextYearPlan = {
  generatedAt: '2026-12-18T12:00:00.000Z',
  isAiGenerated: false,
  capacityLevel: 70,
  capacitySummary: 'High-Leverage Engineering Pace — locks in reliability gains while reclaiming 8+ hours/week of meeting and onboarding friction.',
  quarterlyThemes: [
    {
      id: 'qt-t1',
      quarter: 'Q1',
      theme: 'One-Command Dev Environments & Sync Diet',
      focus: 'Cut recurring status syncs from 19h to <8h/week and automate dev bootstrap so new hires ship on Day 3 instead of Week 5.',
      evidence_ids: ['ev-t09', 'ev-t10'],
      status: 'evidence_backed',
    },
    {
      id: 'qt-t2',
      quarter: 'Q2',
      theme: 'Automated Tech Debt Budgeting',
      focus: 'Dedicate one protected maintenance sprint per quarter so the 20% tech-debt target is structural rather than aspirational.',
      evidence_ids: ['ev-t01', 'ev-t03'],
      status: 'evidence_backed',
    },
    {
      id: 'qt-t3',
      quarter: 'Q3',
      theme: 'Canary Rollouts Across All Tier-1 Services',
      focus: 'Extend automated staging canary soak and instant rollback checks beyond checkout to all billing and auth services.',
      evidence_ids: ['ev-t02', 'ev-t12', 'ev-t15'],
      status: 'evidence_backed',
    },
    {
      id: 'qt-t4',
      quarter: 'Q4',
      theme: 'Peak-Load Chaos Drills & Ownership Rotation',
      focus: 'Run quarterly synthetic 4x load tests and rotate CODEOWNERS pairings to prevent single-point review bottlenecks.',
      evidence_ids: ['ev-t07', 'ev-t13', 'ev-t15'],
      status: 'evidence_backed',
    },
  ],
  concreteBets: [
    {
      id: 'bet-t1',
      title: 'Zero-Touch Devcontainer & Onboarding Runbook',
      metric: 'Time-to-first-PR reduced from 5 weeks to <= 3 days',
      effort: 'low',
      rationale: 'August hiring showed undocumented local setup cost 15 engineer-weeks of ramp.',
      evidence_ids: ['ev-t09'],
      status: 'evidence_backed',
    },
    {
      id: 'bet-t2',
      title: 'Async Status Digests Replacing Cross-Squad Syncs',
      metric: 'Reclaim 10+ hours/week per engineer for uninterrupted build blocks',
      effort: 'low',
      rationale: 'August calendar audit exposed 19h/week in recurring status meetings.',
      evidence_ids: ['ev-t10'],
      status: 'evidence_backed',
    },
  ],
  stopDoing: [
    {
      id: 'stop-t1',
      habit: 'Relying on verbal team norms without CI or workflow enforcement',
      whyStop: 'Honor-system Friday deploy bans failed five times before GitHub Actions enforced the freeze.',
      evidence_ids: ['ev-t02', 'ev-t06', 'ev-t12', 'ev-t16'],
      status: 'evidence_backed',
    },
    {
      id: 'stop-t2',
      habit: 'Concentrating repository approval rights in two staff engineers',
      whyStop: 'Bottlenecked PR wait times at 41 hours until ownership expanded to 6 engineers.',
      evidence_ids: ['ev-t07', 'ev-t13'],
      status: 'evidence_backed',
    },
  ],
  riskMitigations: [
    {
      id: 'risk-t1',
      risk: 'Unplanned incidents again crowd out tech debt allocation',
      mitigation: 'Track interrupt ratio weekly and automatically pause feature intake if unplanned load exceeds 20%.',
      evidence_ids: ['ev-t03', 'ev-t16'],
      status: 'evidence_backed',
    },
  ],
  assumptions: [
    {
      id: 'assump-t1',
      assumption: '6.5-hour PR review SLA holds as headcount grows by 4 engineers in 2027.',
      verificationCheck: 'Review weekly p50/p90 PR cycle time in every sprint retro.',
      evidence_ids: ['ev-t13'],
      status: 'evidence_backed',
    },
  ],
};

const TEAM_RAW_STORY: ShareableStory = {
  generatedAt: '2026-12-18T12:00:00.000Z',
  isAiGenerated: false,
  title: '2026 Platform Engineering Year-in-Review: Built for 99.99% Uptime',
  subtitle: 'How automated guardrails cut latency 72%, slashed PR wait times 84%, and delivered a zero-incident Black Friday.',
  audienceNote: 'Privacy-filtered for company all-hands and external engineering blog. HR/1:1 notes, compensation memos, medical leave, and NDA security audit items are strictly excluded.',
  includedChunkIds: [],
  redactedChunkIds: [],
  slides: [
    {
      id: 'slide-t1',
      kicker: 'Platform Milestone',
      headline: '99.99% Uptime & 172ms P99 Through 3.4x Peak Black Friday Load',
      body: 'Starting the year with 680ms checkout latency and a major Q1 incident, our engineering team systematically decoupled read replicas and hardened deployment pipelines—delivering zero SEV-1/SEV-2 incidents during our biggest traffic week ever.',
      keyStat: '99.99% Uptime · 172ms P99',
      evidence_ids: ['ev-t04', 'ev-t15'],
    },
    {
      id: 'slide-t2',
      kicker: 'Engineering Culture',
      headline: 'Automation Beat Honor Systems Every Single Time',
      body: 'After Friday hotfixes triggered repeated weekend pages in H1, we codified a Friday noon CI deploy lock and staging canary soak in September. Weekend pages dropped from 4 per month to zero.',
      keyStat: '4 → 0 Weekend Pages',
      evidence_ids: ['ev-t06', 'ev-t12', 'ev-t16'],
    },
    {
      id: 'slide-t3',
      kicker: 'Developer Velocity',
      headline: 'Decentralized Ownership Cut PR Review Wait by 84%',
      body: 'Expanding CODEOWNERS from 2 bottlenecks to 6 repository stewards—paired with automated preview environments—brought median PR wait time down from 41 hours to 6.5 hours and doubled deploy frequency.',
      keyStat: '41h → 6.5h PR Cycle',
      evidence_ids: ['ev-t07', 'ev-t13'],
    },
    {
      id: 'slide-t4',
      kicker: '2027 Priorities',
      headline: 'Reclaiming Deep Engineering Time & Day-3 Onboarding',
      body: 'Next year we are tackling our remaining friction points: trimming recurring status meetings from 19h/week, shipping one-command dev environments for new hires, and protecting 20% structural maintenance capacity.',
      keyStat: '2027 Goal: Flow + Reliability',
      evidence_ids: ['ev-t09', 'ev-t10', 'ev-t16'],
    },
  ],
};

export const DEFAULT_DATASET_ID: Exclude<DatasetId, 'custom'> = 'solo-builder';

export const SAMPLE_DATASETS: Record<Exclude<DatasetId, 'custom'>, SampleDatasetBundle> = {
  'solo-builder': {
    id: 'solo-builder',
    label: 'Solo Builder / Founder (2026)',
    tagline: 'Bootstrapped SaaS founder · 18 artifacts across journal, calendar, expenses, commits & energy logs',
    reviewYear: 2026,
    chunks: SOLO_CHUNKS,
    initialAnalysis: validateYearAnalysis(SOLO_RAW_ANALYSIS, SOLO_CHUNKS).analysis,
    initialPlan: validateNextYearPlan(SOLO_RAW_PLAN, SOLO_CHUNKS),
    initialStory: sanitizeShareableStory(SOLO_RAW_STORY, SOLO_CHUNKS),
    suggestedQuestions: [
      'Which months drained me most, and why?',
      'Where did my actual calendar contradict my January goals?',
      'What single decision produced the highest leverage this year?',
      'Which parts of my year lack enough evidence to judge fairly?',
    ],
  },
  'engineering-team': {
    id: 'engineering-team',
    label: 'Engineering Team (2026)',
    tagline: '9-person platform squad · 16 artifacts across retros, postmortems, on-call ICS & velocity CSVs',
    reviewYear: 2026,
    chunks: TEAM_CHUNKS,
    initialAnalysis: validateYearAnalysis(TEAM_RAW_ANALYSIS, TEAM_CHUNKS).analysis,
    initialPlan: validateNextYearPlan(TEAM_RAW_PLAN, TEAM_CHUNKS),
    initialStory: sanitizeShareableStory(TEAM_RAW_STORY, TEAM_CHUNKS),
    suggestedQuestions: [
      'What caused our weekend on-call spikes, and what finally fixed them?',
      'Where did our team charter contradict our actual sprint behavior?',
      'Why did onboarding new hires slow us down in Q3?',
      'Which months are missing telemetry in our review?',
    ],
  },
};
