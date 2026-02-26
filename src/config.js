import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_NAME = 'TrialArc';
export const DISCLAIMER =
  'Educational/research support only. Not medical advice. Do not use this system for diagnosis or treatment decisions.';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const JOBS_DIR = path.join(DATA_DIR, 'jobs');
export const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

export const MAX_PDF_BYTES = 50 * 1024 * 1024;
export const UNCERTAIN_THRESHOLD = 0.6;
