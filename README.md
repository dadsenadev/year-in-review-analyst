# Year-in-Review Analyst — Solo Builder / Founder Edition

A client-side, evidence-backed GenAI assistant built for the **PromptWars (Build with AI)** Warm-up Challenge. It turns a founder's scattered yearly artifacts—journal notes, calendar exports, runway/expense CSVs, product sprint logs, and investor updates—into an honest, non-flattering reflection, an interactive **Challenge & Reshape** loop, a realistic next-year execution plan, and a privacy-filtered shareable story.

## Chosen Vertical & Persona
- **Vertical:** Solo Builder / Startup Founder
- **Persona:** Early-stage technical founder balancing product shipping, customer discovery, fundraising/sales, finances, and personal energy.
- **Core Tension Modeled:** Distinguishing *high-leverage building* from *busywork/burnout*, catching contradictions between stated goals and actual calendar/commit logs, and protecting sensitive founder data (burn rate, personal journal entries, client revenue) when generating a public year-in-review story.

## Approach & Logic
1. **Normalized Evidence Layer (`EvidenceChunk`):**
   - CSV, JSON, ICS, Markdown, and TXT artifacts are parsed client-side into uniform chunks with `id`, `sourceType`, `timestamp`, `title`, `excerpt`, and `isPrivate`.
   - Built-in **Solo Founder Sample Year** includes intentional gaps (sparse months) and sensitive entries (marked `isPrivate: true`) so evaluators can test thin-evidence disclosure and privacy redaction in one click.
2. **Evidence-Grounded Synthesis & Verification:**
   - Gemini (`@google/genai`, `gemini-2.5-flash`) analyzes chunks using structured JSON outputs.
   - A client-side grounding verifier checks every generated insight's `evidenceIds` against the live store. Claims lacking valid citations are downgraded to **Thin Evidence** instead of hallucinating.
3. **Interactive "Challenge & Reshape" Loop:**
   - Founders can contest any conclusion (e.g., *"August wasn't low output—I paused shipping for 18 customer discovery calls; re-weight it as validation effort"*).
   - Overrides persist as `AnalystAdjustment` records, trigger re-synthesis of affected summaries/plans/stories, and display an **Adjusted by You** badge with what changed.
4. **Hard Privacy Exclusion (Zero-Leak Design):**
   - Any `EvidenceChunk` marked `isPrivate` (e.g., mental health notes, bank balances, unannounced pivots) is filtered out **before** building the Gemini prompt for the Shareable Story, **before** rendering cards, and **before** Markdown/HTML export.
   - A **Privacy Audit Banner** displays total, included, and redacted counts with a verification toggle.

## How It Works (5 Connected Workflows)
1. **Sources & Privacy:** Drag-and-drop file upload or 1-click *Load Solo Founder Demo*, with per-file/entry Private toggles.
2. **Year Overview:** Executive summary, confidence score, monthly energy vs. shipping timeline (Recharts), blind spots, thin-evidence warnings, and clickable `evidence_ids` opening the source **Evidence Drawer**.
3. **Ask & Challenge:** Grounded streaming Q&A plus **Challenge / Reshape** controls that mutate state and update downstream tabs.
4. **Next-Year Plan:** Editable quarterly themes, concrete bets, stop-doing items, risk mitigations, capacity slider, and Markdown/JSON export.
5. **Shareable Story:** Slide/card preview + copyable Markdown/HTML export with strict `isPrivate` redaction and audit verification.

## Tech Stack
- React + Vite + TypeScript + Tailwind CSS
- `@google/genai` SDK (`gemini-2.5-flash` with structured JSON schemas + streaming chat)
- Recharts & `lucide-react`
- Browser-only `localStorage` persistence (zero backend required)
- Vitest for automated unit & guardrail tests

## Setup & Testing
```bash
npm install
cp .env.example .env # Add GEMINI_API_KEY
npm run dev          # Start locally
npm run test         # Run parser, grounding, override & privacy tests
