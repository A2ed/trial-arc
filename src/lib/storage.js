import fs from 'node:fs/promises';
import path from 'node:path';
import { JOBS_DIR, EXPORTS_DIR, UPLOADS_DIR } from '../config.js';

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

export async function initStorage() {
  await Promise.all([ensureDir(JOBS_DIR), ensureDir(EXPORTS_DIR), ensureDir(UPLOADS_DIR)]);
}

export function jobPath(trialId) {
  return path.join(JOBS_DIR, `${trialId}.json`);
}

export function markdownPath(trialId) {
  return path.join(EXPORTS_DIR, `${trialId}.md`);
}

export function pdfPath(trialId) {
  return path.join(EXPORTS_DIR, `${trialId}.pdf`);
}

export async function saveJob(job) {
  await fs.writeFile(jobPath(job.trial_id), JSON.stringify(job, null, 2), 'utf8');
}

export async function loadJob(trialId) {
  const content = await fs.readFile(jobPath(trialId), 'utf8');
  return JSON.parse(content);
}

export async function saveMarkdown(trialId, markdown) {
  await fs.writeFile(markdownPath(trialId), markdown, 'utf8');
}

export async function loadMarkdown(trialId) {
  return fs.readFile(markdownPath(trialId), 'utf8');
}
