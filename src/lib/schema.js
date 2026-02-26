import fs from 'node:fs/promises';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

let validateFn;

function formatError(error) {
  const where = error.instancePath || '/';
  return `${where} ${error.message}`;
}

export async function getValidator(rootDir) {
  if (validateFn) return validateFn;

  const schemaPath = path.join(rootDir, 'docs', 'trial-schema.v0.json');
  const schemaRaw = await fs.readFile(schemaPath, 'utf8');
  const schema = JSON.parse(schemaRaw);

  const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: true });
  addFormats(ajv);
  validateFn = ajv.compile(schema);
  return validateFn;
}

export async function validateExtraction(rootDir, payload) {
  const validate = await getValidator(rootDir);
  const ok = validate(payload);

  return {
    ok,
    errors: ok ? [] : (validate.errors || []).map(formatError)
  };
}
