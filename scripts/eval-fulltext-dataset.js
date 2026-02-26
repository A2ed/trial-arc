import fs from 'node:fs';
import path from 'node:path';
import { extractTrial } from '../src/lib/extract.js';
import { normalizeText } from '../src/lib/text.js';
import { validateExtraction } from '../src/lib/schema.js';

const root = path.resolve(new URL('..', import.meta.url).pathname);

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [k, v] = arg.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  })
);

const datasetPath = path.resolve(root, args.input || 'benchmarks/datasets/openalex-rct-2026-02-25-1000.fulltext.jsonl');
const outPath = path.resolve(root, args.output || datasetPath.replace(/\.jsonl$/, '.eval-summary.json'));

function pct(n, d) {
  return d ? Number(((100 * n) / d).toFixed(1)) : 0;
}

function readJsonl(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return raw
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function scoreRows(rows, sourceKind = 'fulltext_or_abstract') {
  let total = 0;
  let extractOk = 0;
  let extractFail = 0;
  let schemaOk = 0;
  let schemaFail = 0;

  let popFound = 0;
  let intFound = 0;
  let compFound = 0;
  let sampleFound = 0;
  let endpointsAny = 0;
  let primaryAny = 0;
  let statsAny = 0;
  let citationCoverageSum = 0;

  for (const rec of rows) {
    total += 1;
    const sourceText = normalizeText(rec.full_text_text || rec.abstract_text || '');

    try {
      const extraction = extractTrial({
        trialId: rec.openalex_id || String(total),
        source: `${sourceKind}:${rec.openalex_id}`,
        text: sourceText,
        metadata: {
          title: rec.title || 'Unknown Trial',
          year: rec.publication_year || null,
          journal: rec.journal || 'Unknown Journal',
          doi: rec.doi || null,
          authors: []
        }
      });

      extractOk += 1;

      const schema = await validateExtraction(root, extraction);
      if (schema.ok) schemaOk += 1;
      else schemaFail += 1;

      if (extraction?.pico?.population?.status === 'found') popFound += 1;
      if (extraction?.pico?.intervention?.status === 'found') intFound += 1;
      if (extraction?.pico?.comparator?.status === 'found') compFound += 1;
      if (extraction?.design?.sample_size?.status === 'found') sampleFound += 1;
      if ((extraction?.endpoints || []).length > 0) endpointsAny += 1;
      if ((extraction?.endpoints || []).some((e) => e.endpoint_type === 'primary')) primaryAny += 1;
      if (
        (extraction?.endpoints || []).some(
          (e) => e.effect_size?.status === 'found' || e.confidence_interval?.status === 'found' || e.p_value?.status === 'found'
        )
      ) {
        statsAny += 1;
      }

      citationCoverageSum += Number(extraction?.audit?.claim_citation_coverage || 0);
    } catch {
      extractFail += 1;
    }
  }

  return {
    total,
    extract_ok: extractOk,
    extract_fail: extractFail,
    schema_ok: schemaOk,
    schema_fail: schemaFail,
    rates: {
      extract_success_pct: pct(extractOk, total),
      schema_pass_pct: pct(schemaOk, extractOk),
      population_found_pct: pct(popFound, extractOk),
      intervention_found_pct: pct(intFound, extractOk),
      comparator_found_pct: pct(compFound, extractOk),
      sample_size_found_pct: pct(sampleFound, extractOk),
      endpoints_present_pct: pct(endpointsAny, extractOk),
      primary_endpoint_present_pct: pct(primaryAny, extractOk),
      any_stats_present_pct: pct(statsAny, extractOk)
    },
    avg_claim_citation_coverage: extractOk ? Number((citationCoverageSum / extractOk).toFixed(3)) : 0
  };
}

async function main() {
  const rows = readJsonl(datasetPath);

  const fulltextRows = rows.filter((r) => r.full_text_status === 'ok' && (r.full_text_chars || 0) >= 4000);
  const fallbackRows = rows.filter((r) => !fulltextRows.includes(r));

  const fulltextOnly = await scoreRows(fulltextRows, 'fulltext');
  const mixed = await scoreRows(rows, 'fulltext_or_abstract');

  const report = {
    dataset: path.basename(datasetPath),
    fulltext_rows: fulltextRows.length,
    non_fulltext_rows: fallbackRows.length,
    fulltext_only_metrics: fulltextOnly,
    mixed_metrics: mixed,
    generated_at: new Date().toISOString()
  };

  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log(`Saved: ${path.relative(root, outPath)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
