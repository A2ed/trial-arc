# Contributing

Thanks for your interest in contributing to TrialArc.

## Quick Start

```bash
npm install
npm run dev
npm run eval
```

## Contribution Workflow

1. Fork the repo and create a feature branch.
2. Keep changes small and focused.
3. Run local checks before opening a PR:
   - `npm run eval`
   - `npm run eval:fulltext` (if dataset is available locally)
4. Open a PR with:
   - what changed
   - why it changed
   - before/after metrics when extraction logic is touched

## Coding Guidelines

- Keep extraction logic deterministic and citation-grounded.
- Never fabricate unknown fields; use `uncertain` / `not_found` semantics.
- Preserve schema compatibility (`docs/trial-schema.v0.json`).
- Add or update tests/eval fixtures when changing parser behavior.

## Data Policy

- Generated datasets under `benchmarks/datasets/` are excluded from git.
- If sharing benchmark artifacts, prefer metadata and reproducible scripts.

## Pull Request Expectations

A good PR should include:

- [ ] summary of changes
- [ ] impact on extraction metrics
- [ ] notes on risks / regressions
- [ ] docs updates (README/spec) if behavior changed
