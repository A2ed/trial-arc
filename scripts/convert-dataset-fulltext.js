import fs from 'node:fs/promises';
import path from 'node:path';
import pdfParse from 'pdf-parse';

const root = path.resolve(new URL('..', import.meta.url).pathname);

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [k, v] = arg.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  })
);

const inputPath = path.resolve(root, args.input || 'benchmarks/datasets/openalex-rct-2026-02-25-1000.jsonl');
const outPath = path.resolve(root, args.output || 'benchmarks/datasets/openalex-rct-2026-02-25-1000.fulltext.jsonl');
const summaryPath = outPath.replace(/\.jsonl$/, '.summary.json');
const limit = Number(args.limit || 1000);
const concurrency = Math.max(1, Number(args.concurrency || 3));
const minChars = Number(args.minChars || 4000);
const fetchTimeoutMs = Number(args.timeoutMs || 10000);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeHtmlEntities(text = '') {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function extractTextFromHtml(html = '') {
  const noScript = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--([\s\S]*?)-->/g, ' ');

  const text = noScript
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return decodeHtmlEntities(text);
}

function normalizeOpenAlexId(value = '') {
  return String(value).replace('https://openalex.org/', '').trim();
}

async function fetchWithTimeout(url, options = {}, timeoutMs = fetchTimeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    return response;
  } finally {
    clearTimeout(timeout);
  }
}

async function readJsonl(filePath) {
  const raw = await fs.readFile(filePath, 'utf8').catch(() => '');
  if (!raw.trim()) return [];
  return raw
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function writeJsonl(filePath, rows) {
  const payload = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, payload, 'utf8');
}

function candidateUrlsFromWork(work) {
  const urls = new Set();

  const push = (u) => {
    if (!u || typeof u !== 'string') return;
    if (!/^https?:\/\//i.test(u)) return;
    urls.add(u.trim());
  };

  push(work?.best_oa_location?.pdf_url);
  push(work?.best_oa_location?.landing_page_url);
  push(work?.open_access?.oa_url);
  push(work?.primary_location?.pdf_url);
  push(work?.primary_location?.landing_page_url);

  for (const loc of work?.locations || []) {
    push(loc?.pdf_url);
    push(loc?.landing_page_url);
  }

  return [...urls];
}

async function fetchOpenAlexWork(openalexId) {
  const id = normalizeOpenAlexId(openalexId);
  const url = `https://api.openalex.org/works/${encodeURIComponent(id)}`;
  const response = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 12000);
  if (!response.ok) throw new Error(`openalex_${response.status}`);
  return response.json();
}

async function tryExtractFromUrl(url) {
  const lower = url.toLowerCase();

  const tryPdf = async () => {
    const res = await fetchWithTimeout(url, {
      headers: {
        Accept: 'application/pdf,application/octet-stream,text/html;q=0.9,*/*;q=0.8'
      }
    });
    if (!res.ok) throw new Error(`http_${res.status}`);

    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    const arr = new Uint8Array(await res.arrayBuffer());
    const isPdf = contentType.includes('pdf') || lower.endsWith('.pdf') || arr[0] === 37; // %PDF

    if (!isPdf) {
      const htmlText = new TextDecoder().decode(arr);
      const txt = extractTextFromHtml(htmlText);
      return { method: 'html', text: txt };
    }

    const parsed = await pdfParse(Buffer.from(arr));
    const txt = String(parsed?.text || '').replace(/\s+/g, ' ').trim();
    return { method: 'pdf', text: txt };
  };

  return tryPdf();
}

async function enrichRecord(record) {
  const base = {
    ...record,
    full_text_status: 'missing',
    full_text_source_url: null,
    full_text_method: null,
    full_text_chars: 0,
    full_text_text: null,
    full_text_error: null
  };

  if (!record.is_oa) {
    return { ...base, full_text_status: 'not_oa' };
  }

  try {
    const work = await fetchOpenAlexWork(record.openalex_id);
    const urls = candidateUrlsFromWork(work);

    for (const url of urls.slice(0, 8)) {
      try {
        const extracted = await tryExtractFromUrl(url);
        const chars = extracted.text?.length || 0;
        if (chars >= minChars) {
          return {
            ...base,
            full_text_status: 'ok',
            full_text_source_url: url,
            full_text_method: extracted.method,
            full_text_chars: chars,
            full_text_text: extracted.text,
            full_text_error: null
          };
        }

        if (chars >= 1200 && base.full_text_chars < chars) {
          base.full_text_status = 'short';
          base.full_text_source_url = url;
          base.full_text_method = extracted.method;
          base.full_text_chars = chars;
          base.full_text_text = extracted.text;
          base.full_text_error = `below_min_chars_${minChars}`;
        }
      } catch (urlErr) {
        base.full_text_error = String(urlErr.message || urlErr).slice(0, 160);
      }

      await sleep(80);
    }

    return base;
  } catch (err) {
    return {
      ...base,
      full_text_status: 'error',
      full_text_error: String(err.message || err).slice(0, 160)
    };
  }
}

async function runPool(items, worker, n = 3) {
  const out = new Array(items.length);
  let idx = 0;

  const lanes = Array.from({ length: n }, async () => {
    while (true) {
      const i = idx;
      idx += 1;
      if (i >= items.length) break;
      out[i] = await worker(items[i], i);
    }
  });

  await Promise.all(lanes);
  return out;
}

function summarize(rows) {
  const counts = rows.reduce((acc, r) => {
    const k = r.full_text_status || 'unknown';
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});

  const usable = rows.filter((r) => r.full_text_status === 'ok');
  const avgChars = usable.length
    ? Math.round(usable.reduce((a, b) => a + (b.full_text_chars || 0), 0) / usable.length)
    : 0;

  return {
    total: rows.length,
    counts,
    usable_fulltext: usable.length,
    usable_pct: rows.length ? Number(((100 * usable.length) / rows.length).toFixed(1)) : 0,
    avg_fulltext_chars: avgChars,
    generated_at: new Date().toISOString()
  };
}

async function main() {
  const inputRows = (await readJsonl(inputPath)).slice(0, limit);

  console.log(`Input rows: ${inputRows.length}`);
  console.log(`Concurrency: ${concurrency} | minChars: ${minChars}`);

  const enriched = await runPool(
    inputRows,
    async (record, index) => {
      const row = await enrichRecord(record);
      if ((index + 1) % 25 === 0) {
        console.log(`Processed ${index + 1}/${inputRows.length} ...`);
      }
      return row;
    },
    concurrency
  );

  await writeJsonl(outPath, enriched);

  const summary = summarize(enriched);
  await fs.writeFile(summaryPath, JSON.stringify(summary, null, 2), 'utf8');

  console.log('Done.');
  console.log(JSON.stringify(summary, null, 2));
  console.log(`Saved: ${path.relative(root, outPath)}`);
  console.log(`Saved: ${path.relative(root, summaryPath)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
