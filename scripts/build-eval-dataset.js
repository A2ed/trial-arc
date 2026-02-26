import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const outDir = path.join(root, 'benchmarks', 'datasets');

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [k, v] = arg.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  })
);

const target = Number(args.target || 500);
const perPage = Math.min(200, Number(args.perPage || 200));
const fromDate = args.fromDate || '2018-01-01';
const toDate = args.toDate || new Date().toISOString().slice(0, 10);

const queries = [
  'randomized controlled trial',
  'double blind placebo trial',
  'phase 2 randomized trial',
  'phase 3 randomized trial',
  'multicenter randomized placebo-controlled'
];

function decodeOpenAlexAbstract(abstractInvertedIndex) {
  if (!abstractInvertedIndex || typeof abstractInvertedIndex !== 'object') return '';

  const tokens = [];
  for (const [word, positions] of Object.entries(abstractInvertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const p of positions) {
      if (Number.isInteger(p) && p >= 0) tokens[p] = word;
    }
  }

  return tokens.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

function normalizeDoi(doi) {
  if (!doi) return null;
  return doi.replace(/^https?:\/\/doi\.org\//i, '').trim();
}

function scoreForLabeling(abstractText) {
  let score = 0;
  const t = abstractText.toLowerCase();

  if (/\bprimary (outcome|endpoint)\b/.test(t)) score += 4;
  if (/\bsecondary (outcome|endpoint)\b/.test(t)) score += 2;
  if (/\b(randomized|double-blind|placebo|multicenter)\b/.test(t)) score += 3;
  if (/\b(95% ci|hazard ratio|odds ratio|risk ratio|p\s*[<=>])\b/.test(t)) score += 3;
  if (/\b(sample size|participants|patients|subjects|enrolled|assigned)\b/.test(t)) score += 2;
  if (abstractText.length > 1200) score += 2;

  return score;
}

function pickSpecialty(work) {
  const concepts = work?.concepts || [];
  const top = concepts
    .filter((c) => c.level <= 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((c) => c.display_name);
  return top.join('; ');
}

async function fetchWorks(query) {
  const records = [];
  let cursor = '*';

  while (records.length < target) {
    const params = new URLSearchParams({
      search: query,
      filter: [
        `from_publication_date:${fromDate}`,
        `to_publication_date:${toDate}`,
        'type:article',
        'language:en',
        'has_abstract:true',
        'is_retracted:false'
      ].join(','),
      'per-page': String(perPage),
      cursor
    });

    const url = `https://api.openalex.org/works?${params.toString()}`;
    const response = await fetch(url, { headers: { Accept: 'application/json' } });

    if (!response.ok) {
      throw new Error(`OpenAlex request failed ${response.status} for query '${query}'`);
    }

    const json = await response.json();
    const results = json?.results || [];

    for (const work of results) {
      const abstractText = decodeOpenAlexAbstract(work.abstract_inverted_index);
      if (!abstractText || abstractText.length < 250) continue;

      const doi = normalizeDoi(work.doi);

      records.push({
        source_query: query,
        openalex_id: work.id,
        doi,
        title: work.display_name || '',
        publication_year: work.publication_year || null,
        journal: work?.primary_location?.source?.display_name || '',
        is_oa: Boolean(work.open_access?.is_oa),
        cited_by_count: work.cited_by_count || 0,
        specialty: pickSpecialty(work),
        abstract_text: abstractText,
        abstract_len: abstractText.length,
        labeling_priority: scoreForLabeling(abstractText)
      });

      if (records.length >= target) break;
    }

    if (records.length >= target) break;

    cursor = json?.meta?.next_cursor;
    if (!cursor) break;

    await new Promise((r) => setTimeout(r, 200));
  }

  return records;
}

function toCsv(rows) {
  const header = [
    'openalex_id',
    'doi',
    'title',
    'publication_year',
    'journal',
    'is_oa',
    'cited_by_count',
    'specialty',
    'abstract_len',
    'labeling_priority',
    'source_query'
  ];

  const esc = (v) => {
    const s = String(v ?? '');
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(header.map((h) => esc(row[h])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

async function main() {
  await fs.mkdir(outDir, { recursive: true });

  const byKey = new Map();

  for (const query of queries) {
    console.log(`Fetching query: ${query}`);
    const fetched = await fetchWorks(query);

    for (const r of fetched) {
      const key = r.doi || r.openalex_id;
      if (!byKey.has(key)) {
        byKey.set(key, r);
      } else {
        const prev = byKey.get(key);
        if ((r.labeling_priority || 0) > (prev.labeling_priority || 0)) {
          byKey.set(key, r);
        }
      }

      if (byKey.size >= target) break;
    }

    if (byKey.size >= target) break;
  }

  const rows = [...byKey.values()]
    .sort((a, b) => (b.labeling_priority - a.labeling_priority) || (b.cited_by_count - a.cited_by_count))
    .slice(0, target);

  const stamp = new Date().toISOString().slice(0, 10);
  const base = `openalex-rct-${stamp}-${rows.length}`;

  const jsonlPath = path.join(outDir, `${base}.jsonl`);
  const csvPath = path.join(outDir, `${base}.csv`);
  const labelQueuePath = path.join(outDir, `${base}.label-queue.jsonl`);

  await fs.writeFile(jsonlPath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  await fs.writeFile(csvPath, toCsv(rows), 'utf8');

  const labelQueue = rows
    .filter((r) => r.labeling_priority >= 8)
    .slice(0, Math.min(120, Math.ceil(rows.length * 0.3)))
    .map((r) => ({
      id: r.openalex_id,
      doi: r.doi,
      title: r.title,
      publication_year: r.publication_year,
      journal: r.journal,
      specialty: r.specialty,
      abstract_text: r.abstract_text,
      expected_terms: {
        'pico.population': [],
        'pico.intervention': [],
        'pico.comparator': [],
        'design.sample_size': [],
        'endpoint.name': [],
        'endpoint.result': [],
        'endpoint.effect': [],
        'endpoint.p_value': [],
        'risk.randomization': []
      }
    }));

  await fs.writeFile(labelQueuePath, labelQueue.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

  const byYear = rows.reduce((acc, r) => {
    const y = String(r.publication_year || 'unknown');
    acc[y] = (acc[y] || 0) + 1;
    return acc;
  }, {});

  console.log(`\nSaved ${rows.length} records:`);
  console.log(`- ${path.relative(root, jsonlPath)}`);
  console.log(`- ${path.relative(root, csvPath)}`);
  console.log(`- ${path.relative(root, labelQueuePath)}`);
  console.log(`Label queue size: ${labelQueue.length}`);
  console.log('Year distribution:', byYear);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
