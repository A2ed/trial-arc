const $ = (id) => document.getElementById(id);

const statusEl = $('status');
const trialForm = $('trial-form');
const qaForm = $('qa-form');
const resultShell = $('result-shell');
const qaShell = $('qa-shell');

let currentTrialId = null;

function setStatus(text, kind = 'idle') {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`;
}

function fieldValue(field) {
  if (!field || field.status === 'not_found') return 'not found';
  return `${field.value}${field.status === 'uncertain' ? ' (uncertain)' : ''}`;
}

function listFields(fields = []) {
  if (!fields.length) return '- none';
  return fields.map((f) => `- ${fieldValue(f)}`).join('\n');
}

function renderTab(id, content) {
  $(`panel-${id}`).textContent = content;
}

function renderResult(data) {
  resultShell.classList.remove('hidden');
  qaShell.classList.remove('hidden');

  $('trial-title').textContent = data.metadata.title || 'Trial result';
  $('export-md').href = `/api/v1/trials/${data.trial_id}/export.md`;
  $('export-pdf').href = `/api/v1/trials/${data.trial_id}/export.pdf`;

  const chips = [
    `Score: ${data.evidence_score.score} (${data.evidence_score.band})`,
    `Citation coverage: ${(data.audit.claim_citation_coverage * 100).toFixed(1)}%`,
    `Endpoints: ${data.endpoints.length}`,
    `Schema: ${data.audit?.schema_validation?.ok ? 'pass' : 'fail'}`
  ];

  const warningCount = (data.audit.quality_gate_warnings || []).length;
  if (warningCount) chips.push(`Warnings: ${warningCount}`);

  $('summary-chips').innerHTML = chips.map((c) => `<span class="chip">${c}</span>`).join('');
  $('raw-json').textContent = JSON.stringify(data, null, 2);

  renderTab(
    'overview',
    [
      `Title: ${data.metadata.title}`,
      `DOI: ${data.metadata.doi || 'n/a'}`,
      `Journal/Year: ${data.metadata.journal} (${data.metadata.year || 'n/a'})`,
      '',
      'PICO',
      `Population: ${fieldValue(data.pico.population)}`,
      `Intervention: ${fieldValue(data.pico.intervention)}`,
      `Comparator: ${fieldValue(data.pico.comparator)}`,
      '',
      `Evidence score: ${data.evidence_score.score} (${data.evidence_score.band})`,
      `Citation coverage: ${(data.audit.claim_citation_coverage * 100).toFixed(1)}%`
    ].join('\n')
  );

  const endpointText = data.endpoints.length
    ? data.endpoints
        .map((ep) => {
          return [
            `[${ep.endpoint_type.toUpperCase()}] ${fieldValue(ep.name)}`,
            `Result: ${fieldValue(ep.result)}`,
            `Effect: ${fieldValue(ep.effect_size)}`,
            `CI: ${fieldValue(ep.confidence_interval)}`,
            `p-value: ${fieldValue(ep.p_value)}`
          ].join('\n');
        })
        .join('\n\n')
    : 'No endpoints extracted.';
  renderTab('endpoints', endpointText);

  renderTab(
    'bias',
    [
      `Randomization: ${data.risk_of_bias.randomization.flag}`,
      `Blinding: ${data.risk_of_bias.blinding.flag}`,
      `Dropout/attrition: ${data.risk_of_bias.dropout_attrition.flag}`,
      `Allocation concealment: ${data.risk_of_bias.allocation_concealment.flag}`,
      `Funding: ${fieldValue(data.risk_of_bias.funding_disclosure)}`,
      `Conflicts: ${fieldValue(data.risk_of_bias.conflict_disclosure)}`,
      '',
      `Warnings: ${(data.audit.quality_gate_warnings || []).join('; ') || 'none'}`
    ].join('\n')
  );

  renderTab(
    'applicability',
    [
      'Applies to:',
      listFields(data.clinical_relevance.applies_to),
      '',
      'May not apply to:',
      listFields(data.clinical_relevance.may_not_apply_to),
      '',
      'Caveats:',
      listFields(data.clinical_relevance.caveats)
    ].join('\n')
  );
}

async function pollUntilDone(trialId) {
  for (let i = 0; i < 120; i += 1) {
    const statusRes = await fetch(`/api/v1/trials/${trialId}/status`);
    const statusJson = await statusRes.json();

    if (statusJson.status === 'done') {
      setStatus('Analysis complete.', 'done');
      return true;
    }

    if (statusJson.status === 'failed') {
      setStatus(`Failed: ${statusJson.error || 'Unknown error'}`, 'error');
      return false;
    }

    setStatus(`Processing... (${statusJson.status})`, 'running');
    await new Promise((r) => setTimeout(r, 1200));
  }

  setStatus('Timed out waiting for analysis.', 'error');
  return false;
}

trialForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  setStatus('Submitting...', 'running');

  const doi = $('doi').value.trim();
  const pdf = $('pdf').files[0];

  if (!doi && !pdf) {
    setStatus('Provide a DOI or PDF.', 'error');
    return;
  }

  let response;

  try {
    if (pdf) {
      const formData = new FormData();
      formData.append('pdf', pdf);
      if (doi) formData.append('doi', doi);
      response = await fetch('/api/v1/trials', {
        method: 'POST',
        body: formData
      });
    } else {
      response = await fetch('/api/v1/trials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doi })
      });
    }

    const payload = await response.json();
    if (!response.ok) {
      setStatus(payload.error || 'Submission failed.', 'error');
      return;
    }

    currentTrialId = payload.trial_id;
    const done = await pollUntilDone(currentTrialId);
    if (!done) return;

    const resultRes = await fetch(`/api/v1/trials/${currentTrialId}/result`);
    const result = await resultRes.json();

    if (!resultRes.ok) {
      setStatus(result.error || 'Failed to load result.', 'error');
      return;
    }

    renderResult(result);
  } catch (error) {
    setStatus(`Error: ${error.message}`, 'error');
  }
});

qaForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!currentTrialId) return;

  const question = $('question').value.trim();
  if (!question) return;

  const answerEl = $('qa-answer');
  answerEl.textContent = 'Thinking...';

  try {
    const res = await fetch(`/api/v1/trials/${currentTrialId}/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question })
    });
    const payload = await res.json();

    if (!res.ok) {
      answerEl.textContent = payload.error || 'Failed to answer question.';
      return;
    }

    const cites = (payload.citations || []).map((c) => `[${c.section}] ${c.text}`).join('\n');
    answerEl.textContent = `${payload.answer}\n\n${cites ? `Citations:\n${cites}` : ''}`.trim();
  } catch (error) {
    answerEl.textContent = error.message;
  }
});

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    const tabId = btn.getAttribute('data-tab');
    $(`panel-${tabId}`).classList.add('active');
  });
});
