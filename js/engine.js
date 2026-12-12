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

const STORAGE_KEY = 'slate_taste_state_v1';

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

function createEmptyWeights() {
  return { genres: {}, vibes: {}, people: {} };
}

function defaultState() {
  return {
    version: 2,
    // id -> { rating: 'love'|'good'|'meh'|'hate'|'unseen', context, timestamp }
    ratings: {},
    // Per-profile unseen passes ("Not interested" on Recommendations): profile -> { id: timestamp }
    notInterested: { me: {}, jess: {}, parents: {} },
    // Running backlog ("My List"): array of { id, addedAt, context }
    myList: [],
    // Learned preference deltas per profile
    learned: {
      me: createEmptyWeights(),
      jess: createEmptyWeights(),
      parents: createEmptyWeights()
    },
    // Recent history stack for Undo
    history: []
  };
}

export class RecommendationEngine {
  constructor(catalogItems) {
    this.items = catalogItems || [];
    this.byId = new Map(this.items.map((item) => [item.id, item]));
    this.state = this.loadState();
  }

  loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        ...defaultState(),
        ...parsed,
        notInterested: {
          me: {},
          jess: {},
          parents: {},
          ...(parsed.deferred || {}),
          ...(parsed.notInterested || {})
        },
        myList: Array.isArray(parsed.myList) ? parsed.myList : [],
        learned: {
          me: { ...createEmptyWeights(), ...(parsed.learned?.me || {}) },
          jess: { ...createEmptyWeights(), ...(parsed.learned?.jess || {}) },
          parents: { ...createEmptyWeights(), ...(parsed.learned?.parents || {}) }
        },
        history: Array.isArray(parsed.history) ? parsed.history.slice(-25) : []
      };
    } catch {
      return defaultState();
    }
  }

  saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // ignore quota errors
    }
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

    this.state.myList.unshift({ id: itemId, addedAt: Date.now(), context });
    this._applyRawWeightDelta(item, MYLIST_INTEREST_WEIGHT, context);

    if (context === 'quiz' && !this.state.ratings[itemId]) {
      this.state.ratings[itemId] = { rating: 'unseen', context: 'quiz', timestamp: Date.now() };
    }

    this.state.history.push(snapshot);
    if (this.state.history.length > 25) this.state.history.shift();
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
    this.saveState();
    return snapshot;
  }

  getMyList(filterType = 'all') {
    return this.state.myList
      .map((entry) => this.byId.get(entry.id))
      .filter((item) => item && (filterType === 'all' || item.type === filterType));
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
      prevNotInterested:
        context === 'me' || context === 'jess' || context === 'parents'
          ? (this.state.notInterested[context]?.[itemId] ?? null)
          : {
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
      this.state.ratings[itemId] = { rating: 'unseen', context: 'quiz', timestamp: Date.now() };
    } else if (rating === 'not_interested') {
      // Haven't seen it, but not interested based on what's shown -> learn negative interest signal
      if (context === 'me' || context === 'jess' || context === 'parents') {
        this.state.notInterested[context][itemId] = Date.now();
        this._applyRawWeightDelta(item, RATING_META.not_interested.weight, context);
      } else {
        // From My List: hide across all profiles & apply negative interest
        const now = Date.now();
        this.state.notInterested.me[itemId] = now;
        this.state.notInterested.jess[itemId] = now;
        this.state.notInterested.parents[itemId] = now;
        this._applyRawWeightDelta(item, RATING_META.not_interested.weight, 'quiz');
      }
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
      this.state.ratings[itemId] = { rating, context: weightCtx, timestamp: Date.now() };
      this._applyWeightDelta(item, rating, weightCtx, 1);

      // Once watched & rated, automatically clear from My List backlog and replace provisional bookmark weight
      if (myListIdx !== -1) {
        this.state.myList.splice(myListIdx, 1);
        this._applyRawWeightDelta(item, -MYLIST_INTEREST_WEIGHT, myListEntry.context || 'me');
      }
    }

    this.state.history.push(snapshot);
    if (this.state.history.length > 25) this.state.history.shift();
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
      this.saveState();
      return snap;
    }

    if (snap.action === 'mylist_remove') {
      if (!this.isInMyList(snap.itemId) && snap.prevEntry) {
        const pos = Math.min(snap.prevIndex ?? 0, this.state.myList.length);
        this.state.myList.splice(pos, 0, snap.prevEntry);
      }
      this._applyRawWeightDelta(item, MYLIST_INTEREST_WEIGHT, snap.context);
      this.saveState();
      return snap;
    }

    // Standard rating undo
    if (snap.rating === 'unseen') {
      if (snap.prevRating) this.state.ratings[snap.itemId] = snap.prevRating;
      else delete this.state.ratings[snap.itemId];
    } else if (snap.rating === 'not_interested') {
      if (snap.context === 'me' || snap.context === 'jess' || snap.context === 'parents') {
        if (snap.prevNotInterested != null) this.state.notInterested[snap.context][snap.itemId] = snap.prevNotInterested;
        else delete this.state.notInterested[snap.context][snap.itemId];
        this._applyRawWeightDelta(item, -RATING_META.not_interested.weight, snap.context);
      } else {
        for (const prof of ['me', 'jess', 'parents']) {
          const prevVal = snap.prevNotInterested?.[prof];
          if (prevVal != null) this.state.notInterested[prof][snap.itemId] = prevVal;
          else delete this.state.notInterested[prof][snap.itemId];
        }
        this._applyRawWeightDelta(item, -RATING_META.not_interested.weight, 'quiz');
      }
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

    for (const [prof, scale] of Object.entries(propagation)) {
      const bucket = this.state.learned[prof];
      const delta = baseW * scale;

      for (const g of item.genres || []) {
        bucket.genres[g] = clamp((bucket.genres[g] || 0) + delta * 0.28, -4, 4);
      }
      for (const v of item.vibes || []) {
        bucket.vibes[v] = clamp((bucket.vibes[v] || 0) + delta * 0.38, -5, 5);
      }
      for (const a of (item.actors || []).slice(0, 3)) {
        bucket.people[a] = clamp((bucket.people[a] || 0) + delta * 0.32, -3.5, 3.5);
      }
      if (item.director) {
        bucket.people[item.director] = clamp((bucket.people[item.director] || 0) + delta * 0.45, -4, 4);
      }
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

    // Vibe priors + learned vibe weights
    let vibeSum = 0;
    const vibes = item.vibes || [];
    for (const v of vibes) {
      vibeSum += (priors[v] || 0) * 0.45 + (learned.vibes[v] || 0) * 0.65;
    }
    if (vibes.length) score += vibeSum / Math.sqrt(vibes.length);

    // Learned genre weights
    for (const g of item.genres || []) {
      score += (learned.genres[g] || 0) * 0.45;
    }

    // Seed favorite creators/actors + learned people weights
    for (const a of item.actors || []) {
      score += (SEED_FAVORITE_CREATORS[a] || 0) * (profileId === 'me' ? 0.65 : 0.35);
      score += (learned.people[a] || 0) * 0.55;
    }
    if (item.director) {
      score += (SEED_FAVORITE_CREATORS[item.director] || 0) * (profileId === 'me' ? 0.75 : 0.40);
      score += (learned.people[item.director] || 0) * 0.65;
    }

    // Slight preference for newer/modern crisp cinema (unless super acclaimed)
    if (item.year >= 2022) score += 0.28;
    else if (item.year >= 2010) score += 0.14;

    // Slight bonus if currently included free with a major subscription
    if (item.subscriptions && item.subscriptions.length > 0) {
      score += 0.18;
    }

    return score;
  }

  /**
   * Returns ordered recommendations for type ('movie'|'tv') and profile ('me'|'jess'|'parents').
   * Applies MMR-inspired diversity balancing so every set of 5 feels varied and exciting
   * (e.g., never flooding Me & Jess with 4 reality competition shows in a row!).
   */
  getRecommendations(mediaType, profileId, count = 5, excludeIds = new Set()) {
    const candidates = [];
    const passedMap = this.state.notInterested[profileId] || {};
    const myListSet = new Set(this.state.myList.map((e) => e.id));

    for (const item of this.items) {
      if (item.type !== mediaType) continue;
      if (excludeIds.has(item.id)) continue;

      const r = this.state.ratings[item.id];
      // Exclude items already watched/rated (love/good/meh/hate); KEEP 'unseen' from Quiz!
      if (r && RATING_META[r.rating]?.seen) continue;

      // Exclude items explicitly marked "Not interested" on this profile
      if (passedMap[item.id]) continue;

      // Exclude items already saved in My List so Recommendations surface fresh discoveries
      if (myListSet.has(item.id)) continue;

      // Must be eligible for this profile (enforces With Parents & Jess & Me rules!)
      if (!item.profiles || !item.profiles[profileId]) continue;

      const rawScore = this.scoreForProfile(item, profileId);
      candidates.push({
        item,
        score: rawScore
      });
    }

    // Greedy diversity-aware selection
    const selected = [];
    const genreCounts = {};
    let competitionCount = 0;
    const pool = [...candidates];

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
   * that haven't been rated, saved to My List, or skipped on Quiz yet.
   */
  getQuizQueue(limit = 3) {
    const myListSet = new Set(this.state.myList.map((e) => e.id));
    const ni = this.state.notInterested || {};
    const unrated = this.items.filter(
      (item) =>
        !this.state.ratings[item.id] &&
        !myListSet.has(item.id) &&
        !ni.me?.[item.id] &&
        !ni.jess?.[item.id] &&
        !ni.parents?.[item.id]
    );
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

    const scored = unrated.map((item) => {
      let s = (item.quizPriority || 5) * 1.4;
      // Alternate movie / TV slightly for lively variety
      if (lastType && item.type !== lastType) s += 1.3;
      if (item.genres?.[0] && recentGenres.has(item.genres[0])) s -= 1.5;
      // Deterministic tiny tie-breaker from id so order feels organic without jittering on reload
      s += hashFrac(item.id) * 0.9;
      return { item, s };
    });

    scored.sort((a, b) => b.s - a.s);
    return scored.slice(0, limit).map((x) => x.item);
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
    this.state = {
      ...defaultState(),
      ...parsed,
      notInterested: {
        me: {},
        jess: {},
        parents: {},
        ...(parsed.deferred || {}),
        ...(parsed.notInterested || {})
      },
      myList: Array.isArray(parsed.myList) ? parsed.myList : []
    };
    this.saveState();
  }

  resetAll() {
    this.state = defaultState();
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
