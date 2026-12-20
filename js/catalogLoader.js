/**
 * Expands compact records from data/catalog-extended.json into full Slate item objects
 * matching the exact schema of data/catalog.json.
 */

const JW_IMG_HOST = 'https://images.justwatch.com';

function expandJwPoster(path) {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${JW_IMG_HOST}${path.replace('{profile}', 's718').replace('{format}', 'jpg')}`;
}

function expandJwBackdrop(path) {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${JW_IMG_HOST}${path.replace('{profile}', 's1440').replace('{format}', 'jpg')}`;
}

export function expandCompactItem(r) {
  const poster = expandJwPoster(r.po);
  if (!poster) return null;

  const ratings = {};
  if (r.im != null) ratings.imdb = r.im;
  if (r.iv != null) ratings.imdbVotes = r.iv;
  if (r.rt != null) ratings.rtCritics = r.rt;
  if (r.ra != null) ratings.rtAudience = r.ra;
  if (r.mc != null) ratings.metacritic = r.mc;

  const ids = {};
  if (r.iid) ids.imdb = r.iid;
  if (r.tid) ids.tmdb = r.tid;

  const item = {
    id: r.id,
    type: r.t === 1 ? 'tv' : 'movie',
    title: r.ti,
    year: r.y,
    genres: r.g || ['Drama'],
    actors: r.a || [],
    director: r.d || '',
    synopsis: r.s || '',
    vibes: r.v || [],
    profiles: r.p || {},
    quizPriority: r.q || 5,
    poster,
    backdrop: expandJwBackdrop(r.bd) || poster,
    subscriptions: r.su || [],
    rentPrice: r.rp ?? null,
    buyPrice: r.bp ?? null,
    links: r.lk || {},
    ids,
    ratings
  };

  if (r.sn) item.seasons = r.sn;
  if (r.ne) item.nonEnglish = true;
  return item;
}

export async function loadExtendedCatalog() {
  try {
    const res = await fetch('./data/catalog-extended.json?v=13', { cache: 'no-cache' });
    if (!res.ok) return [];
    const data = await res.json();
    const out = [];
    for (const raw of data.items || []) {
      const expanded = expandCompactItem(raw);
      if (expanded) out.push(expanded);
    }
    out.updatedAt = data.updatedAt || null;
    return out;
  } catch {
    return [];
  }
}
