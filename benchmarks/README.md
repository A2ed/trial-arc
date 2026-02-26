# Benchmark Set (v0)

This folder tracks the Day 1–2 benchmark curation workstream.

## Files
- `rct-benchmark-list.csv` — candidate list of 25 canonical RCTs across specialties
- `gold-label-template.json` — starter template for manual field-level annotation
- `gold-labels/*.json` — active label files used by `npm run eval`
- `sources/*.txt` — fixture abstracts/fulltext snippets for deterministic eval runs
- `last-eval-report.json` — latest precision/recall report output

## Annotation Plan
1. Select 25 papers from list
2. Manually label gold fields for at least 10 papers:
   - PICO core
   - trial design
   - 1+ primary endpoint + stats
   - key bias indicators
3. Use labels to compute extraction precision/recall in `npm run eval`

## Current eval mode
- `npm run eval` runs DOI-abstract extraction on each `gold-labels/*.json` file.
- It computes micro precision/recall/F1 over expected term matches.
- Output is written to `benchmarks/last-eval-report.json`.

## Dataset expansion (new)
- `npm run dataset:build` builds a large candidate RCT dataset from OpenAlex.
- Optional flags: `--target=500 --fromDate=2018-01-01 --toDate=2026-12-31`.
- Outputs under `benchmarks/datasets/`:
  - `*.jsonl` full records
  - `*.csv` metadata view
  - `*.label-queue.jsonl` high-priority records for manual gold labeling
