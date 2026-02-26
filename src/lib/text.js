export function normalizeText(raw = '') {
  return raw
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function splitSentences(text = '') {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function sectionText(text = '') {
  const lower = text.toLowerCase();

  const markers = [
    { name: 'abstract', regex: /\babstract\b/i },
    { name: 'methods', regex: /\b(methods?|materials and methods?)\b/i },
    { name: 'results', regex: /\bresults?\b/i },
    { name: 'discussion', regex: /\bdiscussion\b/i },
    { name: 'conclusion', regex: /\bconclusions?\b/i }
  ];

  const hits = markers
    .map((m) => {
      const idx = lower.search(m.regex);
      return idx >= 0 ? { ...m, idx } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.idx - b.idx);

  if (!hits.length) {
    return [{ name: 'full_text', text, start: 0, end: text.length }];
  }

  const sections = [];
  for (let i = 0; i < hits.length; i += 1) {
    const start = hits[i].idx;
    const end = i < hits.length - 1 ? hits[i + 1].idx : text.length;
    sections.push({
      name: hits[i].name,
      text: text.slice(start, end).trim(),
      start,
      end
    });
  }

  return sections;
}

export function cleanValue(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .replace(/[;,.\s]+$/g, '')
    .trim();
}

export function buildCitation({ source, section, text, fullText }) {
  const snippet = cleanValue(text).slice(0, 500);
  const idx = fullText?.indexOf(text);
  const start = idx >= 0 ? idx : null;
  const end = idx >= 0 ? idx + text.length : null;

  return {
    source,
    section,
    page: null,
    span: start != null && end != null ? [start, end] : [0, 0],
    text: snippet
  };
}

export function evidenceField({ value, confidence, citations = [] }) {
  if (value == null || String(value).trim() === '') {
    return {
      value: null,
      status: 'not_found',
      confidence: 0,
      citations: []
    };
  }

  return {
    value: typeof value === 'string' ? cleanValue(value) : value,
    status: confidence >= 0.6 ? 'found' : 'uncertain',
    confidence,
    citations
  };
}

export function flagField({ flag, confidence, citations = [] }) {
  if (!flag) {
    return {
      flag: 'unclear',
      status: 'not_found',
      confidence: 0,
      citations: []
    };
  }

  return {
    flag,
    status: confidence >= 0.6 ? 'found' : 'uncertain',
    confidence,
    citations
  };
}
