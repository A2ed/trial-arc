function stripTags(value = '') {
  return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function decodeOpenAlexAbstract(abstractInvertedIndex) {
  if (!abstractInvertedIndex || typeof abstractInvertedIndex !== 'object') return '';

  const tokens = [];

  for (const [word, positions] of Object.entries(abstractInvertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) {
      if (typeof position !== 'number' || position < 0) continue;
      tokens[position] = word;
    }
  }

  return tokens
    .filter((t) => typeof t === 'string' && t.length > 0)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchCrossref(doi) {
  const url = `https://api.crossref.org/works/${encodeURIComponent(doi)}`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json'
    }
  });

  if (!response.ok) {
    return null;
  }

  const data = await response.json();
  const message = data?.message || {};

  return {
    title: message?.title?.[0] || null,
    journal: message?.['container-title']?.[0] || null,
    year: message?.issued?.['date-parts']?.[0]?.[0] ?? null,
    authors: (message?.author || [])
      .map((a) => [a.given, a.family].filter(Boolean).join(' ').trim())
      .filter(Boolean),
    abstract: stripTags(message?.abstract || '')
  };
}

async function fetchOpenAlex(doi) {
  const url = `https://api.openalex.org/works/${encodeURIComponent(`https://doi.org/${doi}`)}`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json'
    }
  });

  if (!response.ok) {
    return null;
  }

  const data = await response.json();

  return {
    title: data?.display_name || null,
    journal: data?.primary_location?.source?.display_name || null,
    year: data?.publication_year ?? null,
    authors: (data?.authorships || [])
      .map((a) => a?.author?.display_name)
      .filter(Boolean),
    abstract: decodeOpenAlexAbstract(data?.abstract_inverted_index)
  };
}

export async function fetchDoiMetadata(doi) {
  const cleanDoi = doi.trim();

  const [crossref, openAlex] = await Promise.all([
    fetchCrossref(cleanDoi).catch(() => null),
    fetchOpenAlex(cleanDoi).catch(() => null)
  ]);

  if (!crossref && !openAlex) {
    throw new Error('DOI lookup failed (Crossref and OpenAlex unavailable).');
  }

  const title = crossref?.title || openAlex?.title || cleanDoi;
  const journal = crossref?.journal || openAlex?.journal || 'Unknown Journal';
  const year = crossref?.year ?? openAlex?.year ?? null;
  const authors = (crossref?.authors?.length ? crossref.authors : openAlex?.authors) || [];

  const crossrefAbstract = stripTags(crossref?.abstract || '');
  const openAlexAbstract = stripTags(openAlex?.abstract || '');
  const abstract = crossrefAbstract.length >= 80 ? crossrefAbstract : openAlexAbstract;

  return {
    doi: cleanDoi,
    title,
    journal,
    year,
    authors,
    abstract
  };
}
