import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { DISCLAIMER } from '../config.js';

function renderEvidenceField(field) {
  if (!field) return '- not found';
  if (field.status === 'not_found') return '- not found';
  const statusBadge = field.status === 'uncertain' ? ' (uncertain)' : '';
  return `- ${field.value}${statusBadge}`;
}

function renderCitations(field) {
  const cites = field?.citations || [];
  if (!cites.length) return '- citation: not available';
  return cites
    .slice(0, 2)
    .map((c) => `- citation: [${c.section}] ${c.text.slice(0, 180)}`)
    .join('\n');
}

export function buildMarkdownBrief(payload) {
  const lines = [];

  lines.push(`# Clinical Trial Brief — ${payload.metadata.title}`);
  lines.push('');
  lines.push(`Generated: ${payload.audit.generated_at}`);
  lines.push(`DOI: ${payload.metadata.doi || 'n/a'}`);
  lines.push(`Journal/Year: ${payload.metadata.journal} (${payload.metadata.year || 'n/a'})`);
  lines.push('');

  lines.push('## Safety Notice');
  lines.push(DISCLAIMER);
  lines.push('');

  lines.push('## PICO');
  lines.push(`Population\n${renderEvidenceField(payload.pico.population)}`);
  lines.push(renderCitations(payload.pico.population));
  lines.push('');
  lines.push(`Intervention\n${renderEvidenceField(payload.pico.intervention)}`);
  lines.push(renderCitations(payload.pico.intervention));
  lines.push('');
  lines.push(`Comparator\n${renderEvidenceField(payload.pico.comparator)}`);
  lines.push(renderCitations(payload.pico.comparator));
  lines.push('');

  lines.push('## Trial Design');
  lines.push(`Type\n${renderEvidenceField(payload.design.trial_type)}`);
  lines.push(`Sample size\n${renderEvidenceField(payload.design.sample_size)}`);
  lines.push(`Follow-up\n${renderEvidenceField(payload.design.follow_up)}`);
  lines.push('');

  lines.push('## Endpoints & Stats');
  if (!payload.endpoints.length) {
    lines.push('- No endpoints confidently extracted.');
  } else {
    for (const endpoint of payload.endpoints) {
      lines.push(`### ${endpoint.endpoint_type.toUpperCase()} Endpoint`);
      lines.push(renderEvidenceField(endpoint.result));
      lines.push(renderEvidenceField(endpoint.effect_size));
      lines.push(renderEvidenceField(endpoint.confidence_interval));
      lines.push(renderEvidenceField(endpoint.p_value));
      lines.push(renderCitations(endpoint.result));
      lines.push('');
    }
  }

  lines.push('## Bias / Quality Flags');
  lines.push(`- Randomization: ${payload.risk_of_bias.randomization.flag}`);
  lines.push(`- Blinding: ${payload.risk_of_bias.blinding.flag}`);
  lines.push(`- Attrition/dropout signal: ${payload.risk_of_bias.dropout_attrition.flag}`);
  lines.push(`- Allocation concealment: ${payload.risk_of_bias.allocation_concealment.flag}`);
  lines.push(renderEvidenceField(payload.risk_of_bias.funding_disclosure));
  lines.push(renderEvidenceField(payload.risk_of_bias.conflict_disclosure));
  lines.push('');

  lines.push('## Applicability');
  if (payload.clinical_relevance.applies_to.length) {
    lines.push('Applies to:');
    payload.clinical_relevance.applies_to.forEach((f) => lines.push(renderEvidenceField(f)));
  }
  if (payload.clinical_relevance.may_not_apply_to.length) {
    lines.push('May not apply to:');
    payload.clinical_relevance.may_not_apply_to.forEach((f) => lines.push(renderEvidenceField(f)));
  }
  lines.push('');

  lines.push('## Evidence Strength');
  lines.push(`- Score: ${payload.evidence_score.score} (${payload.evidence_score.band})`);
  payload.evidence_score.rationale.forEach((r) => lines.push(renderEvidenceField(r)));
  lines.push('');

  lines.push('## Audit');
  lines.push(`- Claim citation coverage: ${(payload.audit.claim_citation_coverage * 100).toFixed(1)}%`);
  lines.push(`- Missing fields: ${payload.audit.missing_fields.join(', ') || 'none'}`);
  if (Array.isArray(payload.audit.quality_gate_warnings) && payload.audit.quality_gate_warnings.length) {
    lines.push('- Quality gate warnings:');
    payload.audit.quality_gate_warnings.forEach((w) => lines.push(`  - ${w}`));
  }

  return lines.join('\n');
}

export async function writePdfFromMarkdown(markdown, outputPath) {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    const stream = doc.pipe(createWriteStream(outputPath));

    doc.fontSize(10).text(markdown, {
      width: 500,
      align: 'left'
    });

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}
