/**
 * Adaptive Multi-Profile Recommendation Engine for Slate.
 *
 * - Anchored to user's initial taste seeds (Just Me, Me & Jess, With Parents)
 *   and strict global quality criteria baked into the vetted catalog.
 * - Ratings immediately update learned weights across genres, genre pairs, vibes, actors, directors, and eras.
 * - Profile-aware isolation:
 *     - Just Me and Me & Jess share a light 30% taste bleed with each other, and 0% with With Parents.
 *     - With Parents is 100% isolated (0% bleed to or from Just Me / Me & Jess).
 *     - Quiz ratings update general baseline taste across profiles while strictly respecting each
 *       profile's boundaries (e.g., With Parents: English-only, zero romance, zero gore/sex).
 * - Full undo support restores exact weights, ratings, and card position.
 */

import {
  readLocalState,
  persistStateEverywhere,
  readAllDurableStates,
  getStorageDiagnostics,
  countUserSignals,
  encodeSyncHash,
  decodeSyncHash
} from './storage.js?v=13';

export const PROFILES = [
  { id: 'me', label: 'Just Me' },
  { id: 'jess', label: 'Me & Jess' },
  { id: 'parents', label: 'With Parents' }
];

export const RATING_META = {
  love: { label: 'Love it', weight: 2.2, seen: true },
  good: { label: 'Pretty good', weight: 1.0, seen: true },
  meh: { label: 'Not great', weight: -1.3, seen: true },
  hate: { label: 'Hate it', weight: -2.6, seen: true },
  not_interested: { label: 'Not interested', weight: -0.95, seen: false },
  unseen: { label: 'Never seen it', weight: 0, seen: false }
};

const MYLIST_INTEREST_WEIGHT = 0.65;
const CURRENT_WEIGHTS_VERSION = 6;

/**
 * Initial taste prior vectors built directly from the user's explicit stated favorites:
 * - Just Me: Westerns, Epics, Smart Sci-Fi, Craft Action, Heists, True Stories, Comedies,
 *            Fantasy, Wes Anderson, Nolan, Villeneuve, Vince Gilligan, Brad Pitt, Matt Damon.
 * - Me & Jess: Lighter/engaging hits, sharp comedies, balanced top-tier rom-coms,
 *              elite Korean/Japanese physical/cooking/strategy competitions as bonus category.
 * - With Parents: Strictly English-language, zero romance, low gore/violence/sex,
 *                 inspiring/true/happy stories, Lion King-tier English animation.
 */
const BASE_VIBE_PRIORS = {
  me: {
    'western': 1.50,
    'epic': 1.40,
    'sci-fi-grounded': 1.40,
    'heist': 1.35,
    'action-craft': 1.30,
    'true-story': 1.10,
    'fantasy-world': 1.15,
    'sharp-dialogue': 1.15,
    'thriller-smart': 1.15,
    'historical': 0.90,
    'witty': 1.0,
    'mind-bending': 1.10,
    'limited-tight': 1.25,
    'whimsical-auteur': 0.95,
    'rom-com-sharp': -0.70,
    'competition-elite': -0.50
  },
  jess: {
    'witty': 1.40,
    'feel-good': 1.25,
    'lighthearted': 1.30,
    'rom-com-sharp': 1.25,
    'heist': 1.15,
    'sharp-dialogue': 1.10,
    'fast-paced': 1.15,
    'competition-elite': 1.00, // Bonus category: balanced, not dominating!
    'animated-masterpiece': 0.95,
    'limited-tight': 1.15,
    'sci-fi-grounded': 0.75,
    'true-story': 0.85,
    'intense': -0.75
  },
  parents: {
    'inspiring': 1.65,
    'true-story': 1.55,
    'feel-good': 1.55,
    'animated-masterpiece': 1.50,
    'family-safe': 1.60,
    'lighthearted': 1.15,
    'witty': 0.95,
    'epic': 0.75,
    'limited-tight': 1.05,
    'rom-com-sharp': -2.00,
    'intense': -1.80
  }
};

const SEED_FAVORITE_CREATORS = {
  'Christopher Nolan': 0.85,
  'Denis Villeneuve': 0.85,
  'Vince Gilligan': 0.95,
  'Vince Gilligan & Peter Gould': 0.95,
  'Joel & Ethan Coen': 0.85,
  'Wes Anderson': 0.85,
  'Tony Gilroy': 0.75,
  'Brad Pitt': 0.75,
  'Matt Damon': 0.55,
  'Cillian Murphy': 0.55,
  'Tom Hanks': 0.50,
  'Ryan Gosling': 0.50,
  'Christian Bale': 0.50,
  'Rhea Seehorn': 0.55
};

/**
 * Legacy remake/duplicate IDs pruned during v8 deduplication so any prior rating or
 * "Not interested" tap on those IDs still resolves to its exact title & franchise stem.
 */
const LEGACY_REMOVED_TITLES = {
  'm-tt26743210': 'How to Train Your Dragon',
  't-tt4093826': 'Twin Peaks',
  't-tt0314979': 'Battlestar Galactica',
  'm-tt1132620': 'The Girl with the Dragon Tattoo',
  't-tt3673794': 'Kingdom',
  't-tt0056751': 'Doctor Who',
  't-tt0826760': 'The Killing',
  't-tt5673782': 'Genius',
  'm-tt0363547': 'Dawn of the Dead',
  'm-tt0340855': 'Monster',
  'm-tt0118528': '12 Angry Men',
  'm-tt0055824': 'Cape Fear',
  't-tt2406376': 'The Bridge',
  't-tt4159076': 'Dark Matter',
  't-tt15576504': 'The Night Manager',
  'm-tt0123948': 'Cure',
  'm-tt1289401': 'Ghostbusters',
  't-tt26576161': 'The Terminal List: Dark Wolf',
  'm-tt3581652': 'West Side Story',
  'm-tt0110367': 'Little Women',
  'm-tt5093026': 'Papillon',
  'm-tt0775489': 'The Illusionist',
  'm-tt1136617': 'The Killer',
  'm-tt0178868': 'Ring',
  'm-tt13609648': 'Sense and Sensibility',
  'm-tt7068946': 'The Accountant 2',
  'm-tt0242193': 'Bully',
  'm-tt38693888': 'Youth',
  'm-tt1800302': 'Gold',
  'm-tt8544498': 'The Way Back',
  'm-tt2261287': 'Ballerina',
  'm-tt17009348': 'Dogman',
  'm-tt26452616': 'Giant'
};

/**
 * Titles the user explicitly stated they have already watched in their initial taste brief.
 * Excluded from Quiz and Recommendations so they are never asked to re-rate them.
 */
const SEEDED_SEEN_TITLES = new Set([
  'chernobyl',
  'the lord of the rings: the fellowship of the ring',
  'the lord of the rings: the two towers',
  'the lord of the rings: the return of the king',
  'harry potter and the philosopher\'s stone',
  'harry potter and the sorcerer\'s stone',
  'harry potter and the chamber of secrets',
  'harry potter and the prisoner of azkaban',
  'harry potter and the goblet of fire',
  'harry potter and the order of the phoenix',
  'harry potter and the half-blood prince',
  'harry potter and the deathly hallows: part 1',
  'harry potter and the deathly hallows: part 2',
  'oppenheimer',
  'game of thrones',
  'breaking bad',
  'mindhunter',
  'house of cards',
  'falling skies',
  'the expanse',
  'troy',
  'the odyssey',
  'mission: impossible',
  'mission: impossible ii',
  'mission: impossible iii',
  'interstellar',
  'the terminator',
  'terminator 2: judgment day',
  'heartland',
  'gone in 60 seconds',
  'galaxy quest',
  'logan lucky',
  'roofman',
  'catch me if you can',
  'pirates of the caribbean: the curse of the black pearl',
  'pirates of the caribbean: dead man\'s chest',
  'pirates of the caribbean: at world\'s end',
  'charlie and the chocolate factory',
  'public enemies',
  'o brother, where art thou?',
  'ocean\'s eleven',
  'ocean\'s twelve',
  'ocean\'s thirteen',
  'cast away',
  'the terminal',
  'forrest gump',
  'watchmen',
  'straight outta compton',
  'super 8',
  'stranger things',
  'twisted metal',
  'freaky friday',
  'twister',
  'the king',
  'dune',
  'dune: part two',
  'star wars',
  'the empire strikes back',
  'return of the jedi',
  'the lion king',
  'physical: 100',
  'culinary class wars',
  'the devil\'s plan',
  'tenzing'
]);

const EXPLICIT_FRANCHISE_RULES = [
  ['how to train your dragon', [/how to train your dragon/, /riders of berk/]],
  ['avengers', [/\bavengers\b/]],
  ['spider-man', [/spider-?man/]],
  ['batman', [/\bbatman\b/, /\bdark knight\b/]],
  ['harry potter', [/harry potter/, /fantastic beasts/]],
  ['lord of the rings', [/lord of the rings/, /\bthe hobbit\b/]],
  ['star wars', [/star wars/, /empire strikes back/, /return of the jedi/, /rogue one/]],
  ['pirates of the caribbean', [/pirates of the caribbean/]],
  ['mission: impossible', [/mission:\s*impossible/]],
  ['john wick', [/john wick/]],
  ['dune', [/\bdune\b/]],
  ['terminator', [/\bterminator\b/]],
  ['blade runner', [/blade runner/]],
  ['mad max', [/mad max/, /\bfuriosa\b/]],
  ['oceans', [/ocean's\s+(?:eleven|twelve|thirteen|8|11|12|13)/]],
  ['toy story', [/toy story/]],
  ['kung fu panda', [/kung fu panda/]],
  ['shrek', [/\bshrek\b/, /puss in boots/]],
  ['despicable me', [/despicable me/, /\bminions\b/]],
  ['inside out', [/inside out/]],
  ['paddington', [/paddington/]],
  ['the matrix', [/\bthe matrix\b/]],
  ['alien', [/^aliens?(?:\b|:)/]],
  ['sicario', [/\bsicario\b/]],
  ['the bourne', [/\bbourne\b/]],
  ['captain america', [/captain america/]],
  ['iron man', [/\biron man\b/]],
  ['guardians of the galaxy', [/guardians of the galaxy/]],
  ['ant-man', [/ant-man/]],
  ['doctor strange', [/doctor strange/]],
  ['the godfather', [/^the godfather\b/]],
  ['back to the future', [/back to the future/]],
  ['jurassic', [/jurassic park/, /jurassic world/]],
  ['indiana jones', [/indiana jones/, /raiders of the lost ark/]],
  ['star trek', [/star trek/]],
  ['rocky', [/^rocky(?:\s+[iv0-9]+|$)/, /^creed\b/]],
  ['die hard', [/die hard/]],
  ['lethal weapon', [/lethal weapon/]],
  ['fast & furious', [/fast & furious/, /fast and furious/, /fast five/, /furious 7/]],
  ['planet of the apes', [/planet of the apes/]],
  ['ghostbusters', [/ghostbusters/]],
  ['kingsman', [/kingsman/]],
  ['a quiet place', [/quiet place/]],
  ['the conjuring', [/conjuring/]],
  ['sherlock holmes', [/sherlock holmes/]],
  ['wicked', [/^wicked(?::\s*for good|$)/]],
  ['the raid', [/^the raid\b/]],
  ['frozen', [/^frozen(?:\s+[2iv]+|$)/]],
  ['the incredibles', [/incredibles/]],
  ['finding nemo', [/finding nemo/, /finding dory/]],
  ['cars', [/^cars(?:\s+[23])?$/]],
  ['physical: 100', [/physical:?\s*(?:100|asia)/]],
  ['the devil\'s plan', [/devil's plan/]],
  ['breaking bad', [/breaking bad/, /el camino/]],
  ['twister', [/^the twister\b/, /^twisters?$/]],
  ['apollo 13', [/apollo 13/]],
  ['planet earth', [/planet earth/, /blue planet/]],
  ['avatar-tla', [/avatar:\s*(?:the last airbender|seven havens)/, /legend of korra/]],
  ['avatar-film', [/^avatar(?::\s*(?:the way of water|fire)|$)/]],
  ['x-men', [/\bx-men\b/, /^logan$/, /\bdeadpool\b/]],
  ['knives out', [/knives out/, /glass onion/, /wake up dead man/]],
  ['the hunger games', [/hunger games/]],
  ['scream', [/^scream(?:\s+[2-9iv]+)?$/]],
  ['jaws', [/^jaws(?:\s+[2-9])?$/]],
  ['superman', [/^(?:my adventures with\s+)?superman\b/]],
  ['downton abbey', [/downton abbey/]],
  ['power book', [/power book/]],
  ['stargate', [/\bstargate\b/]],
  ['bosch', [/\bbosch\b/]],
  ['leverage', [/\bleverage\b/]],
  ['dexter', [/^dexter\b/]],
  ['predator', [/^predator\b/]],
  ['equalizer', [/equalizer/]],
  ['the witch', [/^the witch\b/]],
  ['clerks', [/^clerks\b/]],
  ['pusher', [/^pusher\b/]],
  ['fullmetal alchemist', [/fullmetal alchemist/]],
  ['regular show', [/regular show/]],
  ['james bond', [/casino royale/, /skyfall/, /goldfinger/, /goldeneye/, /no time to die/, /quantum of solace/, /spectre/, /from russia with love/, /dr\.\s*no/]],
  ['dragon tattoo', [/girl with the dragon tattoo/, /girl who played with fire/, /girl who kicked the hornet/]],
  ['before trilogy', [/before sunrise/, /before sunset/, /before midnight/]],
  ['three colours', [/three colours:/]],
  ['dollars trilogy', [/fistful of dollars/, /for a few dollars more/, /good, the bad and the ugly/]]
];

export function normalizeTitle(title) {
  return (title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(?:the|a|an)\s+/, '')
    .trim();
}

const SEEDED_SEEN_NORMALIZED = new Set([...SEEDED_SEEN_TITLES].map(normalizeTitle));

function getEraBucket(year) {
  if (!year) return '2000s';
  if (year >= 2018) return 'modern';
  if (year >= 2000) return '2000s';
  if (year >= 1990) return '90s';
  return 'classic';
}

function getGenrePairs(genres) {
  const gs = (genres || []).slice(0, 3).sort();
  const pairs = [];
  for (let i = 0; i < gs.length; i++) {
    for (let j = i + 1; j < gs.length; j++) {
      pairs.push(`${gs[i]}|${gs[j]}`);
    }
  }
  return pairs;
}

/**
 * Extracts a safe franchise stem (e.g. "how to train your dragon", "avengers",
 * "blade runner", "john wick") so dismissing/disliking one entry suppresses its sequels,
 * remakes, and spin-offs everywhere, and Quiz never asks twice about the same franchise.
 */
export function getFranchiseStem(title) {
  const clean = (title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/[’']/g, "'")
    .trim();

  if (!clean) return '';

  for (const [stem, regexes] of EXPLICIT_FRANCHISE_RULES) {
    if (regexes.some((re) => re.test(clean))) return stem;
  }

  const base = clean
    .split(/[:–—]| - /)[0]
    .replace(/\s+(?:part\s+)?(?:[2-9]|10|ii|iii|iv|v|vi|vii|viii|ix|2049)$/i, '')
    .replace(/^(?:the|a|an)\s+/, '')
    .trim();
  return base.includes(' ') || base.length >= 8 ? base : '';
}

function createEmptyWeights() {
  return { genres: {}, genrePairs: {}, vibes: {}, people: {}, eras: {} };
}

function defaultState() {
  return {
    version: 4,
    updatedAt: 0,
    resetAt: 0,
    prefsUpdatedAt: 0,
    // id -> { rating: 'love'|'good'|'meh'|'hate'|'unseen', context, imdb, title, year, type, timestamp }
    ratings: {},
    // Dismissed unwatched titles ("Not interested"): synced globally across profiles
    notInterested: { me: {}, jess: {}, parents: {} },
    // id -> { title, imdb, year, type, timestamp } so dismissed titles resolve even before extended catalog loads
    notInterestedMeta: {},
    // id -> timestamp of explicit deletion/un-rate so union-merge doesn't resurrect removed entries
    tombstones: {},
    // Running backlog ("My List"): array of { id, addedAt, context, imdb, title }
    myList: [],
    // User-toggled streaming services they no longer subscribe to (empty = all major subs active)
    disabledPlatforms: [],
    // Owner-managed blocklist of actors, directors, titles, or keywords hidden across all tabs
    customBlocklist: [],
    // Learned preference deltas per profile across 5 dimensions
    learned: {
      me: createEmptyWeights(),
      jess: createEmptyWeights(),
      parents: createEmptyWeights()
    },
    // Recent history stack for Undo
    history: []
  };
}

function sanitizeStringList(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of arr) {
    const clean = String(raw || '').trim().toLowerCase();
    if (clean.length >= 2 && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function normalizeState(parsed) {
  if (!parsed || typeof parsed !== 'object') return defaultState();
  const base = defaultState();

  // Promote any prior per-profile notInterested/deferred dismissals across all profiles
  // so dismissing a title on one profile never lets it reappear on another profile!
  const mergedNi = {};
  for (const bucket of [
    parsed.deferred?.me,
    parsed.deferred?.jess,
    parsed.deferred?.parents,
    parsed.notInterested?.me,
    parsed.notInterested?.jess,
    parsed.notInterested?.parents
  ]) {
    if (!bucket || typeof bucket !== 'object') continue;
    for (const [id, ts] of Object.entries(bucket)) {
      const n = Number(ts) || 1;
      if (!mergedNi[id] || n > mergedNi[id]) mergedNi[id] = n;
    }
  }

  const normBucket = (src) => ({
    genres: { ...(src?.genres || {}) },
    genrePairs: { ...(src?.genrePairs || {}) },
    vibes: { ...(src?.vibes || {}) },
    people: { ...(src?.people || {}) },
    eras: { ...(src?.eras || {}) }
  });

  return {
    ...base,
    ...parsed,
    version: 4,
    updatedAt: parsed.updatedAt || 0,
    resetAt: parsed.resetAt || 0,
    prefsUpdatedAt: parsed.prefsUpdatedAt || 0,
    ratings: parsed.ratings && typeof parsed.ratings === 'object' ? { ...parsed.ratings } : {},
    notInterested: {
      me: { ...mergedNi },
      jess: { ...mergedNi },
      parents: { ...mergedNi }
    },
    notInterestedMeta:
      parsed.notInterestedMeta && typeof parsed.notInterestedMeta === 'object'
        ? { ...parsed.notInterestedMeta }
        : {},
    tombstones:
      parsed.tombstones && typeof parsed.tombstones === 'object' ? { ...parsed.tombstones } : {},
    myList: Array.isArray(parsed.myList) ? parsed.myList.map((e) => ({ ...e })) : [],
    disabledPlatforms: sanitizeStringList(parsed.disabledPlatforms),
    customBlocklist: sanitizeStringList(parsed.customBlocklist),
    learned: {
      me: normBucket(parsed.learned?.me),
      jess: normBucket(parsed.learned?.jess),
      parents: normBucket(parsed.learned?.parents)
    },
    history: Array.isArray(parsed.history) ? parsed.history.slice(-25) : []
  };
}

export class RecommendationEngine {
  constructor(catalogItems) {
    this.items = [];
    this.byId = new Map();
    this.byImdb = new Map();
    this.tasteEpoch = 0;
    this._extendedLoaded = false;
    this._needsWeightRebuild = false;
    this._indexItems(catalogItems || []);
    this.state = this.loadState();
    this._backfillMetadata();
  }

  _indexItems(list) {
    for (const item of list) {
      if (!item || !item.id || !item.poster) continue;
      if (this.byId.has(item.id)) continue;
      const imdb = item.ids?.imdb;
      if (imdb && this.byImdb.has(imdb)) continue;
      this.items.push(item);
      this.byId.set(item.id, item);
      if (imdb) this.byImdb.set(imdb, item);
    }
  }

  /**
   * Backfills title/imdb metadata onto legacy ratings & notInterested entries so every saved
   * selection has full title + franchise awareness immediately on future boots.
   */
  _backfillMetadata() {
    let changed = false;
    for (const [id, entry] of Object.entries(this.state.ratings)) {
      if (!entry) continue;
      const item = this.byId.get(id) || (entry.imdb ? this.byImdb.get(entry.imdb) : null);
      if (item) {
        if (!entry.title) { entry.title = item.title; changed = true; }
        if (!entry.imdb && item.ids?.imdb) { entry.imdb = item.ids.imdb; changed = true; }
        if (!entry.year && item.year) { entry.year = item.year; changed = true; }
        if (!entry.type && item.type) { entry.type = item.type; changed = true; }
      } else if (!entry.title && LEGACY_REMOVED_TITLES[id]) {
        entry.title = LEGACY_REMOVED_TITLES[id];
        changed = true;
      }
    }

    const niMap = this.state.notInterested?.me || {};
    for (const [id, ts] of Object.entries(niMap)) {
      const existing = this.state.notInterestedMeta[id];
      const item = this.byId.get(id) || (existing?.imdb ? this.byImdb.get(existing.imdb) : null);
      if (item && (!existing || !existing.title || !existing.imdb)) {
        this.state.notInterestedMeta[id] = {
          title: item.title,
          imdb: item.ids?.imdb || existing?.imdb || '',
          year: item.year || '',
          type: item.type || 'movie',
          timestamp: Number(ts) || existing?.timestamp || Date.now()
        };
        changed = true;
      } else if (!existing?.title && LEGACY_REMOVED_TITLES[id]) {
        this.state.notInterestedMeta[id] = {
          title: LEGACY_REMOVED_TITLES[id],
          imdb: existing?.imdb || '',
          year: existing?.year || '',
          type: existing?.type || (id.startsWith('t-') ? 'tv' : 'movie'),
          timestamp: Number(ts) || Date.now()
        };
        changed = true;
      }
    }

    for (const entry of this.state.myList) {
      if (!entry?.id) continue;
      const item = this.byId.get(entry.id) || (entry.imdb ? this.byImdb.get(entry.imdb) : null);
      if (item) {
        if (!entry.title) { entry.title = item.title; changed = true; }
        if (!entry.imdb && item.ids?.imdb) { entry.imdb = item.ids.imdb; changed = true; }
      }
    }

    return changed;
  }

  /**
   * Merges thousands of extended vetted titles loaded asynchronously after initial boot
   * without touching any existing curated ID or user rating. Rebuilds learned weights across
   * the full 3,500+ catalog if a rebuild was deferred during boot.
   */
  mergeExtendedItems(extraItems) {
    const before = this.items.length;
    this._indexItems(extraItems || []);
    const added = this.items.length - before;
    this._extendedLoaded = true;

    const metaChanged = this._backfillMetadata();
    this._reconcileByImdb();

    if (this._syncedSinceBoot || this._needsWeightRebuild || countUserSignals(this.state) > 0) {
      // Rebuild learned weights cleanly once the full catalog is present if any extended item
      // could have been missed during earlier weight calculations.
      if (this._syncedSinceBoot || this._needsWeightRebuild || this._hasUnindexedExtendedWeights()) {
        this._needsWeightRebuild = true;
        this._rebuildLearnedWeightsIfNeeded();
      } else if (metaChanged) {
        this.saveState();
      }
    } else if (metaChanged) {
      this.saveState();
    }
    return added;
  }

  markExtendedLoadFinished() {
    this._extendedLoaded = true;
    if (this._needsWeightRebuild) {
      this._rebuildLearnedWeightsIfNeeded();
    }
  }

  _hasUnindexedExtendedWeights() {
    // Clean one-time rebuild whenever weightsVersion upgrades (e.g. v5 strict profile isolation)
    // so any prior cross-profile weight bleed is completely erased!
    return (
      (this.state.weightsVersion || 0) < CURRENT_WEIGHTS_VERSION &&
      countUserSignals(this.state) > 0
    );
  }

  /**
   * If a saved rating or My List entry references an IMDb ID whose catalog ID moved,
   * map it seamlessly so user selections are never orphaned.
   */
  _reconcileByImdb() {
    let changed = false;
    for (const [id, entry] of Object.entries(this.state.ratings)) {
      if (!this.byId.has(id) && entry?.imdb && this.byImdb.has(entry.imdb)) {
        const canonical = this.byImdb.get(entry.imdb);
        if (!this.state.ratings[canonical.id]) {
          this.state.ratings[canonical.id] = { ...entry, title: canonical.title };
          changed = true;
        }
      }
    }
    for (const entry of this.state.myList) {
      if (!this.byId.has(entry.id) && entry?.imdb && this.byImdb.has(entry.imdb)) {
        const canonical = this.byImdb.get(entry.imdb);
        entry.id = canonical.id;
        entry.title = canonical.title;
        changed = true;
      }
    }
    if (changed) this.saveState();
  }

  _rebuildLearnedWeightsIfNeeded() {
    if (!this._needsWeightRebuild) return;
    // Never wipe/rebuild learned weights while extended catalog is still loading!
    if (!this._extendedLoaded) return;

    this._needsWeightRebuild = false;
    this.state.learned = {
      me: createEmptyWeights(),
      jess: createEmptyWeights(),
      parents: createEmptyWeights()
    };
    for (const [id, entry] of Object.entries(this.state.ratings)) {
      const item = this.byId.get(id) || (entry?.imdb ? this.byImdb.get(entry.imdb) : null);
      if (!item) continue;
      if (RATING_META[entry.rating]?.seen) {
        this._applyWeightDelta(item, entry.rating, entry.context || 'quiz', 1);
      }
    }
    // Apply not_interested signal strictly to the profile context where it was dismissed
    const dismissedIds = Object.keys(this.state.notInterested.me || {});
    for (const id of dismissedIds) {
      const meta = this.state.notInterestedMeta?.[id];
      const item = this.byId.get(id) || (meta?.imdb ? this.byImdb.get(meta.imdb) : null);
      if (item) this._applyRawWeightDelta(item, RATING_META.not_interested.weight, meta?.context || 'me');
    }
    for (const entry of this.state.myList) {
      const item = this.byId.get(entry.id) || (entry?.imdb ? this.byImdb.get(entry.imdb) : null);
      if (item) this._applyRawWeightDelta(item, MYLIST_INTEREST_WEIGHT, entry.context || 'me');
    }
    this.state.weightsBuiltWithFullCatalog = true;
    this.state.weightsVersion = CURRENT_WEIGHTS_VERSION;
    this.tasteEpoch++;
    this.saveState();
  }

  loadState() {
    const local = readLocalState();
    return normalizeState(local);
  }

  /**
   * Union-merges across localStorage, IndexedDB, and protected CacheStorage so no rating,
   * My List entry, or Not Interested choice from any store can ever be lost across updates.
   * Respects explicit tombstones/resetAt so un-rated or reset items aren't resurrected.
   */
  async hydrateDurableState() {
    const snapshots = await readAllDurableStates();
    if (snapshots.length === 0) return false;

    const allStates = [this.state, ...snapshots.map((s) => normalizeState(s))];
    const latestResetAt = Math.max(...allStates.map((s) => s.resetAt || 0));

    // Merge tombstones (newest deletion timestamp per item wins)
    const mergedTombstones = {};
    for (const st of allStates) {
      for (const [id, ts] of Object.entries(st.tombstones || {})) {
        const n = Number(ts) || 0;
        if (n > (mergedTombstones[id] || 0)) mergedTombstones[id] = n;
      }
    }

    // Union-merge ratings (newest timestamp per item wins; seen beats unseen; respects resetAt & tombstones)
    const mergedRatings = {};
    for (const st of allStates) {
      for (const [id, entry] of Object.entries(st.ratings || {})) {
        if (!entry?.rating) continue;
        const ts = Number(entry.timestamp) || 0;
        if (latestResetAt && ts < latestResetAt) continue;
        const rTomb = mergedTombstones[`r:${id}`] || 0;
        if (rTomb && ts < rTomb) continue;

        const prev = mergedRatings[id];
        if (!prev) {
          mergedRatings[id] = { ...entry };
        } else {
          const prevSeen = Boolean(RATING_META[prev.rating]?.seen);
          const curSeen = Boolean(RATING_META[entry.rating]?.seen);
          if ((curSeen && !prevSeen) || (curSeen === prevSeen && ts > (Number(prev.timestamp) || 0))) {
            mergedRatings[id] = { ...entry };
          }
        }
      }
    }

    // Union-merge global notInterested + metadata
    const mergedNi = {};
    const mergedNiMeta = {};
    for (const st of allStates) {
      for (const prof of ['me', 'jess', 'parents']) {
        for (const [id, rawTs] of Object.entries(st.notInterested?.[prof] || {})) {
          const ts = Number(rawTs) || 1;
          if (latestResetAt && ts < latestResetAt) continue;
          const niTomb = mergedTombstones[`ni:${id}`] || 0;
          if (niTomb && ts < niTomb) continue;
          if (!mergedNi[id] || ts > mergedNi[id]) mergedNi[id] = ts;
        }
      }
      for (const [id, meta] of Object.entries(st.notInterestedMeta || {})) {
        if (mergedNi[id] && meta && (!mergedNiMeta[id] || (meta.title && !mergedNiMeta[id].title))) {
          mergedNiMeta[id] = { ...meta };
        }
      }
    }

    // Union-merge myList preserving newest order, excluding already-seen or dismissed items
    const mlMap = new Map();
    for (const st of allStates) {
      for (const entry of st.myList || []) {
        if (!entry?.id) continue;
        const ts = Number(entry.addedAt) || 0;
        if (latestResetAt && ts < latestResetAt) continue;
        const mlTomb = mergedTombstones[`ml:${entry.id}`] || 0;
        if (mlTomb && ts < mlTomb) continue;
        if (RATING_META[mergedRatings[entry.id]?.rating]?.seen) continue;
        if (mergedNi[entry.id]) continue;
        const prev = mlMap.get(entry.id);
        if (!prev || ts > (Number(prev.addedAt) || 0)) {
          mlMap.set(entry.id, { ...entry });
        }
      }
    }
    const mergedMyList = [...mlMap.values()].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

    // Pick newest user preferences (My Subscriptions & Custom Blocklist) across all 3 stores
    let newestPrefsState = this.state;
    for (const st of allStates) {
      if ((st.prefsUpdatedAt || 0) > (newestPrefsState.prefsUpdatedAt || 0)) {
        newestPrefsState = st;
      }
    }
    const mergedDisabledPlatforms = sanitizeStringList(newestPrefsState.disabledPlatforms);
    const mergedCustomBlocklist = sanitizeStringList(newestPrefsState.customBlocklist);
    const mergedPrefsTs = newestPrefsState.prefsUpdatedAt || 0;
    const prefsChanged =
      JSON.stringify(mergedDisabledPlatforms) !== JSON.stringify(this.state.disabledPlatforms || []) ||
      JSON.stringify(mergedCustomBlocklist) !== JSON.stringify(this.state.customBlocklist || []);

    // Detect if ANY rating, dismissal, list entry, or preference changed compared to current state
    const stateChanged =
      this._didSelectionStateChange(mergedRatings, mergedNi, mergedMyList) || prefsChanged;
    const latestTs = Math.max(...allStates.map((s) => s.updatedAt || 0));

    if (stateChanged) {
      this.state = {
        ...this.state,
        version: 4,
        updatedAt: latestTs,
        resetAt: latestResetAt,
        prefsUpdatedAt: mergedPrefsTs,
        ratings: mergedRatings,
        notInterested: { me: { ...mergedNi }, jess: { ...mergedNi }, parents: { ...mergedNi } },
        notInterestedMeta: mergedNiMeta,
        tombstones: mergedTombstones,
        myList: mergedMyList,
        disabledPlatforms: mergedDisabledPlatforms,
        customBlocklist: mergedCustomBlocklist,
        weightsBuiltWithFullCatalog: false
      };
      this._backfillMetadata();
      this._reconcileByImdb();
      this._needsWeightRebuild = true;
      this._rebuildLearnedWeightsIfNeeded();
      persistStateEverywhere(this.state);
      return true;
    }

    // Schedule clean weight rebuild once extended catalog finishes loading if needed
    const hasSignals = countUserSignals(this.state) > 0;
    if (
      hasSignals &&
      (!this.state.weightsBuiltWithFullCatalog ||
        !this.state.learned?.me?.genrePairs ||
        Object.keys(this.state.learned.me.genrePairs).length === 0)
    ) {
      this._needsWeightRebuild = true;
      this._rebuildLearnedWeightsIfNeeded();
    }

    if (hasSignals || mergedDisabledPlatforms.length > 0 || mergedCustomBlocklist.length > 0) {
      this._backfillMetadata();
      persistStateEverywhere(this.state);
    }
    return false;
  }

  _didSelectionStateChange(mergedRatings, mergedNi, mergedMyList) {
    const curR = this.state.ratings || {};
    const rKeys = Object.keys(mergedRatings);
    if (rKeys.length !== Object.keys(curR).length) return true;
    for (const id of rKeys) {
      const a = curR[id];
      const b = mergedRatings[id];
      if (!a || a.rating !== b.rating || (a.timestamp || 0) !== (b.timestamp || 0)) return true;
    }
    const curNi = this.state.notInterested?.me || {};
    const niKeys = Object.keys(mergedNi);
    if (niKeys.length !== Object.keys(curNi).length) return true;
    for (const id of niKeys) {
      if (!curNi[id]) return true;
    }
    const curMl = this.state.myList || [];
    if (mergedMyList.length !== curMl.length) return true;
    for (let i = 0; i < mergedMyList.length; i++) {
      if (mergedMyList[i].id !== curMl[i]?.id) return true;
    }
    return false;
  }

  saveState() {
    this.state.updatedAt = Date.now();
    persistStateEverywhere(this.state);
  }

  exportSyncHash() {
    return encodeSyncHash(this.state);
  }

  /**
   * Merges a #sync=... payload into current state without losing existing selections.
   * Returns number of merged signals.
   */
  importSyncHash(hashStr) {
    const compact = decodeSyncHash(hashStr);
    if (!compact) return 0;
    let merged = 0;

    for (const [id, tuple] of Object.entries(compact.r || {})) {
      const [rating, ctx, imdb] = Array.isArray(tuple) ? tuple : [];
      if (!RATING_META[rating]) continue;
      const targetId = this.byId.has(id) ? id : imdb && this.byImdb.has(imdb) ? this.byImdb.get(imdb).id : id;
      const item = this.byId.get(targetId);
      if (!this.state.ratings[targetId]) {
        this.state.ratings[targetId] = {
          rating,
          context: ctx || 'quiz',
          imdb: imdb || item?.ids?.imdb || '',
          title: item?.title || LEGACY_REMOVED_TITLES[targetId] || '',
          year: item?.year || '',
          type: item?.type || '',
          timestamp: Date.now()
        };
        delete this.state.tombstones[`r:${targetId}`];
        merged++;
      }
    }

    const importedNi = new Set([
      ...(compact.ni?.me || []),
      ...(compact.ni?.jess || []),
      ...(compact.ni?.parents || [])
    ]);
    for (const id of importedNi) {
      if (!this.state.notInterested.me[id]) {
        const now = Date.now();
        this.state.notInterested.me[id] = now;
        this.state.notInterested.jess[id] = now;
        this.state.notInterested.parents[id] = now;
        const item = this.byId.get(id);
        this.state.notInterestedMeta[id] = {
          title: item?.title || LEGACY_REMOVED_TITLES[id] || '',
          imdb: item?.ids?.imdb || '',
          year: item?.year || '',
          type: item?.type || (id.startsWith('t-') ? 'tv' : 'movie'),
          timestamp: now
        };
        delete this.state.tombstones[`ni:${id}`];
        merged++;
      }
    }

    for (const tuple of compact.ml || []) {
      const [id, ctx, imdb] = Array.isArray(tuple) ? tuple : [tuple, 'me', ''];
      const targetId = this.byId.has(id) ? id : imdb && this.byImdb.has(imdb) ? this.byImdb.get(imdb).id : id;
      const item = this.byId.get(targetId);
      if (!this.isInMyList(targetId) && !RATING_META[this.state.ratings[targetId]?.rating]?.seen) {
        this.state.myList.push({
          id: targetId,
          addedAt: Date.now(),
          context: ctx || 'me',
          imdb: imdb || item?.ids?.imdb || '',
          title: item?.title || ''
        });
        delete this.state.tombstones[`ml:${targetId}`];
        merged++;
      }
    }

    if (Array.isArray(compact.dp) && compact.dp.length > 0) {
      const curDp = new Set(this.state.disabledPlatforms || []);
      let dpAdded = 0;
      for (const p of sanitizeStringList(compact.dp)) {
        if (!curDp.has(p)) {
          curDp.add(p);
          dpAdded++;
        }
      }
      if (dpAdded > 0) {
        this.state.disabledPlatforms = [...curDp];
        this.state.prefsUpdatedAt = Date.now();
        merged += dpAdded;
      }
    }

    if (Array.isArray(compact.cb) && compact.cb.length > 0) {
      const curCb = new Set(this.state.customBlocklist || []);
      let cbAdded = 0;
      for (const term of sanitizeStringList(compact.cb)) {
        if (!curCb.has(term)) {
          curCb.add(term);
          cbAdded++;
        }
      }
      if (cbAdded > 0) {
        this.state.customBlocklist = [...curCb];
        this.state.prefsUpdatedAt = Date.now();
        merged += cbAdded;
      }
    }

    if (merged > 0) {
      this._syncedSinceBoot = true;
      this._needsWeightRebuild = true;
      this._backfillMetadata();
      this._rebuildLearnedWeightsIfNeeded();
      this.tasteEpoch++;
      this.saveState();
    }
    return merged;
  }

  isInMyList(itemId) {
    return this.state.myList.some((entry) => entry.id === itemId);
  }

  /**
   * Adds an item to the running My List backlog.
   * Signals positive interest (+0.65) to the recommendation model since the user wants to watch it.
   * If added from Quiz, also records it as 'unseen' so the Quiz advances cleanly.
   */
  addToMyList(itemId, context = 'quiz') {
    const item = this.byId.get(itemId);
    if (!item || this.isInMyList(itemId)) return null;

    const now = Date.now();
    const snapshot = {
      action: 'mylist_add',
      itemId,
      context,
      prevRating: this.state.ratings[itemId] ? { ...this.state.ratings[itemId] } : null,
      timestamp: now
    };

    delete this.state.tombstones[`ml:${itemId}`];
    this.state.myList.unshift({
      id: itemId,
      addedAt: now,
      context,
      imdb: item.ids?.imdb || '',
      title: item.title || ''
    });
    this._applyRawWeightDelta(item, MYLIST_INTEREST_WEIGHT, context);

    if (context === 'quiz' && !this.state.ratings[itemId]) {
      delete this.state.tombstones[`r:${itemId}`];
      this.state.ratings[itemId] = {
        rating: 'unseen',
        context: 'quiz',
        imdb: item.ids?.imdb || '',
        title: item.title || '',
        year: item.year || '',
        type: item.type || '',
        timestamp: now
      };
    }

    this.state.history.push(snapshot);
    if (this.state.history.length > 25) this.state.history.shift();
    this.tasteEpoch++;
    this.saveState();
    return snapshot;
  }

  removeFromMyList(itemId) {
    const item = this.byId.get(itemId);
    const idx = this.state.myList.findIndex((e) => e.id === itemId);
    if (!item || idx === -1) return null;

    const removed = this.state.myList[idx];
    const snapshot = {
      action: 'mylist_remove',
      itemId,
      context: removed.context || 'me',
      prevIndex: idx,
      prevEntry: { ...removed },
      timestamp: Date.now()
    };

    this.state.myList.splice(idx, 1);
    this.state.tombstones[`ml:${itemId}`] = Date.now();
    this._applyRawWeightDelta(item, -MYLIST_INTEREST_WEIGHT, removed.context || 'me');

    this.state.history.push(snapshot);
    if (this.state.history.length > 25) this.state.history.shift();
    this.tasteEpoch++;
    this.saveState();
    return snapshot;
  }

  getMyList(filterType = 'all') {
    return this.state.myList
      .map((entry) => this.byId.get(entry.id) || (entry.imdb ? this.byImdb.get(entry.imdb) : null))
      .filter((item) => item && (filterType === 'all' || item.type === filterType));
  }

  /**
   * Returns all user-rated ("Seen") titles ordered most recent first for Settings -> Rated History.
   */
  getRatedHistory() {
    const out = [];
    for (const [id, entry] of Object.entries(this.state.ratings)) {
      if (!entry || !RATING_META[entry.rating]?.seen) continue;
      const item = this.byId.get(id) || (entry.imdb ? this.byImdb.get(entry.imdb) : null);
      if (!item) continue;
      out.push({
        id,
        item,
        rating: entry.rating,
        label: RATING_META[entry.rating].label,
        timestamp: entry.timestamp || 0
      });
    }
    out.sort((a, b) => b.timestamp - a.timestamp);
    return out;
  }

  /**
   * Returns all globally dismissed ("Not interested") titles ordered most recent first.
   */
  getNotInterestedHistory() {
    const out = [];
    const niMap = this.state.notInterested?.me || {};
    for (const [id, ts] of Object.entries(niMap)) {
      const meta = this.state.notInterestedMeta?.[id];
      const item = this.byId.get(id) || (meta?.imdb ? this.byImdb.get(meta.imdb) : null);
      if (!item) continue;
      out.push({
        id,
        item,
        timestamp: Number(ts) || meta?.timestamp || 0
      });
    }
    out.sort((a, b) => b.timestamp - a.timestamp);
    return out;
  }

  /**
   * Removes a single saved rating (from Rated History) and reverses its taste weights.
   */
  removeRating(itemId) {
    const entry = this.state.ratings[itemId];
    if (!entry) return false;
    const item = this.byId.get(itemId) || (entry.imdb ? this.byImdb.get(entry.imdb) : null);
    if (item && RATING_META[entry.rating]?.seen) {
      this._applyWeightDelta(item, entry.rating, entry.context || 'quiz', -1);
    }
    delete this.state.ratings[itemId];
    this.state.tombstones[`r:${itemId}`] = Date.now();
    this.tasteEpoch++;
    this.saveState();
    return true;
  }

  /**
   * Restores a single dismissed ("Not interested") title so it becomes eligible again.
   */
  removeNotInterested(itemId) {
    if (!this.state.notInterested?.me?.[itemId]) return false;
    const meta = this.state.notInterestedMeta?.[itemId];
    const item = this.byId.get(itemId) || (meta?.imdb ? this.byImdb.get(meta.imdb) : null);
    if (item) {
      this._applyRawWeightDelta(item, -RATING_META.not_interested.weight, meta?.context || 'me');
    }
    delete this.state.notInterested.me[itemId];
    delete this.state.notInterested.jess[itemId];
    delete this.state.notInterested.parents[itemId];
    delete this.state.notInterestedMeta[itemId];
    this.state.tombstones[`ni:${itemId}`] = Date.now();
    this.tasteEpoch++;
    this.saveState();
    return true;
  }

  /**
   * Apply a rating ('love'|'good'|'meh'|'hate'|'not_interested'|'unseen')
   * for an item in a given context ('quiz'|'me'|'jess'|'parents'|'mylist').
   * Returns an undo token snapshot.
   */
  rateItem(itemId, rating, context = 'quiz') {
    const item = this.byId.get(itemId);
    if (!item || !RATING_META[rating]) return null;

    const myListIdx = this.state.myList.findIndex((e) => e.id === itemId);
    const myListEntry = myListIdx !== -1 ? { ...this.state.myList[myListIdx] } : null;
    const now = Date.now();

    const snapshot = {
      action: 'rate',
      itemId,
      rating,
      context,
      prevRating: this.state.ratings[itemId] ? { ...this.state.ratings[itemId] } : null,
      prevNotInterested: {
        me: this.state.notInterested.me?.[itemId] ?? null,
        jess: this.state.notInterested.jess?.[itemId] ?? null,
        parents: this.state.notInterested.parents?.[itemId] ?? null
      },
      prevNotInterestedMeta: this.state.notInterestedMeta?.[itemId]
        ? { ...this.state.notInterestedMeta[itemId] }
        : null,
      prevMyListIdx: myListIdx,
      prevMyListEntry: myListEntry,
      timestamp: now
    };

    if (rating === 'unseen') {
      // Quiz-only: haven't seen it -> permanently excluded from Quiz & cooled down in Recommendations
      delete this.state.tombstones[`r:${itemId}`];
      this.state.ratings[itemId] = {
        rating: 'unseen',
        context: 'quiz',
        imdb: item.ids?.imdb || '',
        title: item.title || '',
        year: item.year || '',
        type: item.type || '',
        timestamp: now
      };
    } else if (rating === 'not_interested') {
      // Haven't seen it, not interested -> hide title so it doesn't repeat, and apply negative
      // taste weights strictly to the active profile context!
      const weightCtx = context === 'mylist' ? 'quiz' : context;
      delete this.state.tombstones[`ni:${itemId}`];
      this.state.notInterested.me[itemId] = now;
      this.state.notInterested.jess[itemId] = now;
      this.state.notInterested.parents[itemId] = now;
      this.state.notInterestedMeta[itemId] = {
        title: item.title || '',
        imdb: item.ids?.imdb || '',
        year: item.year || '',
        type: item.type || '',
        context: weightCtx,
        timestamp: now
      };
      this._applyRawWeightDelta(item, RATING_META.not_interested.weight, weightCtx);

      // Also remove from My List if it was saved there, reversing provisional bookmark weight
      if (myListIdx !== -1) {
        this.state.myList.splice(myListIdx, 1);
        this.state.tombstones[`ml:${itemId}`] = now;
        this._applyRawWeightDelta(item, -MYLIST_INTEREST_WEIGHT, myListEntry.context || 'me');
      }
    } else {
      // Seen ratings: love / good / meh / hate
      const weightCtx = context === 'mylist' ? 'quiz' : context;
      if (snapshot.prevRating && RATING_META[snapshot.prevRating.rating]?.seen) {
        this._applyWeightDelta(item, snapshot.prevRating.rating, snapshot.prevRating.context, -1);
      }
      delete this.state.tombstones[`r:${itemId}`];
      this.state.ratings[itemId] = {
        rating,
        context: weightCtx,
        imdb: item.ids?.imdb || '',
        title: item.title || '',
        year: item.year || '',
        type: item.type || '',
        timestamp: now
      };
      this._applyWeightDelta(item, rating, weightCtx, 1);

      // Once watched & rated, automatically clear from My List backlog and replace provisional bookmark weight
      if (myListIdx !== -1) {
        this.state.myList.splice(myListIdx, 1);
        this.state.tombstones[`ml:${itemId}`] = now;
        this._applyRawWeightDelta(item, -MYLIST_INTEREST_WEIGHT, myListEntry.context || 'me');
      }
    }

    this.state.history.push(snapshot);
    if (this.state.history.length > 25) this.state.history.shift();
    // Always increment tasteEpoch (including 'unseen') so switching from Quiz -> Movies immediately cools down skipped titles
    this.tasteEpoch++;
    this.saveState();
    return snapshot;
  }

  undoLast(specificSnapshot = null) {
    let snap = specificSnapshot;
    if (snap) {
      const idx = this.state.history.lastIndexOf(snap);
      if (idx !== -1) this.state.history.splice(idx, 1);
    } else {
      snap = this.state.history.pop();
    }
    if (!snap) return null;

    const item = this.byId.get(snap.itemId);
    if (!item) return null;
    const now = Date.now();

    if (snap.action === 'mylist_add') {
      const idx = this.state.myList.findIndex((e) => e.id === snap.itemId);
      if (idx !== -1) this.state.myList.splice(idx, 1);
      this.state.tombstones[`ml:${snap.itemId}`] = now;
      this._applyRawWeightDelta(item, -MYLIST_INTEREST_WEIGHT, snap.context);
      if (snap.context === 'quiz') {
        if (snap.prevRating) {
          this.state.ratings[snap.itemId] = snap.prevRating;
        } else {
          delete this.state.ratings[snap.itemId];
          this.state.tombstones[`r:${snap.itemId}`] = now;
        }
      }
      this.tasteEpoch++;
      this.saveState();
      return snap;
    }

    if (snap.action === 'mylist_remove') {
      if (!this.isInMyList(snap.itemId) && snap.prevEntry) {
        delete this.state.tombstones[`ml:${snap.itemId}`];
        const pos = Math.min(snap.prevIndex ?? 0, this.state.myList.length);
        this.state.myList.splice(pos, 0, snap.prevEntry);
      }
      this._applyRawWeightDelta(item, MYLIST_INTEREST_WEIGHT, snap.context);
      this.tasteEpoch++;
      this.saveState();
      return snap;
    }

    // Standard rating undo
    if (snap.rating === 'unseen') {
      if (snap.prevRating) {
        this.state.ratings[snap.itemId] = snap.prevRating;
      } else {
        delete this.state.ratings[snap.itemId];
        this.state.tombstones[`r:${snap.itemId}`] = now;
      }
    } else if (snap.rating === 'not_interested') {
      let anyRestored = false;
      for (const prof of ['me', 'jess', 'parents']) {
        const prevVal =
          snap.prevNotInterested && typeof snap.prevNotInterested === 'object'
            ? snap.prevNotInterested[prof]
            : prof === snap.context
              ? snap.prevNotInterested
              : null;
        if (prevVal != null) {
          this.state.notInterested[prof][snap.itemId] = prevVal;
          anyRestored = true;
        } else {
          delete this.state.notInterested[prof][snap.itemId];
        }
      }
      if (!anyRestored) {
        delete this.state.notInterestedMeta[snap.itemId];
        this.state.tombstones[`ni:${snap.itemId}`] = now;
      } else if (snap.prevNotInterestedMeta) {
        this.state.notInterestedMeta[snap.itemId] = snap.prevNotInterestedMeta;
      }
      const weightCtx = snap.context === 'mylist' ? 'quiz' : snap.context;
      this._applyRawWeightDelta(item, -RATING_META.not_interested.weight, weightCtx);
    } else {
      const weightCtx = snap.context === 'mylist' ? 'quiz' : snap.context;
      this._applyWeightDelta(item, snap.rating, weightCtx, -1);
      if (snap.prevRating) {
        this.state.ratings[snap.itemId] = snap.prevRating;
        if (RATING_META[snap.prevRating.rating]?.seen) {
          this._applyWeightDelta(item, snap.prevRating.rating, snap.prevRating.context, 1);
        }
      } else {
        delete this.state.ratings[snap.itemId];
        this.state.tombstones[`r:${snap.itemId}`] = now;
      }
    }

    // Restore My List entry and provisional bookmark weight if rating removed it
    if (snap.prevMyListEntry && !this.isInMyList(snap.itemId)) {
      delete this.state.tombstones[`ml:${snap.itemId}`];
      const pos = Math.min(snap.prevMyListIdx ?? 0, this.state.myList.length);
      this.state.myList.splice(pos, 0, snap.prevMyListEntry);
      this._applyRawWeightDelta(item, MYLIST_INTEREST_WEIGHT, snap.prevMyListEntry.context || 'me');
    }

    this.tasteEpoch++;
    this.saveState();
    return snap;
  }

  _applyWeightDelta(item, rating, context, direction) {
    const baseW = (RATING_META[rating]?.weight || 0) * direction;
    this._applyRawWeightDelta(item, baseW, context);
  }

  _applyRawWeightDelta(item, baseW, context) {
    if (!baseW) return;

    // Just Me and Me & Jess share a light 30% taste bleed with each other, while
    // With Parents stays 100% isolated (0% bleed in either direction).
    // Only the general Quiz / My List tabs update baseline taste across profiles.
    const propagation =
      context === 'quiz' || context === 'mylist'
        ? { me: 1.0, jess: 0.55, parents: 0.35 }
        : context === 'me'
          ? { me: 1.0, jess: 0.30 }
          : context === 'jess'
            ? { me: 0.30, jess: 1.0 }
            : { parents: 1.0 };

    const pairs = getGenrePairs(item.genres);
    const era = getEraBucket(item.year);

    for (const [prof, scale] of Object.entries(propagation)) {
      const bucket = this.state.learned[prof];
      if (!bucket) continue;
      if (!bucket.genrePairs) bucket.genrePairs = {};
      if (!bucket.eras) bucket.eras = {};
      const delta = baseW * scale;

      for (const g of item.genres || []) {
        bucket.genres[g] = clamp((bucket.genres[g] || 0) + delta * 0.36, -5, 5);
      }
      for (const pair of pairs) {
        bucket.genrePairs[pair] = clamp((bucket.genrePairs[pair] || 0) + delta * 0.48, -5, 5);
      }
      for (const v of item.vibes || []) {
        bucket.vibes[v] = clamp((bucket.vibes[v] || 0) + delta * 0.46, -6, 6);
      }
      for (const a of (item.actors || []).slice(0, 4)) {
        bucket.people[a] = clamp((bucket.people[a] || 0) + delta * 0.44, -4.5, 4.5);
      }
      if (item.director) {
        bucket.people[item.director] = clamp((bucket.people[item.director] || 0) + delta * 0.62, -5, 5);
      }
      bucket.eras[era] = clamp((bucket.eras[era] || 0) + delta * 0.22, -3, 3);
    }
  }

  /**
   * Hard runtime eligibility check for profile-specific rules (in addition to catalog gating):
   * - With Parents: strictly English-language ONLY, zero Romance!
   */
  _isEligibleForProfile(item, profileId) {
    if (!item?.profiles || !item.profiles[profileId] || item.profiles[profileId] <= 0) return false;
    if (profileId === 'parents') {
      if (item.nonEnglish) return false;
      if ((item.genres || []).includes('Romance')) return false;
      if ((item.vibes || []).includes('rom-com-sharp')) return false;
    }
    return true;
  }

  /**
   * Computes a personalized score for an item under a specific profile ('me'|'jess'|'parents').
   * Uses mean-normalized vibes so 6-vibe curated items don't artificially crowd out the 3,000+ extended titles.
   */
  scoreForProfile(item, profileId) {
    if (!this._isEligibleForProfile(item, profileId)) return -999;
    const baseAffinity = item.profiles[profileId];

    const priors = BASE_VIBE_PRIORS[profileId] || {};
    const learned = this.state.learned[profileId] || createEmptyWeights();

    let score = baseAffinity * 5.0;

    // 1. Vibe priors + learned vibe weights (mean-normalized so vibe count doesn't skew base vs extended!)
    let priorVibeSum = 0;
    let learnedVibeSum = 0;
    const vibes = item.vibes || [];
    for (const v of vibes) {
      priorVibeSum += priors[v] || 0;
      learnedVibeSum += learned.vibes[v] || 0;
    }
    if (vibes.length) {
      const confidence = Math.min(1.15, 0.78 + vibes.length * 0.14);
      score += (priorVibeSum / vibes.length) * 0.65 * confidence;
      score += (learnedVibeSum / Math.sqrt(vibes.length)) * 0.80;
    }

    // 2. Learned genre & genre-pair synergy weights
    const genres = item.genres || [];
    if (genres.length) {
      let gSum = 0;
      for (const g of genres) gSum += learned.genres[g] || 0;
      score += (gSum / Math.sqrt(genres.length)) * 0.65;
    }
    const pairs = getGenrePairs(genres);
    if (pairs.length && learned.genrePairs) {
      let pSum = 0;
      for (const pair of pairs) pSum += learned.genrePairs[pair] || 0;
      score += (pSum / Math.sqrt(pairs.length)) * 0.74;
    }

    // 3. Seed favorite creators/actors + learned people weights
    for (const a of item.actors || []) {
      score += (SEED_FAVORITE_CREATORS[a] || 0) * (profileId === 'me' ? 0.65 : 0.25);
      score += (learned.people[a] || 0) * 0.72;
    }
    if (item.director) {
      score += (SEED_FAVORITE_CREATORS[item.director] || 0) * (profileId === 'me' ? 0.75 : 0.25);
      score += (learned.people[item.director] || 0) * 0.85;
    }

    // 4. Learned era preference + subtle modern polish boost
    const era = getEraBucket(item.year);
    score += (learned.eras?.[era] || 0) * 0.45;
    if (item.year >= 2022) score += 0.20;
    else if (item.year >= 2010) score += 0.10;

    // 5. Slight bonus if currently included free with a major subscription
    if (item.subscriptions && item.subscriptions.length > 0) {
      score += 0.15;
    }

    return score;
  }

  /**
   * Builds 4-layer lookup sets (IDs, IMDb IDs, normalized titles, and franchise stems)
   * across all ratings, global Not Interested dismissals, and My List entries — even before
   * catalog-extended.json finishes loading or if a legacy remake ID was pruned.
   */
  _buildBlockedSets() {
    const seenIds = new Set();
    const quizBlockedIds = new Set();
    const seenImdbs = new Set();
    const quizBlockedImdbs = new Set();
    const seenTitles = new Set();
    const quizBlockedTitles = new Set();
    const rejectedStemsGlobal = new Set();
    const rejectedStemsByProfile = { me: new Set(), jess: new Set(), parents: new Set() };
    const goodStems = new Set();
    const lovedStems = new Set();
    const anyTouchedStems = new Set();
    const unseenCooldownIds = new Set();
    const unseenCooldownImdbs = new Set();

    const addTitleBlock = (set, type, title) => {
      const nt = normalizeTitle(title);
      if (!nt) return;
      if (type) set.add(`${type}|${nt}`);
      set.add(`*|${nt}`);
    };

    for (const [id, entry] of Object.entries(this.state.ratings)) {
      if (!entry?.rating) continue;
      const item = this.byId.get(id) || (entry.imdb ? this.byImdb.get(entry.imdb) : null);
      const imdb = entry.imdb || item?.ids?.imdb || '';
      const title = item?.title || entry.title || LEGACY_REMOVED_TITLES[id] || '';
      const type = item?.type || entry.type || '';
      const isSeen = Boolean(RATING_META[entry.rating]?.seen);

      quizBlockedIds.add(id);
      if (item) quizBlockedIds.add(item.id);
      if (imdb) quizBlockedImdbs.add(imdb);
      if (title) addTitleBlock(quizBlockedTitles, type, title);

      if (isSeen) {
        seenIds.add(id);
        if (item) seenIds.add(item.id);
        if (imdb) seenImdbs.add(imdb);
        if (title) addTitleBlock(seenTitles, type, title);
      } else if (entry.rating === 'unseen') {
        unseenCooldownIds.add(id);
        if (item) unseenCooldownIds.add(item.id);
        if (imdb) unseenCooldownImdbs.add(imdb);
      }

      if (title) {
        const stem = getFranchiseStem(title);
        if (stem) {
          anyTouchedStems.add(stem);
          if (entry.rating === 'hate') {
            rejectedStemsGlobal.add(stem);
          } else if (entry.rating === 'meh') {
            // Rating "Not great" inside a specific profile ONLY suppresses that franchise in that profile!
            if (entry.context && rejectedStemsByProfile[entry.context]) {
              rejectedStemsByProfile[entry.context].add(stem);
            } else {
              rejectedStemsGlobal.add(stem);
            }
          } else if (entry.rating === 'good') {
            goodStems.add(stem);
          } else if (entry.rating === 'love') {
            lovedStems.add(stem);
          }
        }
      }
    }

    for (const prof of ['me', 'jess', 'parents']) {
      for (const id of Object.keys(this.state.notInterested?.[prof] || {})) {
        const meta = this.state.notInterestedMeta?.[id];
        const item = this.byId.get(id) || (meta?.imdb ? this.byImdb.get(meta.imdb) : null);
        const imdb = item?.ids?.imdb || meta?.imdb || '';
        const title = item?.title || meta?.title || LEGACY_REMOVED_TITLES[id] || '';
        const type = item?.type || meta?.type || '';

        seenIds.add(id);
        quizBlockedIds.add(id);
        if (item) {
          seenIds.add(item.id);
          quizBlockedIds.add(item.id);
        }
        if (imdb) {
          seenImdbs.add(imdb);
          quizBlockedImdbs.add(imdb);
        }
        if (title) {
          addTitleBlock(seenTitles, type, title);
          addTitleBlock(quizBlockedTitles, type, title);
          const stem = getFranchiseStem(title);
          if (stem) {
            rejectedStemsGlobal.add(stem);
            anyTouchedStems.add(stem);
          }
        }
      }
    }

    for (const entry of this.state.myList) {
      if (!entry?.id) continue;
      const item = this.byId.get(entry.id) || (entry.imdb ? this.byImdb.get(entry.imdb) : null);
      const imdb = entry.imdb || item?.ids?.imdb || '';
      const title = item?.title || entry.title || LEGACY_REMOVED_TITLES[entry.id] || '';
      const type = item?.type || '';

      seenIds.add(entry.id);
      quizBlockedIds.add(entry.id);
      if (item) {
        seenIds.add(item.id);
        quizBlockedIds.add(item.id);
      }
      if (imdb) {
        seenImdbs.add(imdb);
        quizBlockedImdbs.add(imdb);
      }
      if (title) {
        addTitleBlock(seenTitles, type, title);
        addTitleBlock(quizBlockedTitles, type, title);
        const stem = getFranchiseStem(title);
        if (stem) anyTouchedStems.add(stem);
      }
    }

    return {
      seenIds,
      quizBlockedIds,
      seenImdbs,
      quizBlockedImdbs,
      seenTitles,
      quizBlockedTitles,
      rejectedStemsGlobal,
      rejectedStemsByProfile,
      goodStems,
      lovedStems,
      anyTouchedStems,
      unseenCooldownIds,
      unseenCooldownImdbs
    };
  }

  _isSeededSeen(item) {
    const raw = (item.title || '').toLowerCase().trim();
    if (SEEDED_SEEN_TITLES.has(raw)) return true;
    const nt = normalizeTitle(item.title);
    return Boolean(nt && SEEDED_SEEN_NORMALIZED.has(nt));
  }

  _itemMatchesTerm(item, rawTerm) {
    const term = String(rawTerm || '').trim().toLowerCase();
    if (!item || term.length < 2) return false;
    const haystack = [
      item.title || '',
      item.director || '',
      ...(item.actors || []),
      ...(item.genres || []),
      item.synopsis || ''
    ]
      .join(' ')
      .toLowerCase();
    if (term.length <= 4 && !term.includes(' ')) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
    }
    return haystack.includes(term);
  }

  _matchesCustomBlocklist(item) {
    const list = this.state.customBlocklist;
    if (!Array.isArray(list) || list.length === 0) return false;
    for (let i = 0; i < list.length; i++) {
      if (this._itemMatchesTerm(item, list[i])) return true;
    }
    return false;
  }

  _checkBlockedForRec(item, b, profileId = null) {
    if (!item) return true;
    if (profileId && !this._isEligibleForProfile(item, profileId)) return true;
    if (this._matchesCustomBlocklist(item)) return true;
    if (this._isSeededSeen(item)) return true;
    if (b.seenIds.has(item.id)) return true;
    if (item.ids?.imdb && b.seenImdbs.has(item.ids.imdb)) return true;
    const nt = normalizeTitle(item.title);
    if (nt && (b.seenTitles.has(`${item.type}|${nt}`) || b.seenTitles.has(`*|${nt}`))) return true;
    const stem = getFranchiseStem(item.title);
    if (stem) {
      if (b.rejectedStemsGlobal.has(stem)) return true;
      if (profileId && b.rejectedStemsByProfile[profileId]?.has(stem)) return true;
    }
    return false;
  }

  _checkBlockedForQuiz(item, b) {
    if (!item) return true;
    if (this._matchesCustomBlocklist(item)) return true;
    if (this._isSeededSeen(item)) return true;
    if (b.quizBlockedIds.has(item.id)) return true;
    if (item.ids?.imdb && b.quizBlockedImdbs.has(item.ids.imdb)) return true;
    const nt = normalizeTitle(item.title);
    if (nt && (b.quizBlockedTitles.has(`${item.type}|${nt}`) || b.quizBlockedTitles.has(`*|${nt}`))) return true;
    const stem = getFranchiseStem(item.title);
    if (stem && b.anyTouchedStems.has(stem)) return true;
    return false;
  }

  isBlockedForRec(item, profileId = null) {
    return this._checkBlockedForRec(item, this._buildBlockedSets(), profileId);
  }

  isBlockedForQuiz(item) {
    return this._checkBlockedForQuiz(item, this._buildBlockedSets());
  }

  /**
   * Returns ordered recommendations for type ('movie'|'tv') and profile ('me'|'jess'|'parents').
   * Enforces 4-layer zero-repeat blocking, profile-strict boundaries, Quiz 'Never seen it' cooldown,
   * franchise dedup, and topic-cluster diversity so narrow themes never stack disproportionately.
   */
  getRecommendations(mediaType, profileId, count = 5, excludeIds = new Set()) {
    const candidates = [];
    const blocked = this._buildBlockedSets();

    // Also track franchise stems & narrow topic clusters already visible on screen
    const activeStems = new Set();
    const topicCounts = {};
    for (const exId of excludeIds) {
      const exItem = this.byId.get(exId);
      if (exItem) {
        const s = getFranchiseStem(exItem.title);
        if (s) activeStems.add(s);
        const tc = getTopicCluster(exItem);
        if (tc) topicCounts[tc] = (topicCounts[tc] || 0) + 1;
      }
    }

    for (const item of this.items) {
      if (item.type !== mediaType) continue;
      if (excludeIds.has(item.id)) continue;
      if (this._checkBlockedForRec(item, blocked, profileId)) continue;

      let rawScore = this.scoreForProfile(item, profileId);
      if (rawScore <= -900) continue;
      const stem = getFranchiseStem(item.title);
      const topic = getTopicCluster(item);

      // Strongly cool down items the user already tapped "Never seen it" on in Quiz (without saving to My List)
      if (
        blocked.unseenCooldownIds.has(item.id) ||
        (item.ids?.imdb && blocked.unseenCooldownImdbs.has(item.ids.imdb))
      ) {
        rawScore -= 4.5;
      }

      // Avoid sequel fatigue: prefer fresh discoveries over sequels of franchises already rated
      if (stem) {
        if (blocked.goodStems.has(stem)) rawScore -= 1.5;
        else if (blocked.lovedStems.has(stem)) rawScore -= 0.35;
      }

      candidates.push({
        item,
        stem,
        topic,
        score: rawScore
      });
    }

    // Sort descending once and run MMR diversity over top candidate window
    candidates.sort((a, b) => b.score - a.score);
    const selected = [];
    const genreCounts = {};
    let competitionCount = 0;
    const pool = candidates.slice(0, Math.max(160, count * 15));

    while (selected.length < count && pool.length > 0) {
      let bestIdx = -1;
      let bestAdjusted = -Infinity;

      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i];
        let penalty = 0;

        // Hard diversity: never place two entries from the same franchise in the same feed!
        if (cand.stem && activeStems.has(cand.stem)) {
          penalty += 8.0;
        }

        // Thematic cluster cap: never stack multiple WWII/Holocaust/religious dramas in the same batch!
        if (cand.topic && topicCounts[cand.topic]) {
          penalty += topicCounts[cand.topic] * 4.2;
        }

        // Dampen repeated primary genre so 5 picks feel curated and varied
        const primaryGenre = cand.item.genres?.[0];
        if (primaryGenre && genreCounts[primaryGenre]) {
          penalty += genreCounts[primaryGenre] * 0.85;
        }

        // For Me & Jess: keep Korean/cooking competition shows as a fun bonus (max 1 per 5!)
        const isComp = (cand.item.vibes || []).includes('competition-elite');
        if (isComp && competitionCount >= Math.max(1, Math.floor((selected.length + 1) / 5))) {
          penalty += 3.2;
        }

        const adj = cand.score - penalty;
        if (adj > bestAdjusted) {
          bestAdjusted = adj;
          bestIdx = i;
        }
      }

      if (bestIdx === -1) break;
      const chosen = pool.splice(bestIdx, 1)[0];
      selected.push(chosen.item);
      if (chosen.stem) activeStems.add(chosen.stem);
      if (chosen.topic) topicCounts[chosen.topic] = (topicCounts[chosen.topic] || 0) + 1;
      const pg = chosen.item.genres?.[0];
      if (pg) genreCounts[pg] = (genreCounts[pg] || 0) + 1;
      if ((chosen.item.vibes || []).includes('competition-elite')) competitionCount++;
    }

    return selected;
  }

  /**
   * Picks the next high-signal Quiz deck items (mix of movies & TV across all genres/profiles)
   * that haven't been rated, saved, dismissed, or from any franchise already interacted with.
   */
  getQuizQueue(limit = 3) {
    const blocked = this._buildBlockedSets();
    const unrated = this.items.filter((item) => !this._checkBlockedForQuiz(item, blocked));
    if (unrated.length === 0) return [];

    // Score by balanced quizPriority (capped so curated & extended classics blend cleanly) + diversity
    const recentGenres = new Set();
    const recentTopics = new Set();
    const recentTypes = [];
    const lastHist = this.state.history.filter((h) => h.context === 'quiz').slice(-6);
    for (const h of lastHist) {
      const it = this.byId.get(h.itemId);
      if (it) {
        const tc = getTopicCluster(it);
        if (tc) recentTopics.add(tc);
      }
    }
    for (const h of lastHist.slice(-3)) {
      const it = this.byId.get(h.itemId);
      if (it) {
        if (it.genres?.[0]) recentGenres.add(it.genres[0]);
        recentTypes.push(it.type);
      }
    }
    const lastType = recentTypes[recentTypes.length - 1];

    const scored = [];
    for (let i = 0; i < unrated.length; i++) {
      const item = unrated[i];
      const q = Math.min(item.quizPriority || 5, 9.2);
      const topic = getTopicCluster(item);
      let s = q * 1.35;
      if (lastType && item.type !== lastType) s += 1.3;
      if (item.genres?.[0] && recentGenres.has(item.genres[0])) s -= 1.5;
      if (topic && recentTopics.has(topic)) s -= 3.5;
      s += hashFrac(item.id) * 1.1;
      scored.push({ item, stem: getFranchiseStem(item.title), topic, s });
    }
    scored.sort((a, b) => b.s - a.s);

    const out = [];
    const usedStems = new Set();
    const usedTopics = new Set();
    for (const entry of scored) {
      if (entry.stem && usedStems.has(entry.stem)) continue;
      if (entry.topic && usedTopics.has(entry.topic)) continue;
      out.push(entry.item);
      if (entry.stem) usedStems.add(entry.stem);
      if (entry.topic) usedTopics.add(entry.topic);
      if (out.length >= limit) break;
    }
    return out;
  }

  getDisabledPlatforms() {
    return Array.isArray(this.state.disabledPlatforms) ? [...this.state.disabledPlatforms] : [];
  }

  setPlatformEnabled(platformId, enabled) {
    const pid = String(platformId || '').trim().toLowerCase();
    if (!pid) return false;
    const set = new Set(this.state.disabledPlatforms || []);
    const had = set.has(pid);
    if (enabled) set.delete(pid);
    else set.add(pid);
    if (had === set.has(pid)) return false;
    this.state.disabledPlatforms = [...set];
    this.state.prefsUpdatedAt = Date.now();
    this.tasteEpoch++;
    this.saveState();
    return true;
  }

  getCustomBlocklist() {
    return Array.isArray(this.state.customBlocklist) ? [...this.state.customBlocklist] : [];
  }

  countCustomBlockMatches(rawTerm) {
    const term = String(rawTerm || '').trim().toLowerCase();
    if (term.length < 2) return 0;
    let count = 0;
    for (let i = 0; i < this.items.length; i++) {
      if (this._itemMatchesTerm(this.items[i], term)) count++;
    }
    return count;
  }

  addCustomBlockTerm(rawTerm) {
    const term = String(rawTerm || '').trim().toLowerCase();
    if (term.length < 2) return { added: false, term, matches: 0 };
    const list = Array.isArray(this.state.customBlocklist) ? [...this.state.customBlocklist] : [];
    const matches = this.countCustomBlockMatches(term);
    if (list.includes(term)) return { added: false, term, matches };
    list.unshift(term);
    this.state.customBlocklist = list;
    this.state.prefsUpdatedAt = Date.now();
    this.tasteEpoch++;
    this.saveState();
    return { added: true, term, matches };
  }

  removeCustomBlockTerm(rawTerm) {
    const term = String(rawTerm || '').trim().toLowerCase();
    const list = Array.isArray(this.state.customBlocklist) ? this.state.customBlocklist : [];
    const next = list.filter((t) => t !== term);
    if (next.length === list.length) return false;
    this.state.customBlocklist = next;
    this.state.prefsUpdatedAt = Date.now();
    this.tasteEpoch++;
    this.saveState();
    return true;
  }

  rebuildTasteModelNow() {
    this._needsWeightRebuild = true;
    const wasExtended = this._extendedLoaded;
    this._extendedLoaded = true;
    this._rebuildLearnedWeightsIfNeeded();
    this._extendedLoaded = wasExtended;
    this.tasteEpoch++;
    this.saveState();
  }

  repairStorageMirror() {
    this.saveState();
  }

  async getStorageDiagnostics() {
    return getStorageDiagnostics();
  }

  getStats() {
    const allRatings = Object.values(this.state.ratings);
    const ratedCount = allRatings.filter((r) => RATING_META[r.rating]?.seen).length;
    const lovedCount = allRatings.filter((r) => r.rating === 'love').length;
    const myListCount = this.state.myList.length;
    const notInterestedCount = Object.keys(this.state.notInterested?.me || {}).length;
    return {
      ratedCount,
      lovedCount,
      myListCount,
      notInterestedCount,
      customBlockCount: (this.state.customBlocklist || []).length,
      disabledPlatformCount: (this.state.disabledPlatforms || []).length,
      totalCatalog: this.items.length
    };
  }

  exportBackup() {
    return JSON.stringify(this.state, null, 2);
  }

  /**
   * Restores a JSON backup file OR a pasted #sync=... URL.
   * Defaults to safe 'merge' mode so importing never wipes existing ratings unless explicitly requested.
   */
  importBackup(rawText, { mode = 'merge' } = {}) {
    const text = String(rawText || '').trim();
    if (!text) throw new Error('Backup is empty');

    // Support pasting a #sync=... URL or raw sync hash directly
    if (text.includes('#sync=')) {
      const merged = this.importSyncHash(text);
      if (merged === 0 && !decodeSyncHash(text)) {
        throw new Error('Invalid sync link');
      }
      return { kind: 'sync', merged };
    }

    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || !parsed.ratings) {
      throw new Error('Invalid backup file');
    }
    const incoming = normalizeState(parsed);

    if (mode === 'replace') {
      this.state = incoming;
      this._backfillMetadata();
      this._reconcileByImdb();
      this.rebuildTasteModelNow();
      return { kind: 'replace', merged: countUserSignals(this.state) };
    }

    // Safe merge mode: combine incoming ratings, notInterested, myList, and preferences without losing existing work
    let merged = 0;
    for (const [id, entry] of Object.entries(incoming.ratings || {})) {
      if (!entry?.rating || !RATING_META[entry.rating]) continue;
      const prev = this.state.ratings[id];
      const prevSeen = Boolean(RATING_META[prev?.rating]?.seen);
      const curSeen = Boolean(RATING_META[entry.rating]?.seen);
      if (!prev || (curSeen && !prevSeen) || (curSeen === prevSeen && (entry.timestamp || 0) > (prev.timestamp || 0))) {
        this.state.ratings[id] = { ...entry };
        delete this.state.tombstones[`r:${id}`];
        merged++;
      }
    }

    for (const [id, ts] of Object.entries(incoming.notInterested?.me || {})) {
      if (!this.state.notInterested.me[id]) {
        const stamp = Number(ts) || Date.now();
        this.state.notInterested.me[id] = stamp;
        this.state.notInterested.jess[id] = stamp;
        this.state.notInterested.parents[id] = stamp;
        if (incoming.notInterestedMeta?.[id]) {
          this.state.notInterestedMeta[id] = { ...incoming.notInterestedMeta[id] };
        }
        delete this.state.tombstones[`ni:${id}`];
        merged++;
      }
    }

    for (const entry of incoming.myList || []) {
      if (!entry?.id) continue;
      if (!this.isInMyList(entry.id) && !RATING_META[this.state.ratings[entry.id]?.rating]?.seen && !this.state.notInterested.me[entry.id]) {
        this.state.myList.push({ ...entry });
        delete this.state.tombstones[`ml:${entry.id}`];
        merged++;
      }
    }

    if ((incoming.disabledPlatforms || []).length > 0) {
      const dp = new Set([...(this.state.disabledPlatforms || []), ...incoming.disabledPlatforms]);
      if (dp.size !== (this.state.disabledPlatforms || []).length) {
        this.state.disabledPlatforms = [...dp];
        this.state.prefsUpdatedAt = Date.now();
        merged++;
      }
    }
    if ((incoming.customBlocklist || []).length > 0) {
      const cb = new Set([...(this.state.customBlocklist || []), ...incoming.customBlocklist]);
      if (cb.size !== (this.state.customBlocklist || []).length) {
        this.state.customBlocklist = [...cb];
        this.state.prefsUpdatedAt = Date.now();
        merged++;
      }
    }

    this._backfillMetadata();
    this._reconcileByImdb();
    this.rebuildTasteModelNow();
    return { kind: 'merge', merged };
  }

  resetAll() {
    this.state = defaultState();
    this.state.resetAt = Date.now();
    this.tasteEpoch++;
    this.saveState();
  }
}

function getTopicCluster(item) {
  const txt = `${item?.title || ''} ${item?.synopsis || ''}`;
  if (
    /\b(?:holocaust|auschwitz|nazi|gestapo|nuremberg|wannsee|warsaw ghetto|concentration camp|jewish|rabbi|shabbat|shiva|yiddish|synagogue|bar mitzvah|bat mitzvah)\b/i.test(
      txt
    )
  ) {
    return 'ww2-jewish-theme';
  }
  if (/\b(?:world war ii|wwii|ww2|d-day|stalingrad|normandy|third reich|hitler)\b/i.test(txt)) {
    return 'ww2-war';
  }
  if (/\b(?:biblical|jesus|christ|moses|apostle|exodus|crucifixion|commandments)\b/i.test(txt)) {
    return 'biblical-epic';
  }
  return '';
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function hashFrac(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}
