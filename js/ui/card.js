import { formatWatchPill } from '../platforms.js?v=13';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Attaches a multi-stage fallback to poster/backdrop images so an unreachable or retired
 * external CDN URL never renders a broken browser icon.
 */
export function attachImageFallback(imgEl, fallbackUrl, containerEl = null) {
  if (!imgEl) return;
  let triedFallback = false;
  imgEl.addEventListener('error', () => {
    if (!triedFallback && fallbackUrl && imgEl.src !== fallbackUrl) {
      triedFallback = true;
      imgEl.src = fallbackUrl;
      return;
    }
    imgEl.classList.add('is-broken');
    if (containerEl) containerEl.classList.add('is-poster-fallback');
  });
}

const ICONS = {
  love: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`,
  good: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2h0a3.13 3.13 0 0 1 3 3.88Z"/></svg>`,
  meh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="8" y1="15" x2="16" y2="15"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`,
  hate: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22h0a3.13 3.13 0 0 1-3-3.88Z"/></svg>`,
  unseen: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
  notInterested: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><line x1="5.4" y1="5.4" x2="18.6" y2="18.6"/></svg>`,
  bookmarkAdd: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/><line x1="12" y1="7" x2="12" y2="13"/><line x1="9" y1="10" x2="15" y2="10"/></svg>`,
  bookmarkSaved: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17 3H7a2 2 0 0 0-2 2v16l7-4 7 4V5a2 2 0 0 0-2-2zm-2.3 7.7-3.4 3.4a1 1 0 0 1-1.4 0l-1.6-1.6a1 1 0 1 1 1.4-1.4l.9.9 2.7-2.7a1 1 0 1 1 1.4 1.4z"/></svg>`
};

/**
 * Renders the 2-row action dock:
 * - Top row (watched): Love it | Pretty good | Not great | Hate it
 * - Bottom row (unwatched):
 *     - Quiz: Never seen it | Add to My List
 *     - Recommendations: Not interested | Add to My List (or In My List)
 *     - My List: Not interested | Remove
 */
export function renderRatingDockHtml(itemId, { mode = 'rec', inMyList = false } = {}) {
  const isQuiz = mode === 'quiz';
  const isMyListView = mode === 'mylist';

  const leftAction = isQuiz
    ? `
      <button type="button" class="rate-btn rate-btn--secondary" data-rate="unseen" data-id="${escapeHtml(itemId)}" aria-label="Never seen it">
        ${ICONS.unseen}
        <span>Never seen it</span>
      </button>
    `
    : `
      <button type="button" class="rate-btn rate-btn--secondary rate-btn--pass" data-rate="not_interested" data-id="${escapeHtml(itemId)}" aria-label="Not interested">
        ${ICONS.notInterested}
        <span>Not interested</span>
      </button>
    `;

  const myListLabel = isMyListView ? 'Remove' : inMyList ? 'In My List' : 'Add to My List';
  const myListIcon = inMyList || isMyListView ? ICONS.bookmarkSaved : ICONS.bookmarkAdd;
  const myListActiveClass = inMyList && !isMyListView ? 'is-saved' : '';

  return `
    <div class="rating-dock" data-rating-dock="${escapeHtml(itemId)}">
      <div class="rating-primary-row">
        <button type="button" class="rate-btn rate-btn--love" data-rate="love" data-id="${escapeHtml(itemId)}" aria-label="Love it">
          ${ICONS.love}
          <span>Love it</span>
        </button>
        <button type="button" class="rate-btn rate-btn--good" data-rate="good" data-id="${escapeHtml(itemId)}" aria-label="Pretty good">
          ${ICONS.good}
          <span>Pretty good</span>
        </button>
        <button type="button" class="rate-btn rate-btn--meh" data-rate="meh" data-id="${escapeHtml(itemId)}" aria-label="Not great">
          ${ICONS.meh}
          <span>Not great</span>
        </button>
        <button type="button" class="rate-btn rate-btn--hate" data-rate="hate" data-id="${escapeHtml(itemId)}" aria-label="Hate it">
          ${ICONS.hate}
          <span>Hate it</span>
        </button>
      </div>
      <div class="rating-secondary-row">
        ${leftAction}
        <button type="button" class="rate-btn rate-btn--secondary rate-btn--mylist ${myListActiveClass}" data-mylist-toggle="${escapeHtml(itemId)}" aria-pressed="${inMyList ? 'true' : 'false'}" aria-label="${escapeHtml(myListLabel)}">
          ${myListIcon}
          <span>${escapeHtml(myListLabel)}</span>
        </button>
      </div>
    </div>
  `;
}

/**
 * Renders a unified high-visual cinema card shared across Quiz, Movies, TV Shows, and My List.
 */
export function createMediaCard(
  item,
  { mode = 'rec', inMyList = false, disabledPlatforms = [], onRate, onToggleMyList, onOpenDetail } = {}
) {
  const card = document.createElement('article');
  card.className = `media-card ${mode === 'quiz' ? 'media-card--quiz' : 'media-card--rec'}`;
  card.dataset.itemId = item.id;

  const genresStr = (item.genres || []).join(' · ');
  const actorsStr = (item.actors || []).slice(0, 4).join(', ');
  const watchPill = mode !== 'quiz' ? formatWatchPill(item, disabledPlatforms) : null;
  const typeLabel = item.type === 'tv' ? 'TV Show' : 'Movie';
  const showTypePrefix = mode === 'quiz' || mode === 'mylist';

  card.innerHTML = `
    <div class="media-card-visual" role="button" tabindex="0" aria-label="Open watch details for ${escapeHtml(item.title)}">
      <img
        class="media-card-poster"
        src="${escapeHtml(item.poster)}"
        alt="${escapeHtml(item.title)} poster"
        loading="eager"
        decoding="async"
      />
      <div class="media-card-scrim"></div>
      <div class="media-card-overlay">
        <div class="media-card-title-row">
          <h2 class="media-card-title">${escapeHtml(item.title)}</h2>
          <span class="media-card-year">${escapeHtml(item.year)}</span>
        </div>
        <div class="media-card-meta-line">
          <span class="media-card-genres">${showTypePrefix ? `${typeLabel} · ` : ''}${escapeHtml(genresStr)}</span>
          ${watchPill ? `
            <span class="watch-hint-chip ${watchPill.isFree ? '' : 'is-rent'}">
              <span class="watch-hint-dot"></span>
              ${escapeHtml(watchPill.label)}
            </span>
          ` : ''}
        </div>
        <div class="media-card-actors">${escapeHtml(actorsStr)}</div>
        <p class="media-card-synopsis">${escapeHtml(item.synopsis)}</p>
      </div>
    </div>
    ${renderRatingDockHtml(item.id, { mode, inMyList })}
  `;

  const visual = card.querySelector('.media-card-visual');
  const posterImg = card.querySelector('.media-card-poster');
  attachImageFallback(posterImg, item.backdrop, visual);

  const open = () => onOpenDetail && onOpenDetail(item);
  visual.addEventListener('click', open);
  visual.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });

  card.querySelectorAll('[data-rate]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const rating = btn.dataset.rate;
      if (onRate) onRate(item, rating, card);
    });
  });

  const myListBtn = card.querySelector('[data-mylist-toggle]');
  if (myListBtn) {
    myListBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (onToggleMyList) onToggleMyList(item, myListBtn, card);
    });
  }

  return card;
}
