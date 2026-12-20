#!/usr/bin/env node
/**
 * Automated end-to-end invariant verification for Slate's recommendation engine,
 * profile isolation, zero-repeat blocking, custom blocklist, subscription toggles,
 * and backup/sync round-trips against the real 3,400+ title catalog.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RecommendationEngine } from '../js/engine.js';
import { expandCompactItem } from '../js/catalogLoader.js';
import { formatWatchPill, getEffectiveSubscriptions } from '../js/platforms.js';

// Minimal in-memory browser storage shim for Node test execution
function createMockStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  };
}
globalThis.localStorage = createMockStorage();

const baseData = JSON.parse(fs.readFileSync('data/catalog.json', 'utf8'));
const extData = JSON.parse(fs.readFileSync('data/catalog-extended.json', 'utf8'));
const extExpanded = extData.items.map(expandCompactItem).filter(Boolean);

function makeEngine() {
  globalThis.localStorage.clear();
  const eng = new RecommendationEngine(baseData.items);
  eng.mergeExtendedItems(extExpanded);
  return eng;
}

// 1. Catalog load sanity
const eng = makeEngine();
assert.ok(eng.items.length >= 3000, `Expected >= 3000 items, got ${eng.items.length}`);

// 2. With Parents hard guardrails across full recommendations
const parMovies = eng.getRecommendations('movie', 'parents', 100);
const parTv = eng.getRecommendations('tv', 'parents', 50);
assert.ok(parMovies.length >= 50, `Expected >= 50 Parents movies, got ${parMovies.length}`);
assert.ok(parTv.length >= 25, `Expected >= 25 Parents TV, got ${parTv.length}`);
for (const item of [...parMovies, ...parTv]) {
  assert.ok(!item.nonEnglish, `Non-English item leaked into With Parents: ${item.title}`);
  const genres = (item.genres || []).map((g) => g.toLowerCase());
  assert.ok(!genres.includes('romance'), `Romance leaked into With Parents: ${item.title}`);
  assert.ok(!genres.includes('horror'), `Horror leaked into With Parents: ${item.title}`);
  assert.ok(!genres.includes('war'), `War leaked into With Parents: ${item.title}`);
  assert.ok(!genres.includes('crime'), `Crime leaked into With Parents: ${item.title}`);
}

// 3. Profile taste isolation: Parents = 0% bleed; Just Me <-> Me & Jess = 30% bleed
{
  const e1 = makeEngine();
  const pick = e1.getRecommendations('movie', 'parents', 1)[0];
  e1.rateItem(pick.id, 'hate', 'parents');
  assert.deepEqual(e1.state.learned.me.genres, {}, 'Parents rating must not bleed into Just Me');
  assert.deepEqual(e1.state.learned.jess.genres, {}, 'Parents rating must not bleed into Me & Jess');
  assert.ok(Object.keys(e1.state.learned.parents.genres).length > 0, 'Parents rating must update Parents weights');

  const e2 = makeEngine();
  const mePick = e2.getRecommendations('movie', 'me', 1)[0];
  e2.rateItem(mePick.id, 'love', 'me');
  assert.deepEqual(e2.state.learned.parents.genres, {}, 'Just Me rating must not bleed into With Parents');
  const g0 = mePick.genres[0];
  assert.ok(e2.state.learned.me.genres[g0] > 0, 'Just Me rating must update Just Me');
  const ratio = e2.state.learned.jess.genres[g0] / e2.state.learned.me.genres[g0];
  assert.ok(Math.abs(ratio - 0.3) < 0.01, `Expected 30% bleed from Just Me -> Me & Jess, got ${ratio}`);
}

// 4. Zero-repeat guarantee across rated, Not Interested, and My List
{
  const e = makeEngine();
  const [m1, m2, m3] = e.getRecommendations('movie', 'me', 3);
  e.rateItem(m1.id, 'love', 'me');
  e.rateItem(m2.id, 'not_interested', 'me');
  e.addToMyList(m3.id, 'me');
  const afterMe = e.getRecommendations('movie', 'me', 200).map((x) => x.id);
  const afterJess = e.getRecommendations('movie', 'jess', 200).map((x) => x.id);
  const afterQuiz = e.getQuizQueue(50).map((x) => x.id);
  for (const id of [m1.id, m2.id, m3.id]) {
    assert.ok(!afterMe.includes(id), `Item ${id} reappeared in Just Me recs`);
    assert.ok(!afterJess.includes(id), `Item ${id} reappeared in Me & Jess recs`);
    assert.ok(!afterQuiz.includes(id), `Item ${id} reappeared in Quiz`);
  }
}

// 5. Custom Blocklist control (actor/director + short-word boundary safety)
{
  const e = makeEngine();
  const res = e.addCustomBlockTerm('christopher nolan');
  assert.ok(res.added && res.matches > 0, 'Expected Christopher Nolan to match catalog titles');
  const movies = e.getRecommendations('movie', 'me', 250);
  const leaked = movies.find((m) => (m.director || '').toLowerCase().includes('christopher nolan'));
  assert.equal(leaked, undefined, 'Custom-blocked director leaked into recommendations');
  assert.ok(e.removeCustomBlockTerm('christopher nolan'), 'Should remove custom blocklist term');

  // Word-boundary check for short terms (<= 4 chars): "war" must not match "Award" or "Howard"
  const fakeItem = { title: 'Howard the Explorer', director: 'Jane Doe', actors: [], genres: ['Drama'], synopsis: 'An award winning journey forward.' };
  assert.equal(e._itemMatchesTerm(fakeItem, 'war'), false, 'Short term "war" should use word boundaries');
  const warItem = { title: 'The Great War', director: 'Jane Doe', actors: [], genres: ['History'], synopsis: 'A war story.' };
  assert.equal(e._itemMatchesTerm(warItem, 'war'), true, 'Short term "war" should match whole word "war"');
}

// 6. My Subscriptions toggles update watch pills & active platform lists
{
  const netflixItem = eng.items.find((it) => (it.subscriptions || []).includes('netflix'));
  assert.ok(netflixItem, 'Expected at least one Netflix title in catalog');
  assert.ok(getEffectiveSubscriptions(netflixItem, []).includes('netflix'));
  assert.ok(!getEffectiveSubscriptions(netflixItem, ['netflix']).includes('netflix'));
  const onlyNetflix = { title: 'Test', subscriptions: ['netflix'], rentPrice: 3.99, buyPrice: 14.99 };
  assert.equal(formatWatchPill(onlyNetflix, []).isFree, true);
  assert.equal(formatWatchPill(onlyNetflix, ['netflix']).isFree, false);
  assert.equal(formatWatchPill(onlyNetflix, ['netflix']).label, 'Rent $3.99');
}

// 7. Backup & Sync safe-merge round-trip (preserving ratings, My List, subscriptions & custom blocklist)
{
  const src = makeEngine();
  const [a, b, c] = src.getRecommendations('movie', 'me', 3);
  src.rateItem(a.id, 'love', 'me');
  src.rateItem(b.id, 'not_interested', 'me');
  src.addToMyList(c.id, 'me');
  src.setPlatformEnabled('peacock', false);
  src.addCustomBlockTerm('adam sandler');

  const jsonBackup = src.exportBackup();
  const syncHash = src.exportSyncHash();

  // Merge JSON backup into a device that already has a DIFFERENT rating (d)
  const dst1 = makeEngine();
  const d = dst1.getRecommendations('movie', 'me', 10)[6];
  dst1.rateItem(d.id, 'good', 'me');
  const m1 = dst1.importBackup(jsonBackup, { mode: 'merge' });
  assert.ok(m1.merged >= 3, 'Expected merge import to bring in saved items');
  assert.equal(dst1.state.ratings[d.id]?.rating, 'good', 'Safe merge must NOT wipe existing local ratings');
  assert.equal(dst1.state.ratings[a.id]?.rating, 'love', 'Safe merge must import backed-up ratings');
  assert.ok(dst1.isInMyList(c.id), 'Safe merge must import My List');
  assert.ok(dst1.getDisabledPlatforms().includes('peacock'), 'Safe merge must import disabledPlatforms');
  assert.ok(dst1.getCustomBlocklist().includes('adam sandler'), 'Safe merge must import customBlocklist');

  // Merge #sync= link via importBackup()
  const dst2 = makeEngine();
  const m2 = dst2.importBackup(`https://properw.github.io/slate-recs/${syncHash}`);
  assert.ok(m2.merged >= 3, 'Expected sync link import to merge signals');
  assert.equal(dst2.state.ratings[a.id]?.rating, 'love');
  assert.ok(dst2.getDisabledPlatforms().includes('peacock'));
  assert.ok(dst2.getCustomBlocklist().includes('adam sandler'));

  // Rebuild taste model cleanly
  dst1.rebuildTasteModelNow();
  assert.ok(Object.keys(dst1.state.learned.me.genres).length > 0, 'Rebuild taste model should populate weights');
}

console.log('ALL_ENGINE_TESTS_PASSED');
