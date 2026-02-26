```text
████████╗██████╗ ██╗ █████╗ ██╗      █████╗ ██████╗  ██████╗
╚══██╔══╝██╔══██╗██║██╔══██╗██║     ██╔══██╗██╔══██╗██╔════╝
   ██║   ██████╔╝██║███████║██║     ███████║██████╔╝██║
   ██║   ██╔══██╗██║██╔══██║██║     ██╔══██║██╔══██╗██║
   ██║   ██║  ██║██║██║  ██║███████╗██║  ██║██║  ██║╚██████╗
   ╚═╝   ╚═╝  ╚═╝╚═╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝
```

**TrialArc** is a citation-grounded clinical trial extraction engine that turns PDFs/DOIs into structured evidence briefs.

---

## Why TrialArc

- Fast trial ingestion (PDF + DOI)
- Deterministic extraction with schema guards
- Citation-linked outputs
- API + agent-friendly CLI (`ctb`)

---

## Current capabilities

- PDF upload + DOI ingestion (`Crossref + OpenAlex` fallback)
- Structured extraction:
  - PICO
  - trial design (sample size, follow-up, etc.)
  - endpoints + stats (effect, CI, p-value)
  - bias/risk cues
  - applicability summaries
- Schema validation gate (AJV)
- Markdown + PDF brief export
- Grounded Q&A endpoint
- Browser UI + CLI

---

## Quick start

```bash
cd attention-lab/clinical-trial-breakdown
npm install
npm run dev
```

Open:
- UI: `http://localhost:4321`
- Health: `http://localhost:4321/health`

---

## CLI (for Codex / Claude Code / agents)

```bash
# local
./bin/ctb.js help

# optional global command in your shell
npm link
ctb help
```

Common commands:

```bash
ctb health
ctb analyze --doi 10.1056/NEJMoa2312323 --wait --include-result
ctb analyze --pdf ./trial.pdf --wait
ctb ask <trial_id> --question "What was the primary endpoint?"
ctb export <trial_id> --format md --out ./brief.md
ctb export <trial_id> --format pdf --out ./brief.pdf
```

Env var:
- `CTB_SERVER` (default `http://localhost:4321`)

---

## API

- `GET /health`
- `POST /api/v1/trials`
- `GET /api/v1/trials/:id/status`
- `GET /api/v1/trials/:id/result`
- `POST /api/v1/trials/:id/questions`
- `GET /api/v1/trials/:id/export.md`
- `GET /api/v1/trials/:id/export.pdf`

---

## Eval snapshot (current)

### Gold-label set (small, manually curated)
- Precision: **100.0%**
- Recall: **100.0%**
- F1: **100.0%**
- Trials: 4

### Full-text eval set (OpenAlex-derived)
- Total records: 1000
- Usable full text: **747** (74.7%)

On full-text rows:
- Population found: **98.0%**
- Intervention found: **93.2%**
- Comparator found: **98.8%**
- Sample size found: **93.3%**
- Any stats found: **99.2%**
- Schema pass: **100%**

Mixed (full-text + fallback abstract) still trails full-text and is tracked separately.

---

## Reproduce eval workflows

```bash
npm run eval
npm run dataset:build -- --target=1000 --fromDate=2020-01-01
npm run dataset:fulltext -- --input=benchmarks/datasets/openalex-rct-2026-02-25-1000.jsonl
npm run eval:fulltext -- --input=benchmarks/datasets/openalex-rct-2026-02-25-1000.fulltext.jsonl
```

---

## OSS data policy

Generated dataset artifacts are **excluded from git** (`benchmarks/datasets/`).
This repo ships reproducible scripts + metrics summaries, not bulk scraped full-text blobs.

---

## Safety / limitations

- Educational/research support only — **not medical advice**.
- Unknown values are returned as `uncertain` / `not_found`.
- Citation grounding is required for extracted claims.

---

## License

MIT (`LICENSE`)
