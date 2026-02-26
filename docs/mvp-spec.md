# Clinical Trial Breakdown — MVP Spec (v0.1)

_Last updated: 2026-02-25_

## 1) Objective
Build a clinician-facing product that transforms trial documents (PDF/DOI) into trustworthy, structured briefs in <2 minutes median, with citation grounding and transparent uncertainty handling.

## 2) Target Users (MVP)
- **Primary:** Residents, fellows, clinician-researchers
- **Secondary:** Practicing clinicians needing rapid literature digestion

## 3) Value Proposition
“Read a 40-page trial in 5 minutes, with structured evidence you can trust.”

## 4) MVP Scope

### In Scope
1. **Input**
   - PDF upload
   - DOI import (fetch full text/metadata where available)
2. **Extraction**
   - PICO fields
   - Trial design, sample size, follow-up
   - Primary/secondary endpoints with effect size + CI/p-values when present
   - Inclusion/exclusion highlights
3. **Quality/Risk Panel**
   - Randomization/blinding/dropout flags
   - Funding/conflicts extraction
   - Basic risk-of-bias checklist
4. **Clinical Relevance Summary**
   - “Applies to” / “May not apply to” statements
   - Strength-of-evidence score (rubric-driven)
5. **Output**
   - One-page clinician brief
   - Export as PDF + markdown
6. **Follow-up Q&A**
   - Question answering constrained to extracted source spans

### Out of Scope (MVP)
- Treatment recommendations
- Diagnostic guidance
- Autonomous care decisions
- EHR integration
- Multi-paper meta-analysis

## 5) Guardrails & Compliance (Day-1 requirements)
1. Prominent disclaimer: educational/research support only; not medical advice
2. Every key claim must map to at least one source citation/span
3. Unknown values represented as `uncertain` / `not_found` (never fabricated)
4. Audit log retained for extracted fields and provenance spans
5. No suppressed confidence warnings in exported outputs

## 6) UX Requirements

### Primary Flow
1. User uploads PDF or enters DOI
2. System processes in 30–90s target window
3. User sees tabbed report:
   - Overview
   - Endpoints & Stats
   - Bias/Quality
   - Applicability
4. User can ask follow-up questions (citation-grounded)
5. User exports one-page brief

### UX Acceptance Criteria
- Parsing/progress state visible within 2 seconds of submission
- Missing fields visually explicit (not silent blanks)
- Citation click reveals source snippet context
- Export includes disclaimer + generation timestamp + evidence score

## 7) Functional Requirements

### FR-1 Ingestion
- Accept PDF up to 50MB
- Accept DOI, resolve metadata (title, journal, year, DOI, authors)
- Persist normalized document object

### FR-2 Parsing and Sectioning
- Segment abstract, methods, results, discussion, appendix/tables
- Preserve source span coordinates for every extracted candidate field

### FR-3 Structured Extraction
- Emit JSON conforming to `docs/trial-schema.v0.json`
- Track extraction confidence per field
- Output `uncertain` when confidence below threshold or source absent

### FR-4 Endpoint Normalization
- Parse endpoint type (primary/secondary/safety)
- Normalize effect sizes and uncertainty intervals
- Keep verbatim evidence snippet + section source

### FR-5 Risk/Bias Module
- Flag randomization details, blinding, attrition/dropout, allocation concealment cues
- Capture funding source + conflict disclosures
- Compute preliminary bias summary with transparent rationale

### FR-6 Clinical Relevance
- Generate applicability statements tied to population criteria and exclusions
- Provide counter-applicability caveats (“less applicable when...”) with citations

### FR-7 Brief Generation
- One-page markdown canonical output
- PDF export generated from markdown template
- Include score, caveats, and explicit uncertainty sections

### FR-8 Grounded Q&A
- Answer only from extracted spans and indexed source text
- Refuse/abstain when unsupported by source evidence

## 8) Non-Functional Requirements
- **Latency:** median time-to-brief <2 minutes on benchmark set
- **Reliability:** 95% successful pipeline completion without manual intervention
- **Traceability:** 100% key claims citation-covered
- **Security baseline:** stored files scoped to workspace; no public by-default links
- **Observability:** per-run logs for parse/extract/score/export stages

## 9) Data Contracts
- Structured output schema: `docs/trial-schema.v0.json`
- Evidence score rubric: `docs/rubric.v0.md`

### Minimum Required Fields for “Complete MVP Brief”
- Trial metadata (title/year/journal/DOI)
- PICO core fields
- At least one primary endpoint with statistical framing
- Bias/quality summary
- Applicability section
- Disclaimer + citations

## 10) API Surface (MVP draft)
- `POST /api/v1/trials` → create job (`pdf` or `doi`)
- `GET /api/v1/trials/:id/status` → queued|processing|done|failed
- `GET /api/v1/trials/:id/result` → structured extraction payload
- `POST /api/v1/trials/:id/questions` → grounded QA
- `GET /api/v1/trials/:id/export.md`
- `GET /api/v1/trials/:id/export.pdf`

## 11) Evaluation Plan

### Benchmark Set
- Curate 25 canonical RCT papers (mixed specialties)
- Gold-label subset of fields for precision/recall checks

### Core Metrics (first 30 days)
- Median time-to-brief <2 minutes
- Field extraction accuracy >85% on benchmark schema
- Citation coverage = 100% for final brief claims
- WAU + repeat usage rate in alpha cohort

### Error Buckets
- Parse failure
- Wrong endpoint extraction
- Citation mismatch
- Overconfident unsupported claim
- Applicability overreach

## 12) 14-Day Delivery Plan
- **Days 1–2:** Lock schema + rubric + benchmark list
- **Days 3–5:** Ingestion/sectioning/extraction v1
- **Days 6–7:** Risk/bias module + confidence/missingness handling
- **Days 8–10:** App shell + tabbed report + export
- **Days 11–12:** Eval harness + hallucination audit + fixes
- **Days 13–14:** Alpha release to 10–20 users + feedback capture

## 13) Alpha Readiness Checklist
- [ ] End-to-end run works on 5 canonical RCTs
- [ ] All MVP brief claims source-linked
- [ ] Export template includes disclaimer and score rationale
- [ ] Error UI and uncertain states tested
- [ ] Initial runbook for failure triage documented

## 14) Open Decisions
1. Preferred hosting/runtime for alpha (local vs cloud)
2. Exact confidence threshold policy for `uncertain`
3. Whether DOI-only ingestion requires fallback to abstract-only mode
4. Team workspace and sharing scope for v0.2

## 15) Risks + Mitigations
- **Risk:** Hallucinated extraction under ambiguous tables  
  **Mitigation:** force citation validation + uncertain fallback
- **Risk:** Overstated clinical applicability  
  **Mitigation:** require explicit population/exclusion evidence links
- **Risk:** User misinterprets tool as medical advice  
  **Mitigation:** repeated disclaimer placement + no recommendation language
- **Risk:** Latency drift on large PDFs  
  **Mitigation:** staged parsing + async jobs + progress updates
