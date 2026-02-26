import express from 'express';
import cors from 'cors';
import multer from 'multer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import pdfParse from 'pdf-parse';

import {
  APP_NAME,
  ROOT_DIR,
  MAX_PDF_BYTES,
  UPLOADS_DIR,
  DISCLAIMER
} from './config.js';
import {
  initStorage,
  saveJob,
  loadJob,
  saveMarkdown,
  loadMarkdown,
  pdfPath
} from './lib/storage.js';
import { normalizeText } from './lib/text.js';
import { fetchDoiMetadata } from './lib/doi.js';
import { extractTrial } from './lib/extract.js';
import { buildMarkdownBrief, writePdfFromMarkdown } from './lib/brief.js';
import { answerQuestion } from './lib/qa.js';
import { validateExtraction } from './lib/schema.js';

const PORT = process.env.PORT || 4321;

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(ROOT_DIR, 'public')));

const upload = multer({
  dest: UPLOADS_DIR,
  limits: { fileSize: MAX_PDF_BYTES }
});

async function updateJob(trialId, updater) {
  const job = await loadJob(trialId);
  const next = updater(job);
  next.updated_at = new Date().toISOString();
  await saveJob(next);
  return next;
}

async function processTrialJob({ trialId, doi, uploadedFile }) {
  await updateJob(trialId, (job) => ({ ...job, status: 'processing' }));

  try {
    let text = '';
    let metadata = {
      title: uploadedFile?.originalname || doi || 'Untitled Trial',
      year: null,
      journal: 'Unknown Journal',
      doi: doi || null,
      authors: []
    };

    let source = 'upload';

    if (doi) {
      const doiMeta = await fetchDoiMetadata(doi);
      metadata = {
        title: doiMeta.title,
        year: doiMeta.year,
        journal: doiMeta.journal,
        doi: doiMeta.doi,
        authors: doiMeta.authors
      };

      if (!doiMeta.abstract || doiMeta.abstract.trim().length < 80) {
        throw new Error(
          'DOI metadata resolved, but abstract/full text was unavailable from source. Please upload the trial PDF for reliable extraction.'
        );
      }

      text = doiMeta.abstract;
      source = `doi:${doiMeta.doi}`;
    }

    if (uploadedFile) {
      const buffer = await fs.readFile(uploadedFile.path);
      const parsed = await pdfParse(buffer);
      text = parsed.text || '';
      metadata.title = parsed.info?.Title && parsed.info?.Title !== 'untitled' ? parsed.info.Title : metadata.title;
      source = `pdf:${uploadedFile.originalname}`;
    }

    text = normalizeText(text);
    if (!text) {
      throw new Error('No extractable text found in source.');
    }

    const extraction = extractTrial({
      trialId,
      source,
      text,
      metadata
    });

    const schemaCheck = await validateExtraction(ROOT_DIR, extraction);
    if (!schemaCheck.ok) {
      throw new Error(`Schema validation failed: ${schemaCheck.errors.slice(0, 6).join('; ')}`);
    }

    extraction.audit.schema_validation = {
      ok: true,
      errors: []
    };

    const qualityGateWarnings = [];
    if (!extraction.endpoints.length) qualityGateWarnings.push('No endpoints extracted.');
    if (!extraction.endpoints.some((e) => e.endpoint_type === 'primary')) {
      qualityGateWarnings.push('No explicit primary endpoint extracted.');
    }

    const hasAnyStats = extraction.endpoints.some(
      (e) => e.effect_size?.status === 'found' || e.confidence_interval?.status === 'found' || e.p_value?.status === 'found'
    );
    if (!hasAnyStats) {
      qualityGateWarnings.push('No endpoint effect size/CI/p-value extracted; confidence is limited.');
    }

    extraction.audit.quality_gate_warnings = qualityGateWarnings;

    const markdown = buildMarkdownBrief(extraction);
    await saveMarkdown(trialId, markdown);
    await writePdfFromMarkdown(markdown, pdfPath(trialId));

    await updateJob(trialId, (job) => ({
      ...job,
      status: 'done',
      error: null,
      result: extraction
    }));

    if (uploadedFile?.path) {
      await fs.unlink(uploadedFile.path).catch(() => {});
    }
  } catch (error) {
    await updateJob(trialId, (job) => ({
      ...job,
      status: 'failed',
      error: error.message,
      result: null
    }));
  }
}

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: APP_NAME,
    disclaimer: DISCLAIMER,
    root: path.relative(process.cwd(), ROOT_DIR) || '.'
  });
});

app.post('/api/v1/trials', upload.single('pdf'), async (req, res) => {
  const doi = req.body?.doi?.trim();
  const uploadedFile = req.file;

  if (!doi && !uploadedFile) {
    return res.status(400).json({ error: 'Provide a PDF (field: pdf) or DOI (field: doi).' });
  }

  const trialId = uuidv4();
  const now = new Date().toISOString();

  const initialJob = {
    trial_id: trialId,
    status: 'queued',
    created_at: now,
    updated_at: now,
    input: {
      type: uploadedFile ? 'pdf' : 'doi',
      doi: doi || null,
      file_name: uploadedFile?.originalname || null
    },
    error: null,
    result: null
  };

  await saveJob(initialJob);

  processTrialJob({ trialId, doi, uploadedFile }).catch((err) => {
    console.error('Job processing crash', err);
  });

  return res.status(202).json({
    trial_id: trialId,
    status: 'queued',
    status_url: `/api/v1/trials/${trialId}/status`,
    result_url: `/api/v1/trials/${trialId}/result`
  });
});

app.get('/api/v1/trials/:id/status', async (req, res) => {
  try {
    const job = await loadJob(req.params.id);
    return res.json({
      trial_id: job.trial_id,
      status: job.status,
      error: job.error,
      created_at: job.created_at,
      updated_at: job.updated_at
    });
  } catch {
    return res.status(404).json({ error: 'Trial not found.' });
  }
});

app.get('/api/v1/trials/:id/result', async (req, res) => {
  try {
    const job = await loadJob(req.params.id);
    if (job.status !== 'done') {
      return res.status(409).json({ error: `Trial status is ${job.status}.` });
    }
    return res.json(job.result);
  } catch {
    return res.status(404).json({ error: 'Trial not found.' });
  }
});

app.post('/api/v1/trials/:id/questions', async (req, res) => {
  const question = req.body?.question?.trim();
  if (!question) {
    return res.status(400).json({ error: 'question is required' });
  }

  try {
    const job = await loadJob(req.params.id);
    if (job.status !== 'done' || !job.result) {
      return res.status(409).json({ error: `Trial status is ${job.status}.` });
    }

    const qa = answerQuestion({
      question,
      sourceText: job.result.source_text || '',
      source: job.result.metadata?.doi || job.result.metadata?.title || req.params.id,
      extraction: job.result
    });

    return res.json({
      trial_id: req.params.id,
      question,
      answer: qa.answer,
      citations: qa.citations
    });
  } catch {
    return res.status(404).json({ error: 'Trial not found.' });
  }
});

app.get('/api/v1/trials/:id/export.md', async (req, res) => {
  try {
    const markdown = await loadMarkdown(req.params.id);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}.md"`);
    return res.send(markdown);
  } catch {
    return res.status(404).json({ error: 'Export not found.' });
  }
});

app.get('/api/v1/trials/:id/export.pdf', async (req, res) => {
  try {
    await fs.access(pdfPath(req.params.id));
    return res.sendFile(pdfPath(req.params.id));
  } catch {
    return res.status(404).json({ error: 'PDF export not found.' });
  }
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: `PDF too large. Max ${MAX_PDF_BYTES / 1024 / 1024}MB.` });
  }

  console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
});

await initStorage();

app.listen(PORT, () => {
  console.log(`${APP_NAME} API running on http://localhost:${PORT}`);
});
