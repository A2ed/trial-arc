import { splitSentences, buildCitation } from './text.js';

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'to',
  'of',
  'for',
  'in',
  'on',
  'is',
  'are',
  'was',
  'were',
  'what',
  'which',
  'who',
  'when',
  'where',
  'why',
  'how',
  'does',
  'did',
  'do'
]);

function keywords(question) {
  return question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

function fallbackFromExtraction(question, extraction) {
  const q = question.toLowerCase();

  if (q.includes('primary') && q.includes('endpoint')) {
    const primary = extraction?.endpoints?.find((e) => e.endpoint_type === 'primary') || extraction?.endpoints?.[0];
    if (!primary) return null;

    return {
      answer: `Primary endpoint: ${primary.name?.value || 'not found'}. Result: ${primary.result?.value || 'not found'}.`,
      citations: primary.result?.citations || primary.name?.citations || []
    };
  }

  if (q.includes('efficacy') || q.includes('p-value') || q.includes('p value') || q.includes('significant')) {
    const endpoints = extraction?.endpoints || [];
    const signals = endpoints
      .filter((ep) => ep?.p_value?.value || ep?.effect_size?.value || ep?.confidence_interval?.value)
      .slice(0, 3)
      .map((ep) => {
        const name = ep?.name?.value || ep?.endpoint_type || 'endpoint';
        const effect = ep?.effect_size?.value ? `effect ${ep.effect_size.value}` : null;
        const ci = ep?.confidence_interval?.value ? `CI ${ep.confidence_interval.value}` : null;
        const p = ep?.p_value?.value ? `${ep.p_value.value}` : null;
        return `${name}: ${[effect, ci, p].filter(Boolean).join(', ')}`;
      });

    if (signals.length) {
      const citations = endpoints
        .slice(0, 3)
        .flatMap((ep) => ep?.result?.citations || [])
        .slice(0, 3);

      return {
        answer: `Key efficacy/statistical signals: ${signals.join(' | ')}`,
        citations
      };
    }
  }

  if (q.includes('population') || q.includes('who') || q.includes('patients')) {
    const pop = extraction?.pico?.population;
    if (!pop || pop.status === 'not_found') return null;

    return {
      answer: `Studied population: ${pop.value}`,
      citations: pop.citations || []
    };
  }

  if (q.includes('intervention')) {
    const v = extraction?.pico?.intervention;
    if (!v || v.status === 'not_found') return null;

    return {
      answer: `Intervention: ${v.value}`,
      citations: v.citations || []
    };
  }

  if (q.includes('comparator') || q.includes('control')) {
    const v = extraction?.pico?.comparator;
    if (!v || v.status === 'not_found') return null;

    return {
      answer: `Comparator: ${v.value}`,
      citations: v.citations || []
    };
  }

  return null;
}

export function answerQuestion({ question, sourceText, source, extraction }) {
  const terms = keywords(question);
  const sentences = splitSentences(sourceText);

  const scored = sentences
    .map((sentence) => {
      const lower = sentence.toLowerCase();
      const score = terms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
      return { sentence, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  if (!scored.length) {
    const structuredFallback = fallbackFromExtraction(question, extraction);
    if (structuredFallback) return structuredFallback;

    return {
      answer:
        'I cannot answer that from the extracted source text with confidence. Please refine the question or inspect the report tabs.',
      citations: []
    };
  }

  const joined = scored.map((s) => s.sentence).join(' ');

  return {
    answer: joined,
    citations: scored.map((s) =>
      buildCitation({ source, section: 'source_text', text: s.sentence, fullText: sourceText })
    )
  };
}
