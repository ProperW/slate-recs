/**
 * Adaptive Multi-Profile Recommendation Engine for Slate.
 *
 * - Anchored to user's initial taste seeds (Just Me, Me & Jess, With Parents)
 *   and strict global quality criteria baked into the vetted catalog.
 * - Ratings immediately update learned weights across genres, vibes, actors, and directors.
 * - Profile-aware propagation:
 *     - Quiz ratings update global taste + propagate across profiles while respecting
 *       each profile's boundaries (e.g., Parents content guardrails, Jess's balanced mix).
 *     - Profile-specific ratings apply 100% to that profile + 35% shared quality signal.
 * - Full undo support restores exact weights, ratings, and card position.
 */

import {
  readLocalState,
  persistStateEverywhere,
  readAllDurableStates,
  countUserSignals,
  encodeSyncHash,
  decodeSyncHash
} from './storage.js';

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

/**
 * Initial taste prior vectors built directly from the user's explicit stated favorites:
 * - Just Me: Westerns, Epics, Smart Sci-Fi, Craft Action, Heists, True Stories, Comedies,
 *            Fantasy, Wes Anderson, Nolan, Villeneuve, Vince Gilligan, Brad Pitt, Matt Damon.
 * - Me & Jess: Lighter/engaging hits, sharp comedies, balanced top-tier rom-coms,
 *              elite Korean/Japanese physical/cooking/strategy competitions as bonus category.
 * - With Parents: Low gore/violence/sex, inspiring/true/happy stories, Lion King-tier animation.
 */
const BASE_VIBE_PRIORS = {
  me: {
    'western': 1.45,
    'epic': 1.35,
    'sci-fi-grounded': 1.35,
    'heist': 1.30,
    'action-craft': 1.25,
    'true-story': 1.15,
    'fantasy-world': 1.15,
    'sharp-dialogue': 1.15,
    'thriller-smart': 1.10,
    'historical': 1.05,
    'witty': 1.0,
    'mind-bending': 1.05,
    'limited-tight': 1.25,
    'whimsical-auteur': 0.95,
    'rom-com-sharp': -0.45,
    'competition-elite': -0.3
  },
  jess: {
    'witty': 1.30,
    'feel-good': 1.15,
    'lighthearted': 1.20,
    'rom-com-sharp': 1.10,
    'heist': 1.15,
    'sharp-dialogue': 1.10,
    'fast-paced': 1.10,
    'competition-elite': 0.95, // Bonus category: balanced, not dominating!
    'animated-masterpiece': 1.0,
    'limited-tight': 1.15,
    'sci-fi-grounded': 0.85,
    'true-story': 0.95,
    'intense': -0.45
  },
  parents: {
    'inspiring': 1.55,
    'true-story': 1.50,
    'feel-good': 1.45,
    'animated-masterpiece': 1.45,
    'family-safe': 1.50,
    'lighthearted': 1.10,
    'witty': 0.95,
    'epic': 0.85,
    'limited-tight': 1.10,
    'intense': -1.40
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
 * Extracts a safe multi-word / long franchise stem (e.g. "how to train your dragon",
 * "toy story", "john wick") so dismissing/disliking one entry suppresses its sequels & remakes,
 * while loving one boosts unseen sequels. Single short words ("dark", "drive", "king") return "".
 */
function getFranchiseStem(title) {
  const clean = (title || '')
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/[’']/g, "'")
    .trim();
  for (const prefix of ['harry potter', 'lord of the rings', 'pirates of the caribbean', 'mission: impossible', 'how to train your dragon', 'star wars']) {
    if (clean.includes(prefix)) return prefix;
  }
  const base = clean
    .split(/[:–—]| - /)[0]
    .replace(/\s+(?:part\s+)?(?:[2-9]|ii|iii|iv|v|vi)$/i, '')
    .replace(/^(?:the|a|an)\s+/, '')
    .trim();
  return base.includes(' ') || base.length >= 8 ? base : '';
}

function createEmptyWeights() {
  return { genres: {}, genrePairs: {}, vibes: {}, people: {}, eras: {} };
}

function defaultState() {
  return {
    version: 3,
    updatedAt: 0,
    // id -> { rating: 'love'|'good'|'meh'|'hate'|'unseen', context, imdb, timestamp }
    ratings: {},
    // Dismissed unwatched titles ("Not interested"): synced globally across profiles
    notInterested: { me: {}, jess: {}, parents: {} },
    // Running backlog ("My List"): array of { id, addedAt, context, imdb }
    myList: [],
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

function normalizeState(parsed) {
  if (!parsed || typeof parsed !== 'object') return defaultState();
  const base = defaultState();

  // Promote any prior per-profile notInterested/deferred dismissals across all profiles
  // so dismissing a title on one profile never lets it reappear on another profile!
  const mergedNi = {
    ...(parsed.deferred?.me || {}),
    ...(parsed.deferred?.jess || {}),
    ...(parsed.deferred?.parents || {}),
    ...(parsed.notInterested?.me || {}),
    ...(parsed.notInterested?.jess || {}),
    ...(parsed.notInterested?.parents || {})
  };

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
    version: 3,
    updatedAt: parsed.updatedAt || 0,
    ratings: parsed.ratings && typeof parsed.ratings === 'object' ? { ...parsed.ratings } : {},
    notInterested: {
      me: { ...mergedNi },
      jess: { ...mergedNi },
      parents: { ...mergedNi }
    },
    myList: Array.isArray(parsed.myList) ? parsed.myList.map((e) => ({ ...e })) : [],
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
    this._indexItems(catalogItems || []);
    this.state = this.loadState();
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
   * Merges thousands of extended vetted titles loaded asynchronously after initial boot
   * without touching any existing curated ID or user rating.
   */
  mergeExtendedItems(extraItems) {
    const before = this.items.length;
    this._indexItems(extraItems || []);
    const added = this.items.length - before;
    if (added > 0) {
      this._reconcileByImdb();
      if (this._syncedSinceBoot) {
        this._needsWeightRebuild = true;
      }
      this._rebuildLearnedWeightsIfNeeded();
    }
    return added;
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
          this.state.ratings[canonical.id] = { ...entry };
          changed = true;
        }
      }
    }
    for (const entry of this.state.myList) {
      if (!this.byId.has(entry.id) && entry?.imdb && this.byImdb.has(entry.imdb)) {
        entry.id = this.byImdb.get(entry.imdb).id;
        changed = true;
      }
    }
    if (changed) this.saveState();
  }

  _rebuildLearnedWeightsIfNeeded() {
    if (!this._needsWeightRebuild) return;
    this._needsWeightRebuild = false;
    this.state.learned = {
      me: createEmptyWeights(),
      jess: createEmptyWeights(),
      parents: createEmptyWeights()
    };
    for (const [id, entry] of Object.entries(this.state.ratings)) {
      const item = this.byId.get(id);
      if (!item) continue;
      if (RATING_META[entry.rating]?.seen) {
        this._applyWeightDelta(item, entry.rating, entry.context || 'quiz', 1);
      }
    }
    // Apply not_interested signal once per dismissed item
    const dismissedIds = Object.keys(this.state.notInterested.me || {});
    for (const id of dismissedIds) {
      const item = this.byId.get(id);
      if (item) this._applyRawWeightDelta(item, RATING_META.not_interested.weight, 'quiz');
    }
    for (const entry of this.state.myList) {
      const item = this.byId.get(entry.id);
      if (item) this._applyRawWeightDelta(item, MYLIST_INTEREST_WEIGHT, entry.context || 'me');
    }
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
   */
  async hydrateDurableState() {
    const snapshots = await readAllDurableStates();
    if (snapshots.length === 0) return false;

    const allStates = [this.state, ...snapshots.map((s) => normalizeState(s))];
    const beforeCount = countUserSignals(this.state);

    // Union-merge ratings (newest timestamp per item wins; seen beats unseen)
    const mergedRatings = {};
    for (const st of allStates) {
      for (const [id, entry] of Object.entries(st.ratings || {})) {
        if (!entry?.rating) continue;
        const prev = mergedRatings[id];
        if (!prev) {
          mergedRatings[id] = { ...entry };
        } else {
          const prevSeen = Boolean(RATING_META[prev.rating]?.seen);
          const curSeen = Boolean(RATING_META[entry.rating]?.seen);
          if ((curSeen && !prevSeen) || ((curSeen === prevSeen) && (entry.timestamp || 0) > (prev.timestamp || 0))) {
            mergedRatings[id] = { ...entry };
          }
        }
      }
    }

    // Union-merge global notInterested
    const mergedNi = {};
    for (const st of allStates) {
      for (const prof of ['me', 'jess', 'parents']) {
        for (const [id, ts] of Object.entries(st.notInterested?.[prof] || {})) {
          if (!mergedNi[id] || ts > mergedNi[id]) mergedNi[id] = ts;
        }
      }
    }

    // Union-merge myList preserving newest order, excluding already-seen or dismissed items
    const mlMap = new Map();
    for (const st of allStates) {
      for (const entry of st.myList || []) {
        if (!entry?.id) continue;
        if (RATING_META[mergedRatings[entry.id]?.rating]?.seen) continue;
        if (mergedNi[entry.id]) continue;
        const prev = mlMap.get(entry.id);
        if (!prev || (entry.addedAt || 0) > (prev.addedAt || 0)) {
          mlMap.set(entry.id, { ...entry });
        }
      }
    }
    const mergedMyList = [...mlMap.values()].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

    // Pick freshest state metadata & check if union recovered extra selections
    const latestTs = Math.max(...allStates.map((s) => s.updatedAt || 0));
    const candidate = {
      ...this.state,
      version: 3,
      updatedAt: latestTs,
      ratings: mergedRatings,
      notInterested: { me: { ...mergedNi }, jess: { ...mergedNi }, parents: { ...mergedNi } },
      myList: mergedMyList
    };

    const afterCount = countUserSignals(candidate);
    if (afterCount > beforeCount) {
      this.state = candidate;
      this._needsWeightRebuild = true;
      this._reconcileByImdb();
      this._rebuildLearnedWeightsIfNeeded();
      return true;
    }

    // Also upgrade v1/v2 learned weights to include new genrePairs & eras on first v3 boot
    if (afterCount > 0 && (!this.state.learned?.me?.genrePairs || Object.keys(this.state.learned.me.genrePairs).length === 0)) {
      this._needsWeightRebuild = true;
      this._rebuildLearnedWeightsIfNeeded();
      return false;
    }

    if (afterCount > 0) {
      persistStateEverywhere(this.state);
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
      if (!this.state.ratings[targetId]) {
        this.state.ratings[targetId] = {
          rating,
          context: ctx || 'quiz',
          imdb: imdb || this.byId.get(targetId)?.ids?.imdb || '',
          timestamp: Date.now()
        };
        merged++;
      }
    }

    for (const prof of ['me', 'jess', 'parents']) {
      for (const id of compact.ni?.[prof] || []) {
        if (!this.state.notInterested[prof][id]) {
          this.state.notInterested[prof][id] = Date.now();
          merged++;
        }
      }
    }

    for (const tuple of compact.ml || []) {
      const [id, ctx, imdb] = Array.isArray(tuple) ? tuple : [tuple, 'me', ''];
      const targetId = this.byId.has(id) ? id : imdb && this.byImdb.has(imdb) ? this.byImdb.get(imdb).id : id;
      if (!this.isInMyList(targetId) && !RATING_META[this.state.ratings[targetId]?.rating]?.seen) {
        this.state.myList.push({
          id: targetId,
          addedAt: Date.now(),
          context: ctx || 'me',
          imdb: imdb || this.byId.get(targetId)?.ids?.imdb || ''
        });
        merged++;
      }
    }

    if (merged > 0) {
      this._syncedSinceBoot = true;
      this._needsWeightRebuild = true;
      this._rebuildLearnedWeightsIfNeeded();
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

    const snapshot = {
      action: 'mylist_add',
      itemId,
      context,
      prevRating: this.state.ratings[itemId] ? { ...this.state.ratings[itemId] } : null,
      timestamp: Date.now()
    };

    this.state.myList.unshift({
      id: itemId,
      addedAt: Date.now(),
      context,
      imdb: item.ids?.imdb || ''
    });
    this._applyRawWeightDelta(item, MYLIST_INTEREST_WEIGHT, context);

    if (context === 'quiz' && !this.state.ratings[itemId]) {
      this.state.ratings[itemId] = {
        rating: 'unseen',
        context: 'quiz',
        imdb: item.ids?.imdb || '',
        timestamp: Date.now()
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
    this._applyRawWeightDelta(item, -MYLIST_INTEREST_WEIGHT, removed.context || 'me');

    this.state.history.push(snapshot);
    if (this.state.history.length > 25) this.state.history.shift();
    this.tasteEpoch++;
    this.saveState();
    return snapshot;
  }

  getMyList(filterType = 'all') {
    return this.state.myList
      .map((entry) => this.byId.get(entry.id))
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
   * Removes a single saved rating (from Rated History) and reverses its taste weights.
   */
  removeRating(itemId) {
    const entry = this.state.ratings[itemId];
    if (!entry) return false;
    const item = this.byId.get(itemId);
    if (item && RATING_META[entry.rating]?.seen) {
      this._applyWeightDelta(item, entry.rating, entry.context || 'quiz', -1);
    }
    delete this.state.ratings[itemId];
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
      prevMyListIdx: myListIdx,
      prevMyListEntry: myListEntry,
      timestamp: Date.now()
    };

    if (rating === 'unseen') {
      // Quiz-only: haven't seen it, neutral signal, stays eligible for Recommendations
      this.state.ratings[itemId] = {
        rating: 'unseen',
        context: 'quiz',
        imdb: item.ids?.imdb || '',
        timestamp: Date.now()
      };
    } else if (rating === 'not_interested') {
      // Haven't seen it, not interested -> hide globally across ALL profiles & Quiz so it never repeats!
      const now = Date.now();
      this.state.notInterested.me[itemId] = now;
      this.state.notInterested.jess[itemId] = now;
      this.state.notInterested.parents[itemId] = now;
      const weightCtx = context === 'mylist' ? 'quiz' : context;
      this._applyRawWeightDelta(item, RATING_META.not_interested.weight, weightCtx);

      // Also remove from My List if it was saved there, reversing provisional bookmark weight
      if (myListIdx !== -1) {
        this.state.myList.splice(myListIdx, 1);
        this._applyRawWeightDelta(item, -MYLIST_INTEREST_WEIGHT, myListEntry.context || 'me');
      }
    } else {
      // Seen ratings: love / good / meh / hate
      const weightCtx = context === 'mylist' ? 'quiz' : context;
      if (snapshot.prevRating && RATING_META[snapshot.prevRating.rating]?.seen) {
        this._applyWeightDelta(item, snapshot.prevRating.rating, snapshot.prevRating.context, -1);
      }
      this.state.ratings[itemId] = {
        rating,
        context: weightCtx,
        imdb: item.ids?.imdb || '',
        timestamp: Date.now()
      };
      this._applyWeightDelta(item, rating, weightCtx, 1);

      // Once watched & rated, automatically clear from My List backlog and replace provisional bookmark weight
      if (myListIdx !== -1) {
        this.state.myList.splice(myListIdx, 1);
        this._applyRawWeightDelta(item, -MYLIST_INTEREST_WEIGHT, myListEntry.context || 'me');
      }
    }

    this.state.history.push(snapshot);
    if (this.state.history.length > 25) this.state.history.shift();
    if (rating !== 'unseen') this.tasteEpoch++;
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

    if (snap.action === 'mylist_add') {
      const idx = this.state.myList.findIndex((e) => e.id === snap.itemId);
      if (idx !== -1) this.state.myList.splice(idx, 1);
      this._applyRawWeightDelta(item, -MYLIST_INTEREST_WEIGHT, snap.context);
      if (snap.context === 'quiz') {
        if (snap.prevRating) this.state.ratings[snap.itemId] = snap.prevRating;
        else delete this.state.ratings[snap.itemId];
      }
      this.tasteEpoch++;
      this.saveState();
      return snap;
    }

    if (snap.action === 'mylist_remove') {
      if (!this.isInMyList(snap.itemId) && snap.prevEntry) {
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
      if (snap.prevRating) this.state.ratings[snap.itemId] = snap.prevRating;
      else delete this.state.ratings[snap.itemId];
    } else if (snap.rating === 'not_interested') {
      for (const prof of ['me', 'jess', 'parents']) {
        const prevVal =
          snap.prevNotInterested && typeof snap.prevNotInterested === 'object'
            ? snap.prevNotInterested[prof]
            : prof === snap.context
              ? snap.prevNotInterested
              : null;
        if (prevVal != null) this.state.notInterested[prof][snap.itemId] = prevVal;
        else delete this.state.notInterested[prof][snap.itemId];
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
      }
    }

    // Restore My List entry and provisional bookmark weight if rating removed it
    if (snap.prevMyListEntry && !this.isInMyList(snap.itemId)) {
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

    const propagation =
      context === 'quiz' || context === 'mylist'
        ? { me: 1.0, jess: 0.65, parents: 0.45 }
        : context === 'me'
          ? { me: 1.0, jess: 0.30, parents: 0.20 }
          : context === 'jess'
            ? { me: 0.30, jess: 1.0, parents: 0.25 }
            : { me: 0.20, jess: 0.25, parents: 1.0 };

    const pairs = getGenrePairs(item.genres);
    const era = getEraBucket(item.year);

    for (const [prof, scale] of Object.entries(propagation)) {
      const bucket = this.state.learned[prof];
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
   * Computes a personalized score for an item under a specific profile ('me'|'jess'|'parents').
   */
  scoreForProfile(item, profileId) {
    const baseAffinity = item.profiles?.[profileId];
    if (baseAffinity == null || baseAffinity <= 0) return -999;

    const priors = BASE_VIBE_PRIORS[profileId] || {};
    const learned = this.state.learned[profileId] || createEmptyWeights();

    let score = baseAffinity * 5.0;

    // 1. Vibe priors + learned vibe weights
    let vibeSum = 0;
    const vibes = item.vibes || [];
    for (const v of vibes) {
      vibeSum += (priors[v] || 0) * 0.45 + (learned.vibes[v] || 0) * 0.80;
    }
    if (vibes.length) score += vibeSum / Math.sqrt(vibes.length);

    // 2. Learned genre & genre-pair synergy weights (normalized so 3-genre items don't dominate unfairly)
    const genres = item.genres || [];
    if (genres.length) {
      let gSum = 0;
      for (const g of genres) gSum += learned.genres[g] || 0;
      score += (gSum / Math.sqrt(genres.length)) * 0.62;
    }
    const pairs = getGenrePairs(genres);
    if (pairs.length && learned.genrePairs) {
      let pSum = 0;
      for (const pair of pairs) pSum += learned.genrePairs[pair] || 0;
      score += (pSum / Math.sqrt(pairs.length)) * 0.72;
    }

    // 3. Seed favorite creators/actors + learned people weights
    for (const a of item.actors || []) {
      score += (SEED_FAVORITE_CREATORS[a] || 0) * (profileId === 'me' ? 0.65 : 0.35);
      score += (learned.people[a] || 0) * 0.72;
    }
    if (item.director) {
      score += (SEED_FAVORITE_CREATORS[item.director] || 0) * (profileId === 'me' ? 0.75 : 0.40);
      score += (learned.people[item.director] || 0) * 0.85;
    }

    // 4. Learned era preference + subtle modern polish boost
    const era = getEraBucket(item.year);
    score += (learned.eras?.[era] || 0) * 0.45;
    if (item.year >= 2022) score += 0.25;
    else if (item.year >= 2010) score += 0.12;

    // 5. Slight bonus if currently included free with a major subscription
    if (item.subscriptions && item.subscriptions.length > 0) {
      score += 0.16;
    }

    return score;
  }

  /**
   * Builds fast lookup sets of IMDb IDs and rejected franchise stems for already-rated,
   * dismissed, and saved titles so no title or disliked franchise sequel can ever reappear.
   */
  _buildBlockedSets() {
    const seenImdbs = new Set();
    const quizBlockedImdbs = new Set();
    const rejectedStems = new Set();
    const lovedStems = new Set();

    for (const [id, entry] of Object.entries(this.state.ratings)) {
      const item = this.byId.get(id) || (entry?.imdb ? this.byImdb.get(entry.imdb) : null);
      const imdb = entry?.imdb || item?.ids?.imdb;
      if (imdb) {
        quizBlockedImdbs.add(imdb);
        if (RATING_META[entry.rating]?.seen) seenImdbs.add(imdb);
      }
      if (item) {
        const stem = getFranchiseStem(item.title);
        if (stem) {
          if (entry.rating === 'hate' || entry.rating === 'meh') rejectedStems.add(stem);
          else if (entry.rating === 'love') lovedStems.add(stem);
        }
      }
    }
    for (const prof of ['me', 'jess', 'parents']) {
      for (const id of Object.keys(this.state.notInterested?.[prof] || {})) {
        const item = this.byId.get(id);
        if (item?.ids?.imdb) {
          seenImdbs.add(item.ids.imdb);
          quizBlockedImdbs.add(item.ids.imdb);
        }
        if (item) {
          const stem = getFranchiseStem(item.title);
          if (stem) rejectedStems.add(stem);
        }
      }
    }
    for (const entry of this.state.myList) {
      const item = this.byId.get(entry.id) || (entry?.imdb ? this.byImdb.get(entry.imdb) : null);
      const imdb = entry?.imdb || item?.ids?.imdb;
      if (imdb) {
        seenImdbs.add(imdb);
        quizBlockedImdbs.add(imdb);
      }
    }
    // If user explicitly loved an entry in a franchise, never accidentally suppress it
    for (const s of lovedStems) rejectedStems.delete(s);
    return { seenImdbs, quizBlockedImdbs, rejectedStems, lovedStems };
  }

  _isSeededSeen(item) {
    return SEEDED_SEEN_TITLES.has((item.title || '').toLowerCase().trim());
  }

  /**
   * Returns ordered recommendations for type ('movie'|'tv') and profile ('me'|'jess'|'parents').
   * Applies MMR-inspired diversity balancing so every set of 5 feels varied and exciting
   * (e.g., never flooding Me & Jess with 4 reality competition shows in a row!).
   */
  getRecommendations(mediaType, profileId, count = 5, excludeIds = new Set()) {
    const candidates = [];
    const ni = this.state.notInterested || {};
    const myListSet = new Set(this.state.myList.map((e) => e.id));
    const { seenImdbs, rejectedStems, lovedStems } = this._buildBlockedSets();

    for (const item of this.items) {
      if (item.type !== mediaType) continue;
      if (excludeIds.has(item.id)) continue;
      if (this._isSeededSeen(item)) continue;

      const r = this.state.ratings[item.id];
      // Exclude items already watched/rated (love/good/meh/hate); KEEP 'unseen' from Quiz!
      if (r && RATING_META[r.rating]?.seen) continue;

      // Exclude items marked "Not interested" on ANY profile so dismissed picks never reappear
      if (ni.me?.[item.id] || ni.jess?.[item.id] || ni.parents?.[item.id]) continue;

      // Exclude items already saved in My List so Recommendations surface fresh discoveries
      if (myListSet.has(item.id)) continue;

      // Extra IMDb-level safety check
      if (item.ids?.imdb && seenImdbs.has(item.ids.imdb)) continue;

      // Suppress sequels/remakes of franchises the user already hated, disliked, or passed on
      const stem = getFranchiseStem(item.title);
      if (stem && rejectedStems.has(stem)) continue;

      // Must be eligible for this profile (enforces With Parents & Jess & Me rules!)
      if (!item.profiles || !item.profiles[profileId]) continue;

      let rawScore = this.scoreForProfile(item, profileId);
      if (stem && lovedStems.has(stem)) rawScore += 1.4;
      candidates.push({
        item,
        score: rawScore
      });
    }

    // Sort descending once and run MMR diversity over top candidate window (fast even with 5,000+ titles!)
    candidates.sort((a, b) => b.score - a.score);
    const selected = [];
    const genreCounts = {};
    let competitionCount = 0;
    const pool = candidates.slice(0, Math.max(120, count * 12));

    while (selected.length < count && pool.length > 0) {
      let bestIdx = 0;
      let bestAdjusted = -Infinity;

      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i];
        let penalty = 0;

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

      const chosen = pool.splice(bestIdx, 1)[0];
      selected.push(chosen.item);
      const pg = chosen.item.genres?.[0];
      if (pg) genreCounts[pg] = (genreCounts[pg] || 0) + 1;
      if ((chosen.item.vibes || []).includes('competition-elite')) competitionCount++;
    }

    return selected;
  }

  /**
   * Picks the next high-signal Quiz deck items (mix of movies & TV across all genres/profiles)
   * that haven't been rated, saved to My List, dismissed as Not interested, or pre-stated as seen.
   */
  getQuizQueue(limit = 3) {
    const myListSet = new Set(this.state.myList.map((e) => e.id));
    const ni = this.state.notInterested || {};
    const { quizBlockedImdbs, rejectedStems } = this._buildBlockedSets();
    const unrated = this.items.filter((item) => {
      if (this._isSeededSeen(item)) return false;
      if (this.state.ratings[item.id]) return false;
      if (myListSet.has(item.id)) return false;
      if (ni.me?.[item.id] || ni.jess?.[item.id] || ni.parents?.[item.id]) return false;
      if (item.ids?.imdb && quizBlockedImdbs.has(item.ids.imdb)) return false;
      const stem = getFranchiseStem(item.title);
      if (stem && rejectedStems.has(stem)) return false;
      return true;
    });
    if (unrated.length === 0) return [];

    // Score by quizPriority + slight genre diversity relative to recently rated quiz items
    const recentGenres = new Set();
    const recentTypes = [];
    const lastHist = this.state.history.filter((h) => h.context === 'quiz').slice(-3);
    for (const h of lastHist) {
      const it = this.byId.get(h.itemId);
      if (it) {
        if (it.genres?.[0]) recentGenres.add(it.genres[0]);
        recentTypes.push(it.type);
      }
    }
    const lastType = recentTypes[recentTypes.length - 1];

    // Keep top items fast without sorting 5,000 objects when only limit=3 are needed
    const top = [];
    for (let i = 0; i < unrated.length; i++) {
      const item = unrated[i];
      let s = (item.quizPriority || 5) * 1.4;
      if (lastType && item.type !== lastType) s += 1.3;
      if (item.genres?.[0] && recentGenres.has(item.genres[0])) s -= 1.5;
      s += hashFrac(item.id) * 0.9;

      if (top.length < limit) {
        top.push({ item, s });
        top.sort((a, b) => b.s - a.s);
      } else if (s > top[top.length - 1].s) {
        top[top.length - 1] = { item, s };
        top.sort((a, b) => b.s - a.s);
      }
    }
    return top.map((x) => x.item);
  }

  getStats() {
    const allRatings = Object.values(this.state.ratings);
    const ratedCount = allRatings.filter((r) => RATING_META[r.rating]?.seen).length;
    const lovedCount = allRatings.filter((r) => r.rating === 'love').length;
    const myListCount = this.state.myList.length;
    return { ratedCount, lovedCount, myListCount, totalCatalog: this.items.length };
  }

  exportBackup() {
    return JSON.stringify(this.state, null, 2);
  }

  importBackup(jsonText) {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || !parsed.ratings) {
      throw new Error('Invalid backup file');
    }
    this.state = normalizeState(parsed);
    this._reconcileByImdb();
    this._needsWeightRebuild = true;
    this._rebuildLearnedWeightsIfNeeded();
  }

  resetAll() {
    this.state = defaultState();
    this.tasteEpoch++;
    this.saveState();
  }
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
