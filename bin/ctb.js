#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_SERVER = process.env.CTB_SERVER || 'http://localhost:4321';

function parseArgs(argv) {
  const out = { _: [], flags: {} };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (!token.startsWith('-')) {
      out._.push(token);
      continue;
    }

    if (token.startsWith('--')) {
      const body = token.slice(2);
      const [k, v] = body.split('=');
      if (v !== undefined) {
        out.flags[k] = v;
      } else {
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          out.flags[k] = next;
          i += 1;
        } else {
          out.flags[k] = true;
        }
      }
      continue;
    }

    const short = token.slice(1);
    out.flags[short] = true;
  }

  return out;
}

function getFlag(args, names, fallback = undefined) {
  for (const name of names) {
    if (args.flags[name] !== undefined) return args.flags[name];
  }
  return fallback;
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function httpJson(url, options = {}) {
  const response = await fetch(url, options);
  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('application/json')) {
    const body = await response.json();
    return { ok: response.ok, status: response.status, body };
  }

  const text = await response.text();
  return { ok: response.ok, status: response.status, body: { text } };
}

async function waitForCompletion({ server, trialId, intervalMs = 1500, timeoutSec = 180 }) {
  const start = Date.now();

  while (true) {
    const statusRes = await httpJson(`${server}/api/v1/trials/${trialId}/status`);
    if (!statusRes.ok) {
      return {
        status: 'error',
        error: `Status request failed (${statusRes.status})`,
        details: statusRes.body
      };
    }

    const current = statusRes.body;
    if (current.status === 'done' || current.status === 'failed') {
      return current;
    }

    if ((Date.now() - start) / 1000 > timeoutSec) {
      return {
        status: 'timeout',
        error: `Timed out after ${timeoutSec}s`
      };
    }

    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

function usage() {
  const text = `
ctb - TrialArc CLI

Usage:
  ctb help
  ctb health [--server URL]
  ctb analyze (--doi DOI | --pdf PATH) [--server URL] [--wait] [--include-result] [--timeoutSec N] [--intervalMs N]
  ctb status <trial_id> [--server URL]
  ctb wait <trial_id> [--server URL] [--include-result] [--timeoutSec N] [--intervalMs N]
  ctb result <trial_id> [--server URL]
  ctb ask <trial_id> --question "..." [--server URL]
  ctb export <trial_id> --format md|pdf [--out PATH] [--server URL]

Environment:
  CTB_SERVER   Default server URL (default: http://localhost:4321)

Examples:
  ctb analyze --doi 10.1056/NEJMoa2312323 --wait --include-result
  ctb analyze --pdf ./trial.pdf --wait
  ctb ask <trial_id> --question "What was the primary endpoint?"
  ctb export <trial_id> --format pdf --out ./brief.pdf
`;

  process.stdout.write(text.trimStart());
}

async function cmdHealth(args) {
  const server = String(getFlag(args, ['server', 's'], DEFAULT_SERVER)).replace(/\/$/, '');
  const res = await httpJson(`${server}/health`);
  if (!res.ok) {
    printJson({ ok: false, status: res.status, error: res.body });
    process.exitCode = 1;
    return;
  }
  printJson(res.body);
}

async function cmdAnalyze(args) {
  const server = String(getFlag(args, ['server', 's'], DEFAULT_SERVER)).replace(/\/$/, '');
  const doi = getFlag(args, ['doi']);
  const pdfPath = getFlag(args, ['pdf']);
  const wait = Boolean(getFlag(args, ['wait'], false));
  const includeResult = Boolean(getFlag(args, ['include-result'], false));
  const timeoutSec = Number(getFlag(args, ['timeoutSec'], 180));
  const intervalMs = Number(getFlag(args, ['intervalMs'], 1500));

  if (!doi && !pdfPath) {
    printJson({ ok: false, error: 'Provide --doi or --pdf' });
    process.exitCode = 1;
    return;
  }

  let response;

  if (pdfPath) {
    const absolute = path.resolve(process.cwd(), String(pdfPath));
    const bytes = await fs.readFile(absolute).catch(() => null);
    if (!bytes) {
      printJson({ ok: false, error: `Could not read PDF: ${absolute}` });
      process.exitCode = 1;
      return;
    }

    const form = new FormData();
    form.set('pdf', new Blob([bytes], { type: 'application/pdf' }), path.basename(absolute));
    if (doi) form.set('doi', String(doi));

    response = await httpJson(`${server}/api/v1/trials`, {
      method: 'POST',
      body: form
    });
  } else {
    response = await httpJson(`${server}/api/v1/trials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doi: String(doi) })
    });
  }

  if (!response.ok) {
    printJson({ ok: false, status: response.status, error: response.body });
    process.exitCode = 1;
    return;
  }

  const created = response.body;

  if (!wait) {
    printJson(created);
    return;
  }

  const done = await waitForCompletion({
    server,
    trialId: created.trial_id,
    intervalMs,
    timeoutSec
  });

  if (done.status === 'failed' || done.status === 'timeout' || done.status === 'error') {
    printJson({ trial_id: created.trial_id, status: done.status, error: done.error || done });
    process.exitCode = 1;
    return;
  }

  if (!includeResult) {
    printJson(done);
    return;
  }

  const resultRes = await httpJson(`${server}/api/v1/trials/${created.trial_id}/result`);
  if (!resultRes.ok) {
    printJson({ trial_id: created.trial_id, status: done.status, result_error: resultRes.body });
    process.exitCode = 1;
    return;
  }

  printJson({
    trial_id: created.trial_id,
    status: done.status,
    result: resultRes.body
  });
}

async function cmdStatus(args) {
  const server = String(getFlag(args, ['server', 's'], DEFAULT_SERVER)).replace(/\/$/, '');
  const trialId = args._[1];
  if (!trialId) {
    printJson({ ok: false, error: 'Usage: ctb status <trial_id>' });
    process.exitCode = 1;
    return;
  }

  const res = await httpJson(`${server}/api/v1/trials/${trialId}/status`);
  if (!res.ok) {
    printJson({ ok: false, status: res.status, error: res.body });
    process.exitCode = 1;
    return;
  }

  printJson(res.body);
}

async function cmdWait(args) {
  const server = String(getFlag(args, ['server', 's'], DEFAULT_SERVER)).replace(/\/$/, '');
  const trialId = args._[1];
  const includeResult = Boolean(getFlag(args, ['include-result'], false));
  const timeoutSec = Number(getFlag(args, ['timeoutSec'], 180));
  const intervalMs = Number(getFlag(args, ['intervalMs'], 1500));

  if (!trialId) {
    printJson({ ok: false, error: 'Usage: ctb wait <trial_id>' });
    process.exitCode = 1;
    return;
  }

  const done = await waitForCompletion({ server, trialId, intervalMs, timeoutSec });

  if (done.status !== 'done') {
    printJson(done);
    process.exitCode = 1;
    return;
  }

  if (!includeResult) {
    printJson(done);
    return;
  }

  const resultRes = await httpJson(`${server}/api/v1/trials/${trialId}/result`);
  if (!resultRes.ok) {
    printJson({ trial_id: trialId, status: done.status, result_error: resultRes.body });
    process.exitCode = 1;
    return;
  }

  printJson({ trial_id: trialId, status: done.status, result: resultRes.body });
}

async function cmdResult(args) {
  const server = String(getFlag(args, ['server', 's'], DEFAULT_SERVER)).replace(/\/$/, '');
  const trialId = args._[1];
  if (!trialId) {
    printJson({ ok: false, error: 'Usage: ctb result <trial_id>' });
    process.exitCode = 1;
    return;
  }

  const res = await httpJson(`${server}/api/v1/trials/${trialId}/result`);
  if (!res.ok) {
    printJson({ ok: false, status: res.status, error: res.body });
    process.exitCode = 1;
    return;
  }

  printJson(res.body);
}

async function cmdAsk(args) {
  const server = String(getFlag(args, ['server', 's'], DEFAULT_SERVER)).replace(/\/$/, '');
  const trialId = args._[1];
  const question = getFlag(args, ['question', 'q']);

  if (!trialId || !question) {
    printJson({ ok: false, error: 'Usage: ctb ask <trial_id> --question "..."' });
    process.exitCode = 1;
    return;
  }

  const res = await httpJson(`${server}/api/v1/trials/${trialId}/questions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: String(question) })
  });

  if (!res.ok) {
    printJson({ ok: false, status: res.status, error: res.body });
    process.exitCode = 1;
    return;
  }

  printJson(res.body);
}

async function cmdExport(args) {
  const server = String(getFlag(args, ['server', 's'], DEFAULT_SERVER)).replace(/\/$/, '');
  const trialId = args._[1];
  const formatRaw = String(getFlag(args, ['format', 'f'], 'md')).toLowerCase();
  const outPath = getFlag(args, ['out', 'o']);

  if (!trialId) {
    printJson({ ok: false, error: 'Usage: ctb export <trial_id> --format md|pdf [--out PATH]' });
    process.exitCode = 1;
    return;
  }

  const format = formatRaw === 'pdf' ? 'pdf' : 'md';
  const url = `${server}/api/v1/trials/${trialId}/export.${format}`;

  const response = await fetch(url);
  if (!response.ok) {
    const text = await response.text();
    printJson({ ok: false, status: response.status, error: text });
    process.exitCode = 1;
    return;
  }

  if (format === 'pdf') {
    if (!outPath) {
      printJson({ ok: false, error: 'PDF export requires --out <file>' });
      process.exitCode = 1;
      return;
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const absolute = path.resolve(process.cwd(), String(outPath));
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, bytes);

    printJson({ ok: true, format: 'pdf', path: absolute, bytes: bytes.byteLength });
    return;
  }

  const markdown = await response.text();
  if (outPath) {
    const absolute = path.resolve(process.cwd(), String(outPath));
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, markdown, 'utf8');
    printJson({ ok: true, format: 'md', path: absolute, chars: markdown.length });
    return;
  }

  process.stdout.write(markdown);
  if (!markdown.endsWith('\n')) process.stdout.write('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = (args._[0] || 'help').toLowerCase();

  if (command === 'help' || command === '--help' || command === '-h') {
    usage();
    return;
  }

  const handlers = {
    health: cmdHealth,
    analyze: cmdAnalyze,
    status: cmdStatus,
    wait: cmdWait,
    result: cmdResult,
    ask: cmdAsk,
    export: cmdExport
  };

  const handler = handlers[command];
  if (!handler) {
    printJson({ ok: false, error: `Unknown command: ${command}` });
    usage();
    process.exitCode = 1;
    return;
  }

  await handler(args);
}

main().catch((err) => {
  printJson({ ok: false, error: err?.message || String(err) });
  process.exitCode = 1;
});
