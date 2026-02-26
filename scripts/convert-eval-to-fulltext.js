import fs from 'node:fs/promises';
import path from 'node:path';
import pdfParse from 'pdf-parse';

const root = process.cwd();

function parseArgs(argv) {
  const args = {};
  for (const arg of argv.slice(2)) {
    if (!arg.startsWith('--')) continue;
    const [k, v] = arg.slice(2).split('=');
    args[k] = v ?? 'true';
  }
  return args;
}

function uniq(arr) {
  return [...new Set(arr.filter(Boolean))];
}

function stripHtml(html = '') {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--([\s\S]*?)-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeFullText(text = '') {
  if (!text || text.length < 2500) return false;
  const t = text.toLowerCase();
  const sectionHits =
    Number(/\bintroduction\b/.test(t)) +
    Number(/\bmethods?\b/.test(t)) +
    Number(/\bresults?\b/.test(t)) +
    Number(/\bdiscussion\b/.test(t));

  return sectionHits >= 2 || text.length >= 5000;
}

async function fetchJson(url, timeoutMs = 15000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ac.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchEuropePmcPmcid(doi) {
  if (!doi) return null;
  const q = encodeURIComponent(`DOI:${doi}`);
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${q}&resultType=core&format=json&pageSize=1`;
  const json = await fetchJson(url);
  const hit = json?.resultList?.result?.[0];
  return hit?.pmcid || null;
}

function collectCandidateUrls(openalexWork, pmcid) {
  const locs = openalexWork?.locations || [];

  const fromLocs = locs.flatMap((l) => [l?.pdf_url, l?.landing_page_url]);

  const urls = uniq([
    openalexWork?.open_access?.oa_url,
    openalexWork?.best_oa_location?.pdf_url,
    openalexWork?.best_oa_location?.landing_page_url,
    openalexWork?.primary_location?.pdf_url,
    openalexWork?.primary_location?.landing_page_url,
    ...fromLocs,
    pmcid ? `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML` : null,
    pmcid ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/` : null
  ]);

  return urls.filter((u) => String(u).startsWith('http'));
}

async function fetchUrlContent(url, timeoutMs = 20000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      headers: {
        Accept:
          'text/html,application/xhtml+xml,application/xml,text/xml,text/plain,application/pdf;q=0.9,*/*;q=0.8',
        'User-Agent': 'clinical-trial-breakdown-eval/0.1'
      },
      redirect: 'follow',
      signal: ac.signal
    });

    if (!res.ok) return null;

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const finalUrl = res.url || url;

    if (contentType.includes('application/pdf') || /\.pdf($|\?)/i.test(finalUrl)) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!bytes.length) return null;
      try {
        const parsed = await pdfParse(Buffer.from(bytes));
        const text = stripHtml(parsed?.text || '');
        return {
          url: finalUrl,
          type: 'pdf',
          text
        };
      } catch {
        return null;
      }
    }

    const raw = await res.text();
    if (!raw) return null;

    if (contentType.includes('xml') && /<body/i.test(raw)) {
      return { url: finalUrl, type: 'xml', text: stripHtml(raw) };
    }

    return { url: finalUrl, type: 'html', text: stripHtml(raw) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function scoreTextCandidate(candidate, abstractText = '') {
  const text = candidate?.text || '';
  if (!text) return -1;

  let score = 0;
  score += Math.min(10000, text.length) / 100;

  const t = text.toLowerCase();
  if (/\bintroduction\b/.test(t)) score += 12;
  if (/\bmethods?\b/.test(t)) score += 12;
  if (/\bresults?\b/.test(t)) score += 12;
  if (/\bdiscussion\b/.test(t)) score += 10;
  if (/\breferences\b/.test(t)) score += 5;

  const absLen = (abstractText || '').length;
  if (text.length > absLen * 2) score += 20;

  if (candidate.type === 'pdf') score += 8;

  return score;
}

async function enrichRecord(record) {
  const openalexId = record.openalex_id?.replace('https://openalex.org/', '');
  const doi = record.doi || null;

  const openalexUrl = openalexId ? `https://api.openalex.org/works/${encodeURIComponent(`https://openalex.org/${openalexId}`)}` : null;
  const openalexWork = openalexUrl ? await fetchJson(openalexUrl) : null;
  const pmcid = doi ? await fetchEuropePmcPmcid(doi) : null;

  const candidates = collectCandidateUrls(openalexWork, pmcid);
  const tried = [];
  const fetched = [];

  for (const url of candidates.slice(0, 12)) {
    tried.push(url);
    const content = await fetchUrlContent(url);
    if (!content?.text) continue;

    const text = content.text;
    if (text.length < 1200) continue;

    fetched.push(content);

    if (looksLikeFullText(text)) {
      // keep fetching a few more options for best score, but cap quickly
      if (fetched.length >= 4) break;
    }
  }

  if (!fetched.length) {
    return {
      ...record,
      full_text_status: 'missing',
      full_text: null,
      full_text_len: 0,
      full_text_source_url: null,
      full_text_source_type: null,
      full_text_candidates_tried: tried.length,
      eval_text: record.abstract_text || ''
    };
  }

  const best = [...fetched]
    .map((c) => ({ ...c, score: scoreTextCandidate(c, record.abstract_text || '') }))
    .sort((a, b) => b.score - a.score)[0];

  return {
    ...record,
    full_text_status: looksLikeFullText(best.text) ? 'ok' : 'weak',
    full_text: best.text,
    full_text_len: best.text.length,
    full_text_source_url: best.url,
    full_text_source_type: best.type,
    full_text_candidates_tried: tried.length,
    eval_text: best.text.length > (record.abstract_text || '').length * 1.5 ? best.text : record.abstract_text || ''
  };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;

  async function worker() {
    while (true) {
      const i = idx;
      idx += 1;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return out;
}

async function main() {
  const args = parseArgs(process.argv);
  const inputPath = path.resolve(root, args.input || 'benchmarks/datasets/openalex-rct-2026-02-25-1000.jsonl');
  const outputPath = path.resolve(root, args.output || inputPath.replace(/\.jsonl$/, '.fulltext.jsonl'));
  const summaryPath = outputPath.replace(/\.jsonl$/, '.summary.json');

  const limit = Math.max(1, Number(args.limit || 1000));
  const concurrency = Math.max(1, Math.min(8, Number(args.concurrency || 4)));

  const raw = await fs.readFile(inputPath, 'utf8');
  const rows = raw
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .slice(0, limit);

  const enriched = await mapLimit(rows, concurrency, async (row, i) => {
    const rec = await enrichRecord(row);
    if ((i + 1) % 25 === 0) {
      console.log(`Processed ${i + 1}/${rows.length}`);
    }
    return rec;
  });

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, enriched.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

  const full = enriched.filter((r) => r.full_text_status === 'ok').length;
  const weak = enriched.filter((r) => r.full_text_status === 'weak').length;
  const missing = enriched.filter((r) => r.full_text_status === 'missing').length;

  const summary = {
    input: path.relative(root, inputPath),
    output: path.relative(root, outputPath),
    total: enriched.length,
    full_text_ok: full,
    full_text_weak: weak,
    full_text_missing: missing,
    full_text_rate_pct: Number(((100 * full) / enriched.length).toFixed(1)),
    median_full_text_len: (() => {
      const lens = enriched
        .map((r) => Number(r.full_text_len || 0))
        .filter((n) => n > 0)
        .sort((a, b) => a - b);
      if (!lens.length) return 0;
      return lens[Math.floor(lens.length / 2)];
    })()
  };

  await fs.writeFile(summaryPath, JSON.stringify(summary, null, 2), 'utf8');

  console.log('\nDone');
  console.log(summary);
  console.log(`Summary: ${path.relative(root, summaryPath)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
