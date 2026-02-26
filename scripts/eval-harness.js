import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fetchDoiMetadata } from '../src/lib/doi.js';
import { normalizeText } from '../src/lib/text.js';
import { extractTrial } from '../src/lib/extract.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const benchmarkCsv = path.join(root, 'benchmarks', 'rct-benchmark-list.csv');
const goldDir = path.join(root, 'benchmarks', 'gold-labels');

function parseCsv(content) {
  const lines = content.trim().split('\n');
  const [headerLine, ...rows] = lines;
  const headers = headerLine.split(',');
  return rows.map((row) => {
    const cols = row.split(',');
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? '';
    });
    return obj;
  });
}

function norm(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function includesTerm(text, term) {
  return norm(text).includes(norm(term));
}

function matchTerms(text, terms = []) {
  if (!terms.length) return null;
  return terms.every((term) => includesTerm(text, term));
}

function predictField(extraction, pathKey) {
  const [group, key] = pathKey.split('.');
  if (group === 'pico') return extraction?.pico?.[key]?.value || '';
  if (group === 'design') return extraction?.design?.[key]?.value || '';
  if (group === 'risk') return extraction?.risk_of_bias?.[key]?.flag || '';
  if (group === 'endpoint') {
    const primary = extraction?.endpoints?.find((e) => e.endpoint_type === 'primary') || extraction?.endpoints?.[0];
    if (!primary) return '';
    if (key === 'name') return primary?.name?.value || '';
    if (key === 'result') return primary?.result?.value || '';
    if (key === 'effect') return primary?.effect_size?.value || '';
    if (key === 'p_value') return primary?.p_value?.value || '';
    if (key === 'ci') return primary?.confidence_interval?.value || '';
  }
  return '';
}

async function loadGoldLabels() {
  const files = await fs.readdir(goldDir).catch(() => []);
  const labels = [];

  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const fullPath = path.join(goldDir, file);
    const raw = await fs.readFile(fullPath, 'utf8');
    labels.push(JSON.parse(raw));
  }

  return labels;
}

async function runGoldEval(goldLabels) {
  if (!goldLabels.length) {
    return {
      evaluated: 0,
      precision: null,
      recall: null,
      f1: null,
      details: []
    };
  }

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let evaluated = 0;
  const details = [];

  for (const gold of goldLabels) {
    let text = '';
    let metadata;
    let source = '';

    if (gold.source_text_file) {
      const sourcePath = path.join(root, gold.source_text_file);
      text = normalizeText(await fs.readFile(sourcePath, 'utf8'));
      metadata = {
        title: gold.id,
        year: null,
        journal: 'Benchmark Fixture',
        doi: gold.doi || null,
        authors: []
      };
      source = `fixture:${gold.source_text_file}`;
    } else {
      const doiMeta = await fetchDoiMetadata(gold.doi);
      if (!doiMeta.abstract || doiMeta.abstract.trim().length < 80) {
        details.push({
          id: gold.id,
          doi: gold.doi,
          skipped: true,
          reason: 'abstract unavailable from DOI source'
        });
        continue;
      }

      text = normalizeText(doiMeta.abstract);
      metadata = {
        title: doiMeta.title,
        year: doiMeta.year,
        journal: doiMeta.journal,
        doi: doiMeta.doi,
        authors: doiMeta.authors
      };
      source = `doi:${gold.doi}`;
    }

    const extraction = extractTrial({
      trialId: `eval-${gold.id}`,
      source,
      text,
      metadata
    });

    evaluated += 1;
    const fieldScores = [];

    for (const [fieldPath, expectation] of Object.entries(gold.expected_terms || {})) {
      const predicted = predictField(extraction, fieldPath);
      const hasPrediction = norm(predicted).length > 0;
      const expectedMatch = matchTerms(predicted, expectation);

      if (expectedMatch === null) continue;

      if (expectedMatch) {
        tp += 1;
      } else if (hasPrediction) {
        fp += 1;
        fn += 1;
      } else {
        fn += 1;
      }

      fieldScores.push({
        field: fieldPath,
        expected_terms: expectation,
        predicted,
        match: Boolean(expectedMatch)
      });
    }

    details.push({
      id: gold.id,
      doi: gold.doi,
      title: extraction.metadata.title,
      endpoint_count: extraction.endpoints.length,
      field_scores: fieldScores
    });
  }

  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;

  return {
    evaluated,
    precision,
    recall,
    f1,
    counts: { tp, fp, fn },
    details
  };
}

async function main() {
  const csv = await fs.readFile(benchmarkCsv, 'utf8');
  const rows = parseCsv(csv);

  const byPriority = rows.reduce((acc, row) => {
    acc[row.priority] = (acc[row.priority] || 0) + 1;
    return acc;
  }, {});

  const bySpecialty = rows.reduce((acc, row) => {
    acc[row.specialty] = (acc[row.specialty] || 0) + 1;
    return acc;
  }, {});

  console.log('Benchmark harness: seed status');
  console.log(`- total trials: ${rows.length}`);
  console.log(`- high priority: ${byPriority.high || 0}`);
  console.log(`- medium priority: ${byPriority.medium || 0}`);
  console.log(`- low priority: ${byPriority.low || 0}`);
  console.log('- specialty spread:');
  Object.entries(bySpecialty)
    .sort((a, b) => b[1] - a[1])
    .forEach(([specialty, count]) => {
      console.log(`  - ${specialty}: ${count}`);
    });

  const goldLabels = await loadGoldLabels();
  const metrics = await runGoldEval(goldLabels);

  if (!metrics.evaluated) {
    console.log('\nGold-label eval: labels found, but none had DOI abstracts available for scoring.');
    const outPath = path.join(root, 'benchmarks', 'last-eval-report.json');
    await fs.writeFile(outPath, JSON.stringify(metrics, null, 2), 'utf8');
    console.log(`- report: ${path.relative(root, outPath)}`);
    return;
  }

  console.log(`\nGold-label eval (DOI abstract mode):`);
  console.log(`- trials evaluated: ${metrics.evaluated}`);
  console.log(`- precision: ${(metrics.precision * 100).toFixed(1)}%`);
  console.log(`- recall: ${(metrics.recall * 100).toFixed(1)}%`);
  console.log(`- f1: ${(metrics.f1 * 100).toFixed(1)}%`);
  console.log(`- counts: tp=${metrics.counts.tp}, fp=${metrics.counts.fp}, fn=${metrics.counts.fn}`);

  const outPath = path.join(root, 'benchmarks', 'last-eval-report.json');
  await fs.writeFile(outPath, JSON.stringify(metrics, null, 2), 'utf8');
  console.log(`- report: ${path.relative(root, outPath)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
