# Source Layout

- `server.js` — Express API and job orchestration
- `config.js` — constants, paths, thresholds
- `lib/storage.js` — filesystem persistence for jobs/exports
- `lib/doi.js` — Crossref DOI metadata lookup
- `lib/text.js` — normalization, sectioning, evidence/citation helpers
- `lib/extract.js` — rule-based trial field extraction and scoring
- `lib/brief.js` — markdown brief synthesis + PDF generation
- `lib/qa.js` — citation-grounded sentence retrieval Q&A
- `lib/schema.js` — AJV schema validator gate for extraction payloads

This is a prototype MVP implementation aimed at quick alpha validation.
