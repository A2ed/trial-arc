import { DISCLAIMER } from '../config.js';
import {
  splitSentences,
  sectionText,
  buildCitation,
  evidenceField,
  flagField,
  cleanValue
} from './text.js';

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match;
  }
  return null;
}

function findSentence(sentences, pattern) {
  return sentences.find((s) => pattern.test(s));
}

function findSentences(sentences, pattern, limit = 3) {
  return sentences.filter((s) => pattern.test(s)).slice(0, limit);
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function dedupeBySentence(items) {
  const seen = new Set();
  const out = [];

  for (const item of items) {
    const key = item.sentence?.toLowerCase().trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }

  return out;
}

function findSectionForSentence(sentence, fullText, sections) {
  if (!sentence) return 'full_text';
  const idx = fullText.indexOf(sentence);
  if (idx < 0) return 'full_text';

  for (const section of sections) {
    if (idx >= section.start && idx <= section.end) {
      return section.name;
    }
  }

  return 'full_text';
}

function fieldFromSentence({ sentence, source, section, fullText, confidence = 0.7 }) {
  if (!sentence) {
    return evidenceField({ value: null, confidence: 0, citations: [] });
  }

  return evidenceField({
    value: sentence,
    confidence,
    citations: [
      buildCitation({
        source,
        section,
        text: sentence,
        fullText
      })
    ]
  });
}

function normalizeClinicalAbbreviations(value) {
  return cleanValue(
    String(value ?? '')
      .replace(/\bPD\b/gi, 'Parkinson disease')
      .replace(/\bCKD\b/gi, 'chronic kidney disease')
      .replace(/\bBP\b/gi, 'blood pressure')
  );
}

function fieldFromValueAndSentence({
  value,
  sentence,
  source,
  section,
  fullText,
  confidence = 0.7
}) {
  if (!value) {
    return evidenceField({ value: null, confidence: 0, citations: [] });
  }

  return evidenceField({
    value: normalizeClinicalAbbreviations(value),
    confidence,
    citations: sentence
      ? [
          buildCitation({
            source,
            section,
            text: sentence,
            fullText
          })
        ]
      : []
  });
}

const SMALL_NUM_WORDS = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19
};

const TENS_NUM_WORDS = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90
};

function wordsToNumber(input) {
  if (!input) return null;

  const tokens = String(input)
    .toLowerCase()
    .replace(/[‐‑‒–—−-]/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (!tokens.length) return null;

  let total = 0;
  let current = 0;

  for (const token of tokens) {
    if (SMALL_NUM_WORDS[token] != null) {
      current += SMALL_NUM_WORDS[token];
    } else if (TENS_NUM_WORDS[token] != null) {
      current += TENS_NUM_WORDS[token];
    } else if (token === 'hundred') {
      current = (current || 1) * 100;
    } else if (token === 'thousand') {
      total += (current || 1) * 1000;
      current = 0;
    } else if (token === 'and') {
      continue;
    } else {
      return null;
    }
  }

  const value = total + current;
  return Number.isFinite(value) && value > 0 ? value : null;
}

function normalizeStatText(sentence = '') {
  return String(sentence)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/[·•]/g, '.')
    .replace(/[\u00A0\u2007\u202F\u2009]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSampleSize(text, sentences = splitSentences(text)) {
  const candidates = [];

  const addCandidate = (value, sentence, index, score) => {
    const parsed = Number.parseInt(String(value).replace(/,/g, ''), 10);
    if (!Number.isFinite(parsed) || parsed < 10) return;
    if (parsed > 1000000) return;
    candidates.push({ value: String(parsed), sentence, index, score });
  };

  const numberWordSeq =
    '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|and)';

  for (let index = 0; index < sentences.length; index += 1) {
    const rawSentence = sentences[index];
    const sentence = normalizeStatText(rawSentence).replace(/<[^>]*>/g, ' ');
    let match;

    const metaPenalty = /\b(meta-analysis|systematic review|network meta-analysis|meta-review)\b/i.test(sentence) ? 25 : 0;

    match = sentence.match(
      /\b(?:in\s+total,?|a\s+total\s+of|total\s+of)\s*([\d,]{1,9})\s+(?:participants|patients|subjects|adults?|children|women|men|adolescents?)\b(?:[^.]{0,100})?\b(?:randomi[sz]ed|enrolled|assigned|recruited|included)\b/i
    );
    if (match) addCandidate(match[1], rawSentence, index, 108 - metaPenalty);

    match = sentence.match(
      /\b(?:enrolled|included|random(?:ly)?\s+assigned|randomi[sz]ed|assigned|recruited)\s+([\d,]{1,9})\s+(?:participants|patients|subjects|adults?|children|women|men|adolescents?)\b/i
    );
    if (match) addCandidate(match[1], rawSentence, index, 100 - metaPenalty);

    match = sentence.match(
      /\b([\d,]{1,9})\s+(?:participants|patients|subjects|adults?|children|women|men|adolescents?)\b(?:[^.]{0,80})?\b(?:randomi[sz]ed|enrolled|assigned|recruited|included)\b/i
    );
    if (match) addCandidate(match[1], rawSentence, index, 96 - metaPenalty);

    match = sentence.match(
      /\b([\d,]{1,9})\s+(?:were|was)\s+(?:randomi[sz]ed|enrolled|assigned|recruited|included)\b/i
    );
    if (match) addCandidate(match[1], rawSentence, index, 90 - metaPenalty);

    match = sentence.match(
      /\b(?:sample\s+size|enrollment|participants\s+recruited|study\s+enrolled|trial\s+enrolled)\s*(?:was|of|=|:)?\s*([\d,]{1,9})\b/i
    );
    if (match) addCandidate(match[1], rawSentence, index, 92 - metaPenalty);

    match = sentence.match(
      /\b(?:n\s*=\s*|N\s*=\s*)([\d,]{1,9})\b\s*(?:participants|patients|subjects|adults|children|women|men|adolescents)?/i
    );
    if (match) {
      let score = 76;
      if (/\b(total|overall|randomi[sz]ed|enrolled|assigned)\b/i.test(sentence)) score += 14;
      if (/\b(placebo|group|arm|cohort|subgroup)\b/i.test(sentence)) score -= 6;
      addCandidate(match[1], rawSentence, index, score - metaPenalty);
    }

    const wordCountMatch = sentence.match(
      new RegExp(
        `\\b((${numberWordSeq})(?:[\\s-]+(${numberWordSeq}))*)\\s+(?:[A-Za-z]+\\s+){0,3}(?:participants|patients|subjects|adults?|children|women|men|adolescents?)\\b(?:[^.]{0,60})?\\b(?:randomi[sz]ed|enrolled|assigned|included|recruited)\\b`,
        'i'
      )
    );
    if (wordCountMatch) {
      const wordCount = wordsToNumber(wordCountMatch[1]);
      if (wordCount) addCandidate(String(wordCount), rawSentence, index, 94 - metaPenalty);
    }

    match = sentence.match(/\b([\d,]{1,9})\s+(?:participants|patients|subjects|adults?|children|women|men|adolescents?)\b/i);
    if (match) {
      let score = 72;
      if (/(?:\bplacebo\b|\bgroup\b|\barm\b|underwent|after treatment|n\s*=|studies|trials)/i.test(sentence)) score -= 16;
      if (/\b(randomi[sz]ed|enrolled|assigned|included|recruited)\b/i.test(sentence)) score += 8;
      addCandidate(match[1], rawSentence, index, score - metaPenalty);
    }

    const nMatches = [...sentence.matchAll(/\bn\s*=\s*([\d,]{1,9})\b/gi)].map((m) =>
      Number.parseInt(String(m[1]).replace(/,/g, ''), 10)
    );
    if (nMatches.length >= 2 && /\b(randomi[sz]ed|assigned|allocation|group|arm)\b/i.test(sentence)) {
      const sum = nMatches.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
      if (sum >= 10) addCandidate(String(sum), rawSentence, index, 96 - metaPenalty);
    }

    match = sentence.match(/\b([\d,]{1,6})\s+to\s+.+?\s+and\s+([\d,]{1,6})\s+to\s+.+?(?:[.;]|$)/i);
    if (match && /\b(randomi[sz]ed|assigned)\b/i.test(sentence)) {
      const a = Number.parseInt(String(match[1]).replace(/,/g, ''), 10);
      const b = Number.parseInt(String(match[2]).replace(/,/g, ''), 10);
      if (Number.isFinite(a) && Number.isFinite(b) && a + b >= 10) {
        addCandidate(String(a + b), rawSentence, index, 94 - metaPenalty);
      }
    }

    for (const nMatch of sentence.matchAll(/\bn\s*=\s*([\d,]{1,9})\b/gi)) {
      let score = 26;
      if (/\b(placebo|group|arm|underwent|after treatment|studies|trials)\b/i.test(sentence)) score -= 6;
      addCandidate(nMatch[1], rawSentence, index, score - metaPenalty);
    }
  }

  if (!candidates.length) {
    const cleanText = normalizeStatText(text).replace(/<[^>]*>/g, ' ');
    const fallback = firstMatch(cleanText, [
      /\b(?:n\s*=\s*|total of\s+|enrolled\s+|included\s+)([\d,]{1,9})\b/i,
      /\b([\d,]{1,9})\s+(?:participants|patients|subjects|adults?|children|women|men|adolescents?)\b/i,
      new RegExp(
        `\\b((${numberWordSeq})(?:[\\s-]+(${numberWordSeq}))*)\\s+(?:participants|patients|subjects|adults?|children|women|men|adolescents?)\\b`,
        'i'
      )
    ]);

    if (fallback?.[1]) {
      const wordFallback = wordsToNumber(fallback[1]);
      return {
        value: Number.isFinite(wordFallback) ? String(wordFallback) : fallback[1],
        sentence: null
      };
    }

    return { value: null, sentence: null };
  }

  const best = [...candidates].sort((a, b) => {
    const av = Number.parseInt(a.value, 10);
    const bv = Number.parseInt(b.value, 10);
    return b.score - a.score || bv - av || a.index - b.index;
  })[0];
  return { value: best.value, sentence: best.sentence };
}

function parseFollowUp(text) {
  const m = firstMatch(text, [
    /\bfollow(?:-| )?up\s+(?:of\s+)?([\d.]+\s*(?:days?|weeks?|months?|years?))/i,
    /\bover\s+([\d.]+\s*(?:days?|weeks?|months?|years?))\b/i,
    /\bmedian follow(?:-| )?up\s*(?:was|of)?\s*([\d.]+\s*(?:days?|weeks?|months?|years?))/i
  ]);
  return m?.[1] || null;
}

function parseEffect(sentence) {
  if (!sentence) {
    return { effect: null, ci: null, p: null };
  }

  const s = normalizeStatText(sentence);

  const effect = firstMatch(s, [
    /\b(?:a?HR|a?RR|a?OR|HR|RR|OR|MD|SMD|ARR|NNT|IRR)\b\s*[,=:]?\s*([-+]?[0-9]*\.?[0-9]+)\b/i,
    /\b(?:adjusted\s+)?(hazard ratio|relative risk|risk ratio|odds ratio|incidence rate ratio|mean difference|risk difference|treatment estimate|between-group difference|group[- ]difference)\b\s*[,=:]?\s*([-+]?[0-9]*\.?[0-9]+%?)\b/i,
    /\b(mean\s+difference|treatment\s+estimate|difference|beta|β)\s*(?:of|:|=)?\s*([-+]?[0-9.]+)\b/i,
    /\b([0-9.]+)%\s+(?:vs|versus|compared with)\s+([0-9.]+)%\b/i
  ]);

  const ci = firstMatch(s, [
    /\[?\s*95%\s*(?:CI|confidence\s+interval)\s*[\],=:]?\s*([-+]?[0-9.]+\s*(?:to|[–-]|-)\s*[-+]?[0-9.]+)\s*\]?/i,
    /\b(?:CI|confidence\s+interval)\s*[,=:]?\s*\(?\s*([-+]?[0-9.]+\s*(?:to|[–-]|-)\s*[-+]?[0-9.]+)\)?/i,
    /\(([-+]?[0-9.]+\s*[–-]\s*[-+]?[0-9.]+)\)/i
  ]);

  const p = firstMatch(s, [
    /\bp\s*(?:value\s*)?[<=>]\s*0?\.?\d+/i,
    /\bp\s*(?:value\s*)?[<=>]\s*\.?\d+/i,
    /\bp\s*<\s*\.?\d+/i
  ]);

  let effectValue = effect ? cleanValue(effect[0]) : null;
  if (!effectValue) {
    const qualitative = firstMatch(s, [
      /\b(no\s+significant\s+difference)\b/i,
      /\b(significant(?:ly)?\s+(?:higher|lower|increase|decrease|improvement|reduction|difference))\b/i,
      /\b(noninferior|superior|inferior)\b/i,
      /\b(?:improved|improvement|reduced|reduction|decreased|increased|higher|lower)\b[^.]{0,80}\b(?:than|versus|vs\.?|compared with|relative to)\b/i,
      /\b(?:improved|improvement|reduced|reduction|decreased|increased|higher|lower)\b/i
    ]);
    effectValue = qualitative ? cleanValue(qualitative[0]) : null;
  }

  return {
    effect: effectValue,
    ci: ci ? cleanValue(ci[0]) : null,
    p: p ? cleanValue(p[0]) : null
  };
}

function mergeStats(mainStats, neighborStats) {
  return {
    effect: mainStats.effect || neighborStats.effect,
    ci: mainStats.ci || neighborStats.ci,
    p: mainStats.p || neighborStats.p
  };
}

function hasAnyStats(stats) {
  return Boolean(stats?.effect || stats?.ci || stats?.p);
}

function statsFromNeighbors(sentences, index, radius = 2) {
  let stats = { effect: null, ci: null, p: null };
  if (!Number.isInteger(index)) return stats;

  for (let offset = 1; offset <= radius; offset += 1) {
    for (const candidateIndex of [index - offset, index + offset]) {
      if (candidateIndex < 0 || candidateIndex >= sentences.length) continue;
      const neighborStats = parseEffect(sentences[candidateIndex]);
      stats = mergeStats(stats, neighborStats);
    }
  }

  return stats;
}

function extractGlobalStats(sentences = []) {
  const candidates = [];

  for (let index = 0; index < sentences.length; index += 1) {
    const sentence = sentences[index];
    const stats = parseEffect(sentence);
    if (!hasAnyStats(stats)) continue;

    let score = 0;
    if (/\b(primary|secondary|outcome|endpoint|result|occurred|rate|group|versus|vs\.?|compared with|difference)\b/i.test(sentence)) {
      score += 4;
    }
    if (/\b(95%|p\s*[<=>]|hazard ratio|relative risk|odds ratio|mean difference|treatment estimate)\b/i.test(sentence)) {
      score += 4;
    }
    if (/\b(meta-analysis|systematic review|network meta-analysis|meta-review|protocol)\b/i.test(sentence)) {
      score -= 4;
    }

    candidates.push({ sentence, stats, index, score });
  }

  if (!candidates.length) return null;

  return [...candidates].sort((a, b) => b.score - a.score || a.index - b.index)[0];
}

function cleanArmValue(value) {
  let out = cleanValue(value || '');
  out = out.replace(/^\d+(?::\d+)?\s+randomi[sz]ation\s+/i, '');
  out = out.replace(/^\(?\s*(?:the|a|an)\s+/i, '');
  out = out.replace(/\)\s*in\s+\d{1,6}\s+(?:participants|patients|subjects)\b.*$/i, '');
  out = out.replace(/\s+in\s+\d{1,6}\s+(?:participants|patients|subjects)\b.*$/i, '');
  out = out.replace(/\s+(?:group|arm)\b$/i, '');
  out = out.replace(/[()]/g, '');
  return normalizeClinicalAbbreviations(out);
}

function parseInterventionPhrase(sentence) {
  if (!sentence) return '';

  const match = firstMatch(sentence, [
    /\b(?:treated with|received|administered|given)\s+(.+?)(?:[.;]|$)/i,
    /\b([A-Za-z][A-Za-z0-9\-\/+ ]{2,70}?)\s+therapy\b/i,
    /\btrial of\s+([A-Za-z0-9\-\/+ ]+?)\s+(?:in|for|with|to|among|versus|vs\.?)\b/i,
    /\b(?:effectiveness|efficacy|effect|effects|impact)(?:\s+and\s+[A-Za-z-]+)?\s+of\s+([A-Za-z0-9\-\/+ ]+?)\s+(?:for|in|on|among|to)\b/i,
    /\b([A-Za-z][A-Za-z0-9\-\/+ ,]{2,80}?)\s+(?:versus|vs\.?)\s+[A-Za-z]/i,
    /\bintervention\s+(?:was|is|using|included)\s+([A-Za-z0-9\-\/+ ]+?)(?:[.;]|$)/i,
    /^(.+?)\s+(?:improves?|reduces?|decreases?|increases?|prevents?|preserves?|promotes?|enhances?)\b/i
  ]);

  return cleanArmValue(match?.[1] || '');
}

function extractInterventionFromTitle(title = '') {
  if (!title) return '';
  const t = cleanValue(title);

  if (/\b(meta-analysis|systematic review|network meta-analysis|meta-review|protocol|citation analysis)\b/i.test(t)) {
    return '';
  }

  const explicit = parseInterventionPhrase(t);
  if (explicit) return explicit;

  const titleTrialOf = t.match(/\btrial of\s+(.+?)(?:\s+(?:in|for|with|to|among)\b|:|$)/i);
  if (titleTrialOf?.[1]) return cleanArmValue(titleTrialOf[1]);

  const beforeRCT = t.match(/^(.+?)(?::\s*|\s+[-–]\s+)(?:a|an|the)?\s*(?:pilot\s+|cluster[- ]?)?randomi[sz]ed/i);
  if (beforeRCT?.[1]) {
    let candidate = cleanArmValue(beforeRCT[1]);
    const subjectVerb = candidate.match(/^(.+?)\s+(?:improves?|reduces?|decreases?|increases?|prevents?|preserves?|promotes?|enhances?)\b/i);
    if (subjectVerb?.[1]) candidate = cleanArmValue(subjectVerb[1]);
    const vs = candidate.match(/^(.+?)\s+(?:versus|vs\.?)\s+/i);
    if (vs?.[1]) candidate = cleanArmValue(vs[1]);
    if (candidate && candidate.length <= 90) return candidate;
  }

  return '';
}

function parseComparatorPhrase(sentence) {
  if (!sentence) return '';

  const explicit = sentence.match(/\b(placebo|control|usual care|standard care|standard treatment|comparator|sham|wait[- ]list|attention control)\b/i);
  if (explicit?.[1]) return cleanArmValue(explicit[1]);

  const vs = sentence.match(/\b(?:versus|vs\.?)\s+(.+?)(?:[.;]|$)/i);
  if (vs?.[1]) return cleanArmValue(vs[1]);

  const compared = sentence.match(/\bcompared\s+with\s+(.+?)(?:[.;]|$)/i);
  if (compared?.[1]) return cleanArmValue(compared[1]);

  return '';
}

function inferComparatorFromContext(sentences = [], title = '') {
  const titleComparator = parseComparatorPhrase(title);
  if (titleComparator) return titleComparator;

  const text = [title, ...sentences.slice(0, 8)].join(' ');

  const controlGroup = text.match(/\b(control|comparison)\s+group\b/i);
  if (controlGroup?.[0]) return cleanArmValue(controlGroup[0]);

  const interventionVsControl = text.match(/\bintervention\s+(?:and|vs\.?|versus)\s+(control|comparison)\b/i);
  if (interventionVsControl?.[1]) return cleanArmValue(`${interventionVsControl[1]} group`);

  if (/\b(randomized\s+controlled\s+trial|controlled\s+trial)\b/i.test(text)) {
    return 'control';
  }

  return '';
}

function isLikelyPopulationValue(value = '') {
  const v = String(value).toLowerCase();
  if (!v || v.length < 3) return false;
  if (v.length > 120) return false;

  return /\b(patients?|participants?|subjects?|adults?|children|adolescents?|infants?|neonates?|women|men|pregnan|smokers?|caregivers?|teachers?|employees?|surgeons?|donors?|refugees?|students?|survivors?|families|veterans|athletes)\b/.test(
    v
  );
}

function parsePopulationPhrase(sentence) {
  if (!sentence) return '';

  const patterns = [
    /\bamong\s+([^:;,.]{3,110})/i,
    /\bin\s+([^:;,.]{3,110})/i,
    /\bfor\s+([^:;,.]{3,110})/i,
    /\bof\s+([^:;,.]{3,110})/i
  ];

  for (const pattern of patterns) {
    const m = sentence.match(pattern);
    const candidate = cleanValue(m?.[1] || '');
    if (!candidate) continue;

    const trimmed = candidate
      .replace(/\b(with|who|during|at|using|from|undergoing|receiving)\b.*$/i, '')
      .replace(/^the\s+/i, '')
      .trim();

    if (isLikelyPopulationValue(trimmed)) return normalizeClinicalAbbreviations(trimmed);
  }

  return '';
}

function fallbackArmFromSentence(sentence) {
  if (!sentence) return '';
  const value = cleanArmValue(sentence);
  if (!value) return '';
  if (value.length > 90) return '';
  if (/\b(background|objective|methods?|results?|conclusion|meta-analysis|protocol)\b/i.test(value)) return '';
  if (!/\b(treatment|therapy|drug|intervention|program|training|exercise|diet|stimulation|injection|surgery|app|care|counseling|acupuncture|block|music|ventilation|ai|digital|telemedicine|probiotic|supplement|education)\b/i.test(value)) {
    return '';
  }
  return value;
}

function addArmCandidate(candidates, { intervention, comparator, sentence, index, score }) {
  let interventionValue = cleanArmValue(intervention);
  let comparatorValue = cleanArmValue(comparator);
  if (!interventionValue && !comparatorValue) return;

  const comparatorPattern = /\b(placebo|control|usual care|standard care|standard treatment)\b/i;
  if (comparatorPattern.test(interventionValue) && !comparatorPattern.test(comparatorValue)) {
    [interventionValue, comparatorValue] = [comparatorValue, interventionValue];
  }

  let adjusted = score;
  if (comparatorPattern.test(comparatorValue)) adjusted += 6;
  if (!comparatorValue) adjusted -= 4;
  if (interventionValue.length < 3) adjusted -= 8;

  candidates.push({
    intervention: interventionValue,
    comparator: comparatorValue,
    sentence,
    index,
    score: adjusted
  });
}

function extractInterventionComparator(sentences, title = '') {
  const candidates = [];
  const candidateSentences = title ? [title, ...sentences] : sentences;

  for (let i = 0; i < candidateSentences.length; i += 1) {
    const sentence = candidateSentences[i];
    const index = title ? i - 1 : i;
    let match;

    match = sentence.match(
      /\b(?:assigned|random(?:ly)?\s+assigned|allocated)\b[^.]*?\bto\s+(.+?)\s+(?:or|versus|vs\.?)\s+(.+?)(?:[.;]|$)/i
    );
    if (match) addArmCandidate(candidates, { intervention: match[1], comparator: match[2], sentence, index, score: 95 });

    match = sentence.match(/\b([A-Za-z][A-Za-z0-9\-\/+ ,]{2,80}?)\s+(?:versus|vs\.?)\s+([A-Za-z][A-Za-z0-9\-\/+ ,]{2,80}?)(?:[.;]|$)/i);
    if (match) addArmCandidate(candidates, { intervention: match[1], comparator: match[2], sentence, index, score: 82 });

    match = sentence.match(/\bcompare[sd]?\s+(?:with|to)\s+(.+?)(?:[.;]|$)/i);
    if (match) addArmCandidate(candidates, { intervention: parseInterventionPhrase(sentence), comparator: match[1], sentence, index, score: 68 });

    if (/\b(random|assign|allocation|target)\b/i.test(sentence)) {
      match = sentence.match(/\bto\s+(.+?)\s+or\s+(.+?)(?:[.;]|$)/i);
      if (match) {
        addArmCandidate(candidates, { intervention: match[1], comparator: match[2], sentence, index, score: 84 });
      }
    }

    match = sentence.match(/\brandomi[sz]ation\s+(.+?)\s+(?:vs\.?|versus)\s+(.+?)(?:[),.;]|$)/i);
    if (match) addArmCandidate(candidates, { intervention: match[1], comparator: match[2], sentence, index, score: 90 });

    match = sentence.match(
      /\b([A-Za-z][A-Za-z0-9\-\/+ ]{2,70}?)\s+therapy\b[^.]*?\bthan\s+(placebo|usual care|standard care|control)\b/i
    );
    if (match) addArmCandidate(candidates, { intervention: match[1], comparator: match[2], sentence, index, score: 88 });

    match = sentence.match(/\b(\d{1,4})\s+to\s+(.+?)\s+and\s+(\d{1,4})\s+to\s+(.+?)(?:[.;]|$)/i);
    if (match) {
      const armA = cleanArmValue(match[2]);
      const armB = cleanArmValue(match[4]);
      const armAIsComparator = /\b(placebo|control|usual care|standard)\b/i.test(armA);
      const armBIsComparator = /\b(placebo|control|usual care|standard)\b/i.test(armB);

      if (armAIsComparator && !armBIsComparator) {
        addArmCandidate(candidates, { intervention: armB, comparator: armA, sentence, index, score: 83 });
      } else if (armBIsComparator && !armAIsComparator) {
        addArmCandidate(candidates, { intervention: armA, comparator: armB, sentence, index, score: 83 });
      } else {
        addArmCandidate(candidates, { intervention: armA, comparator: armB, sentence, index, score: 74 });
      }
    }

    match = sentence.match(/\btrial of\s+([A-Za-z0-9\-\/+ ]+?)\s+(?:in|for|with)\b/i);
    if (match && /\bplacebo-controlled\b/i.test(sentence)) {
      addArmCandidate(candidates, { intervention: match[1], comparator: 'placebo', sentence, index, score: 76 });
    }
  }

  if (!candidates.length) return null;

  return [...candidates].sort((a, b) => b.score - a.score || a.index - b.index)[0];
}

function inferEndpointNameFromSentence(sentence) {
  const lead = sentence.match(
    /^\s*(?:mean\s+)?([A-Za-zΔ0-9\-\s\/%()]+?)\s+(?:was|were|is|are|increased|reduced|improved|deteriorated|occurred|showed|demonstrated)\b/i
  );
  const phrase = cleanValue(lead?.[1] || '');

  if (phrase && phrase.length >= 4 && phrase.length <= 90) {
    return phrase;
  }

  if (/cadence/i.test(sentence)) return 'cadence';
  if (/MDS-UPDRS/i.test(sentence)) return 'MDS-UPDRS-III';
  if (/gibbs free energy|Δg/i.test(sentence)) return 'midbrain Gibbs free energy of ATP hydrolysis';
  if (/inorganic phosphate/i.test(sentence)) return 'midbrain inorganic phosphate';

  return '';
}

function extractEndpointName(sentence, type) {
  const primaryLabel = sentence.match(/\b(primary(?:\s+\w+){0,2}\s+(?:outcome|endpoint))\b/i);
  const secondaryLabel = sentence.match(/\b(secondary(?:\s+\w+){0,2}\s+(?:outcome|endpoint))\b/i);

  const primaryDetail =
    sentence.match(
      /\bprimary(?:\s+\w+){0,2}\s+(?:outcome|endpoint)\s*(?:was|were|included|include|of|:)\s*(.+?)(?:\.|;|,\s+and|,\s+with|$)/i
    ) || null;
  const secondaryDetail =
    sentence.match(
      /\bsecondary(?:\s+\w+){0,2}\s+(?:outcome|endpoint)\s*(?:was|were|included|include|of|:)\s*(.+?)(?:\.|;|,\s+and|,\s+with|$)/i
    ) || null;

  const detail = cleanValue((type === 'primary' ? primaryDetail : secondaryDetail)?.[1] || '');
  if (detail && detail.length <= 140) {
    if (type === 'safety' || /\b(safety|tolerability|adverse)\b/i.test(detail)) return detail;
  }

  const label = cleanValue((type === 'primary' ? primaryLabel : secondaryLabel)?.[1] || '');
  if (label) return label;

  const generic = /(?:outcome|endpoint)(?:s)?\s*(?:was|were|included|of|:)?\s*(.+?)(?:\.|;|,\s+and|$)/i;
  const pattern = generic;
  const match = sentence.match(pattern);
  const value = cleanValue(match?.[1] || '');

  if (value && value.length <= 140) return value;

  const comparative = sentence.match(
    /resulted in\s+(.+?)\s+(?:than|vs\.?|versus|compared with|at\s+\d+\s*(?:months?|weeks?|years?))/i
  );
  if (comparative?.[1]) return cleanValue(comparative[1]);

  const inferred = inferEndpointNameFromSentence(sentence);
  if (inferred) return inferred;

  if (/composite outcome/i.test(sentence)) return 'composite outcome';
  if (/motor disability/i.test(sentence)) return 'motor disability progression';
  if (/mortality/i.test(sentence)) return 'mortality outcome';
  if (/hospitalization/i.test(sentence)) return 'hospitalization outcome';

  return `${type} endpoint`;
}

function scoreResultSentence(sentence, endpointName, preferSafetyLanguage = false) {
  let score = 0;

  if (/\b(occurred|reduced|increased|improved|deteriorated|resulted in|lower rate|higher rate|benefit|harm)\b/i.test(sentence)) {
    score += 4;
  }

  if (/\b(hazard ratio|relative risk|odds ratio|treatment estimate|mean difference|95%\s*ci|p\s*[<=>])\b/i.test(sentence)) {
    score += 4;
  }

  if (/\b(placebo|control|group)\b/i.test(sentence)) {
    score += 1;
  }

  if (preferSafetyLanguage && /\b(safe|well tolerated|tolerated|adverse events?)\b/i.test(sentence)) {
    score += 10;
  }

  if (/\b(longer and larger trials|future studies|further trials|needed to determine)\b/i.test(sentence)) {
    score -= 6;
  }

  if (endpointName) {
    const anchorTerms = endpointName
      .split(/\s+/)
      .map((t) => t.toLowerCase())
      .filter((t) => t.length >= 5 && !['outcome', 'endpoint', 'primary', 'secondary'].includes(t))
      .slice(0, 4);

    for (const term of anchorTerms) {
      if (new RegExp(`\\b${escapeRegex(term)}\\b`, 'i').test(sentence)) score += 2;
    }
  }

  return score;
}

function selectEndpointResultSentence({ sentence, index, sentences, endpointName }) {
  const isDefinition =
    /\b(?:primary|secondary)(?:\s+\w+){0,2}\s+(?:outcome|endpoint)\s*(?:was|were|included|include|of|:)\b/i.test(sentence);
  const prefersSafetyLanguage = /\b(safety|tolerability)\b/i.test(endpointName) || /\b(safety|tolerability)\b/i.test(sentence);

  let bestNeighbor = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let offset = 1; offset <= 5; offset += 1) {
    const neighborIndex = index + offset;
    if (neighborIndex >= sentences.length) break;
    const candidate = sentences[neighborIndex];
    if (!candidate) continue;

    if (/\b(?:primary|secondary)(?:\s+\w+){0,2}\s+(?:outcome|endpoint)\s*(?:was|were|included|include|of|:)\b/i.test(candidate)) {
      break;
    }

    const score = scoreResultSentence(candidate, endpointName, prefersSafetyLanguage);
    if (score > bestScore) {
      bestScore = score;
      bestNeighbor = candidate;
    }
  }

  if (isDefinition && bestNeighbor && bestScore >= 5) {
    return cleanValue(`${sentence} ${bestNeighbor}`);
  }

  if (/\bprimary(?:\s+\w+){0,2}\s+(?:outcome|endpoint)\s+occurred\b/i.test(sentence)) {
    const previous = sentences[index - 1];
    if (previous && /\bprimary(?:\s+\w+){0,2}\s+(?:outcome|endpoint)\b/i.test(previous)) {
      return cleanValue(`${previous} ${sentence}`);
    }
  }

  return sentence;
}

function buildEndpointCandidates(sentences) {
  const candidates = [];

  for (let index = 0; index < sentences.length; index += 1) {
    const sentence = sentences[index];
    const lower = sentence.toLowerCase();

    if (/\ba randomized trial of\b/i.test(lower) || /\babstract\b/i.test(lower)) continue;

    const hasStats =
      /\b(hr|rr|or|hazard ratio|relative risk|odds ratio|treatment estimate|mean difference|95%\s*ci|p\s*[<=>])\b/i.test(
        sentence
      ) ||
      /\b(significant|noninferior|superior|reduced|increased)\b/i.test(sentence);

    const hasEndpointSignal = /\b(outcome|endpoint|mortality|hospitalization|adverse event|event rate)\b/i.test(sentence);

    if (!hasStats && !hasEndpointSignal) continue;

    let type = 'other';
    if (/\bprimary(?:\s+\w+){0,2}\s+(outcome|endpoint)\b/i.test(sentence)) type = 'primary';
    else if (/\bsecondary(?:\s+\w+){0,2}\s+(outcome|endpoint)\b/i.test(sentence)) type = 'secondary';
    else if (/\b(safety outcome|adverse event|serious adverse event)\b/i.test(sentence)) type = 'safety';

    candidates.push({ type, sentence, index, hasStats, hasEndpointSignal });
  }

  let deduped = dedupeBySentence(candidates);

  if (!deduped.length) {
    const scoredFallbacks = sentences.map((sentence, index) => {
      let score = 0;
      if (/\b(results?|outcome|endpoint|event|mortality|hospitalization)\b/i.test(sentence)) score += 3;
      if (/\b(resulted in|reduced|increased|difference|benefit|harm|placebo|versus|vs\.?|compared with)\b/i.test(sentence)) score += 4;
      if (/\bat\s+\d+\s*(months?|weeks?|years?)\b/i.test(sentence)) score += 2;
      if (/\bphase\s*\d\b/i.test(sentence)) score += 1;
      if (/\b(longer and larger trials|further trials|needed to determine|future studies)\b/i.test(sentence)) score -= 4;
      return { sentence, index, score };
    });

    const fallback = [...scoredFallbacks].sort((a, b) => b.score - a.score || b.sentence.length - a.sentence.length)[0];

    if (fallback?.sentence) {
      deduped.push({
        type: 'primary',
        sentence: fallback.sentence,
        index: fallback.index,
        hasStats: /\b(hr|rr|or|95%\s*ci|p\s*[<=>])\b/i.test(fallback.sentence),
        hasEndpointSignal: /\b(outcome|endpoint|event|results?)\b/i.test(fallback.sentence),
        fallback: true
      });
    }
  }

  const hasPrimary = deduped.some((d) => d.type === 'primary');
  if (!hasPrimary && deduped.length) {
    const preferred = deduped.find((d) => d.hasStats) || deduped[0];
    preferred.type = 'primary';
  }

  return deduped.slice(0, 4);
}

function scoreEvidence({ riskOfBias, endpoints, citationCoverage }) {
  let score = 55;

  const randomization = riskOfBias.randomization?.flag;
  const blinding = riskOfBias.blinding?.flag;
  const dropout = riskOfBias.dropout_attrition?.flag;
  const concealment = riskOfBias.allocation_concealment?.flag;

  if (randomization === 'present') score += 10;
  if (blinding === 'present') score += 8;
  if (dropout === 'present') score += 4;
  if (concealment === 'present') score += 5;

  const hasPrimary = endpoints.some((e) => e.endpoint_type === 'primary' && e.result?.status !== 'not_found');
  if (hasPrimary) score += 10;

  const endpointHasStats = endpoints.some(
    (e) => e.effect_size?.status === 'found' || e.confidence_interval?.status === 'found' || e.p_value?.status === 'found'
  );
  if (endpointHasStats) score += 8;

  if (citationCoverage < 1) score = Math.min(score, 59);
  if (!hasPrimary) score = Math.min(score, 59);

  if ([randomization, blinding, dropout, concealment].filter((v) => v === 'unclear').length >= 2) {
    score -= 10;
  }

  score = Math.max(0, Math.min(100, score));

  let band = 'low';
  if (score >= 80) band = 'very_high';
  else if (score >= 60) band = 'high';
  else if (score >= 40) band = 'moderate';

  return { score, band };
}

function flattenClaimFields(payload) {
  const claims = [];

  claims.push(payload?.pico?.population, payload?.pico?.intervention, payload?.pico?.comparator);
  claims.push(...(payload?.pico?.outcomes || []));

  claims.push(
    payload?.design?.trial_type,
    payload?.design?.sample_size,
    payload?.design?.follow_up,
    payload?.risk_of_bias?.funding_disclosure,
    payload?.risk_of_bias?.conflict_disclosure,
    payload?.risk_of_bias?.summary
  );

  for (const endpoint of payload?.endpoints || []) {
    claims.push(endpoint.name, endpoint.result, endpoint.effect_size, endpoint.confidence_interval, endpoint.p_value);
  }

  for (const item of payload?.clinical_relevance?.applies_to || []) claims.push(item);
  for (const item of payload?.clinical_relevance?.may_not_apply_to || []) claims.push(item);

  return claims.filter(Boolean);
}

function boolFlag(sentences, positivePattern, unknownPattern) {
  const positive = findSentence(sentences, positivePattern);
  if (positive) return { flag: 'present', sentence: positive, confidence: 0.8 };

  const unclear = unknownPattern ? findSentence(sentences, unknownPattern) : null;
  if (unclear) return { flag: 'unclear', sentence: unclear, confidence: 0.55 };

  return { flag: 'unclear', sentence: null, confidence: 0 };
}

export function extractTrial({ trialId, source, text, metadata }) {
  const sections = sectionText(text);
  const allSentences = splitSentences(text);
  const titleSentences = splitSentences(metadata?.title || '');

  const populationSentence = findSentence(
    allSentences,
    /\b(adults?|children|patients|participants|subjects|outpatients|inpatients|women|men|adolescents?|infants?|neonates?|smokers?|refugees?|students?|employees?|teachers?|surgeons?|survivors?|families|athletes|veterans)\b/i
  );
  const populationCueSentence = findSentence(
    allSentences,
    /\b(among|in|for)\b[^.]{0,120}\b(women|men|adults?|children|adolescents?|infants?|smokers?|employees?|teachers?|surgeons?|refugees?|students?|survivors?|families|veterans|athletes|patients?|participants?)\b/i
  );
  const armExtraction = extractInterventionComparator(allSentences, metadata?.title || '');

  const firstInterventionSentence = findSentence(
    allSentences,
    /\b(intervention|assigned(?:\s+\w+){0,2}\s+to|received|treated with|administered|therapy)\b/i
  );
  const firstComparatorSentence = findSentence(
    allSentences,
    /\b(placebo|control|usual care|standard care|standard treatment|comparator|versus|vs\.?\b|compared with|sham)\b/i
  );

  const outcomeSentences = findSentences(
    allSentences,
    /\b(primary(?:\s+\w+){0,2}\s+outcome|secondary(?:\s+\w+){0,2}\s+outcome|endpoint|mortality|hospitalization|adverse event|event rate)\b/i,
    6
  );

  const designSentence = findSentence(
    allSentences,
    /\b(randomized|double-blind|single-blind|open-label|multicenter|parallel-group|controlled trial)\b/i
  );

  const sampleSizeMatch = parseSampleSize(text, [...titleSentences, ...allSentences]);
  const sampleSizeRaw = sampleSizeMatch.value;
  const followUpRaw = parseFollowUp(text);

  const inclusionHits = findSentences(allSentences, /\b(included|eligible|inclusion criteria)\b/i, 3);
  const exclusionHits = findSentences(allSentences, /\b(excluded|exclusion criteria|not eligible)\b/i, 3);

  const endpointCandidates = buildEndpointCandidates(allSentences);
  if (!endpointCandidates.length && outcomeSentences.length) {
    endpointCandidates.push({
      type: 'primary',
      sentence: outcomeSentences[0],
      index: allSentences.indexOf(outcomeSentences[0]),
      hasStats: false,
      hasEndpointSignal: true
    });
  }

  const globalStats = extractGlobalStats(allSentences);

  const randomizationFlag = boolFlag(
    allSentences,
    /\brandomi[sz]ed|randomly assigned\b/i,
    /\brandomi[sz]ation not|unclear random/i
  );
  const blindingFlag = boolFlag(
    allSentences,
    /\bdouble-blind|single-blind|blinded\b/i,
    /\bopen-label|not blinded\b/i
  );
  const dropoutFlag = boolFlag(
    allSentences,
    /\bdropout|attrition|lost to follow-up\b/i,
    /\bnot reported attrition\b/i
  );
  const concealmentFlag = boolFlag(
    allSentences,
    /\ballocation concealment|concealed allocation\b/i,
    /\ballocation concealment (?:not|unclear)\b/i
  );

  const fundingSentence = findSentence(allSentences, /\bfunded by|funding|supported by\b/i);
  const conflictSentence = findSentence(allSentences, /\bconflict of interest|disclosure|competing interests\b/i);

  const sourceSection = sections[0]?.name || 'full_text';

  const titlePopulation = parsePopulationPhrase(metadata?.title || '');
  const titleIntervention = extractInterventionFromTitle(metadata?.title || '');
  const populationValue = populationSentence || parsePopulationPhrase(populationCueSentence || '') || titlePopulation;
  const populationEvidenceSentence = populationSentence || populationCueSentence || (titlePopulation ? metadata?.title : null);

  const populationField = fieldFromValueAndSentence({
    value: populationValue,
    sentence: populationEvidenceSentence,
    source,
    section: findSectionForSentence(populationEvidenceSentence, text, sections) || sourceSection,
    fullText: text,
    confidence: populationValue ? (populationSentence ? 0.74 : 0.68) : 0
  });

  const interventionValue =
    armExtraction?.intervention ||
    parseInterventionPhrase(firstInterventionSentence) ||
    parseInterventionPhrase(metadata?.title || '') ||
    titleIntervention ||
    fallbackArmFromSentence(firstInterventionSentence);
  const interventionEvidenceSentence =
    armExtraction?.sentence || firstInterventionSentence || (interventionValue ? metadata?.title : null);
  const interventionField = fieldFromValueAndSentence({
    value: interventionValue,
    sentence: interventionEvidenceSentence,
    source,
    section: findSectionForSentence(interventionEvidenceSentence, text, sections) || sourceSection,
    fullText: text,
    confidence: interventionValue ? (armExtraction?.intervention ? 0.82 : 0.7) : 0
  });

  const inferredComparator = inferComparatorFromContext(allSentences, metadata?.title || '');
  const comparatorValue =
    armExtraction?.comparator ||
    parseComparatorPhrase(firstComparatorSentence) ||
    parseComparatorPhrase(metadata?.title || '') ||
    inferredComparator;
  const comparatorEvidenceSentence =
    armExtraction?.sentence || firstComparatorSentence || (inferredComparator ? metadata?.title : null);
  const comparatorField = fieldFromValueAndSentence({
    value: comparatorValue,
    sentence: comparatorEvidenceSentence,
    source,
    section: findSectionForSentence(comparatorEvidenceSentence, text, sections) || sourceSection,
    fullText: text,
    confidence: comparatorValue ? (armExtraction?.comparator ? 0.8 : 0.68) : 0
  });

  const outcomeFields = outcomeSentences.map((sentence) =>
    fieldFromSentence({
      sentence,
      source,
      section: findSectionForSentence(sentence, text, sections),
      fullText: text,
      confidence: 0.72
    })
  );

  const trialTypeField = fieldFromSentence({
    sentence: designSentence,
    source,
    section: 'methods',
    fullText: text,
    confidence: designSentence ? 0.75 : 0
  });

  const sampleSizeField = evidenceField({
    value: sampleSizeRaw,
    confidence: sampleSizeRaw ? 0.8 : 0,
    citations: sampleSizeRaw
      ? [
          buildCitation({
            source,
            section: 'methods',
            text: sampleSizeMatch.sentence || sampleSizeRaw,
            fullText: text
          })
        ]
      : []
  });

  const followUpField = evidenceField({
    value: followUpRaw,
    confidence: followUpRaw ? 0.72 : 0,
    citations: followUpRaw
      ? [buildCitation({ source, section: 'methods', text: followUpRaw, fullText: text })]
      : []
  });

  const inclusionFields = inclusionHits.map((s) =>
    fieldFromSentence({ sentence: s, source, section: 'methods', fullText: text, confidence: 0.68 })
  );

  const exclusionFields = exclusionHits.map((s) =>
    fieldFromSentence({ sentence: s, source, section: 'methods', fullText: text, confidence: 0.68 })
  );

  const endpoints = endpointCandidates.map(({ type, sentence, index, hasStats, hasEndpointSignal, fallback }) => {
    const section = findSectionForSentence(sentence, text, sections);
    const endpointName = extractEndpointName(sentence, type);
    const resultSentence = selectEndpointResultSentence({ sentence, index, sentences: allSentences, endpointName });

    const localStats = parseEffect(resultSentence);
    const neighborRadius = hasAnyStats(localStats) ? 2 : type === 'primary' ? 4 : 3;
    const neighborStats = statsFromNeighbors(allSentences, index, neighborRadius);
    let stats = hasAnyStats(localStats) ? localStats : mergeStats(localStats, neighborStats);

    const usedGlobalFallback = !hasAnyStats(stats) && hasAnyStats(globalStats?.stats);
    if (usedGlobalFallback) {
      stats = mergeStats(stats, globalStats.stats);
    }

    const statSentence = usedGlobalFallback ? globalStats?.sentence || resultSentence : resultSentence;

    const confidenceBase = fallback ? 0.58 : hasStats ? 0.8 : hasEndpointSignal ? 0.72 : 0.64;

    return {
      name: evidenceField({
        value: endpointName,
        confidence: endpointName !== `${type} endpoint` ? confidenceBase : confidenceBase - 0.08,
        citations: [buildCitation({ source, section, text: sentence, fullText: text })]
      }),
      endpoint_type: type,
      result: fieldFromValueAndSentence({
        value: resultSentence,
        sentence,
        source,
        section,
        fullText: text,
        confidence: confidenceBase
      }),
      effect_size: evidenceField({
        value: stats.effect,
        confidence: stats.effect ? (usedGlobalFallback ? 0.66 : 0.78) : 0,
        citations: stats.effect
          ? [buildCitation({ source, section, text: statSentence, fullText: text })]
          : []
      }),
      confidence_interval: evidenceField({
        value: stats.ci,
        confidence: stats.ci ? (usedGlobalFallback ? 0.64 : 0.76) : 0,
        citations: stats.ci
          ? [buildCitation({ source, section, text: statSentence, fullText: text })]
          : []
      }),
      p_value: evidenceField({
        value: stats.p,
        confidence: stats.p ? (usedGlobalFallback ? 0.64 : 0.76) : 0,
        citations: stats.p
          ? [buildCitation({ source, section, text: statSentence, fullText: text })]
          : []
      })
    };
  });

  const risk_of_bias = {
    randomization: flagField({
      flag: randomizationFlag.flag,
      confidence: randomizationFlag.confidence,
      citations: randomizationFlag.sentence
        ? [buildCitation({ source, section: 'methods', text: randomizationFlag.sentence, fullText: text })]
        : []
    }),
    blinding: flagField({
      flag: blindingFlag.flag,
      confidence: blindingFlag.confidence,
      citations: blindingFlag.sentence
        ? [buildCitation({ source, section: 'methods', text: blindingFlag.sentence, fullText: text })]
        : []
    }),
    dropout_attrition: flagField({
      flag: dropoutFlag.flag,
      confidence: dropoutFlag.confidence,
      citations: dropoutFlag.sentence
        ? [buildCitation({ source, section: 'results', text: dropoutFlag.sentence, fullText: text })]
        : []
    }),
    allocation_concealment: flagField({
      flag: concealmentFlag.flag,
      confidence: concealmentFlag.confidence,
      citations: concealmentFlag.sentence
        ? [buildCitation({ source, section: 'methods', text: concealmentFlag.sentence, fullText: text })]
        : []
    }),
    funding_disclosure: fieldFromSentence({
      sentence: fundingSentence,
      source,
      section: 'funding',
      fullText: text,
      confidence: fundingSentence ? 0.7 : 0
    }),
    conflict_disclosure: fieldFromSentence({
      sentence: conflictSentence,
      source,
      section: 'funding',
      fullText: text,
      confidence: conflictSentence ? 0.68 : 0
    }),
    summary: evidenceField({
      value: `Randomization: ${randomizationFlag.flag}; Blinding: ${blindingFlag.flag}; Attrition signal: ${dropoutFlag.flag}; Allocation concealment: ${concealmentFlag.flag}`,
      confidence: 0.72,
      citations: []
    })
  };

  const clinical_relevance = {
    applies_to: [
      fieldFromValueAndSentence({
        value: populationValue,
        sentence: populationEvidenceSentence,
        source,
        section: 'population',
        fullText: text,
        confidence: populationValue ? 0.7 : 0
      })
    ].filter((x) => x.status !== 'not_found'),
    may_not_apply_to: exclusionFields,
    caveats: [
      evidenceField({
        value:
          'Applicability may be limited when patient characteristics or care settings differ from trial inclusion criteria.',
        confidence: 0.62,
        citations: inclusionFields[0]?.citations || []
      })
    ]
  };

  const payloadBase = {
    trial_id: trialId,
    metadata: {
      title: metadata.title || 'Unknown Trial',
      year: metadata.year ?? null,
      journal: metadata.journal || 'Unknown Journal',
      doi: metadata.doi ?? null,
      authors: metadata.authors || []
    },
    pico: {
      population: populationField,
      intervention: interventionField,
      comparator: comparatorField,
      outcomes: outcomeFields
    },
    design: {
      trial_type: trialTypeField,
      sample_size: sampleSizeField,
      follow_up: followUpField,
      inclusion_highlights: inclusionFields,
      exclusion_highlights: exclusionFields
    },
    endpoints,
    risk_of_bias,
    clinical_relevance,
    evidence_score: {
      score: 0,
      band: 'low',
      rationale: []
    },
    disclaimer: DISCLAIMER,
    audit: {
      generated_at: new Date().toISOString(),
      model: 'rule-based-v0.2',
      claim_citation_coverage: 0,
      missing_fields: []
    },
    source_text: text
  };

  const claimFields = flattenClaimFields(payloadBase);
  const covered = claimFields.filter((field) => (field?.citations || []).length > 0).length;
  const citationCoverage = claimFields.length ? covered / claimFields.length : 0;

  const { score, band } = scoreEvidence({
    riskOfBias: risk_of_bias,
    endpoints,
    citationCoverage
  });

  const rationale = [
    evidenceField({
      value: `Citation coverage ${(citationCoverage * 100).toFixed(1)}% across extracted claims.`,
      confidence: 0.8,
      citations: []
    }),
    evidenceField({
      value: `Primary endpoint ${endpoints.some((e) => e.endpoint_type === 'primary') ? 'detected' : 'not confidently detected'}.`,
      confidence: 0.74,
      citations: endpoints[0]?.result?.citations || []
    }),
    evidenceField({
      value: `Bias profile: randomization ${risk_of_bias.randomization.flag}, blinding ${risk_of_bias.blinding.flag}, attrition ${risk_of_bias.dropout_attrition.flag}.`,
      confidence: 0.7,
      citations: []
    })
  ];

  payloadBase.evidence_score = { score, band, rationale };
  payloadBase.audit.claim_citation_coverage = Number(citationCoverage.toFixed(4));

  const missing = [];
  if (payloadBase.pico.population.status === 'not_found') missing.push('pico.population');
  if (payloadBase.pico.intervention.status === 'not_found') missing.push('pico.intervention');
  if (!payloadBase.endpoints.length) missing.push('endpoints');
  if (payloadBase.design.sample_size.status === 'not_found') missing.push('design.sample_size');

  payloadBase.audit.missing_fields = missing;

  return payloadBase;
}
