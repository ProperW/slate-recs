import { PLATFORMS, getPlatformUrl, getEffectiveSubscriptions } from '../platforms.js?v=13';
import { fetchLiveApplePricing } from '../liveLookup.js?v=13';
import { escapeHtml, renderRatingDockHtml, attachImageFallback } from './card.js?v=13';

const RATING_ICONS = {
  imdb: `<svg class="rating-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="#F5C518" d="M12 2.5l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.4l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.5z"/></svg>`,
  rtFresh: `<svg class="rating-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5" fill="#FA320A"/><path fill="#45A83A" d="M12 6.8c-.4-1.8.8-3.4 2.5-3.8-.3 1.4.2 2.5 1.7 3.1-1.6.4-2.8 1-4.2.7zm0 0c-1.4.3-2.6-.3-4.2-.7 1.5-.6 2-1.7 1.7-3.1 1.7.4 2.9 2 2.5 3.8z"/><ellipse cx="9.6" cy="11.2" rx="1.6" ry="1.1" transform="rotate(-28 9.6 11.2)" fill="rgba(255,255,255,0.32)"/></svg>`,
  rtRotten: `<svg class="rating-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="#52B043" d="M12 3l2.2 4.3 4.8-1.4-1.8 4.4 4.3 2.5-4.7 1.6.8 4.8-4.5-2.1L9.5 21l-1-4.7-4.8-.6 3.5-3.5-2.7-4.1 4.8.7L12 3z"/></svg>`,
  popcorn: `<svg class="rating-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8.5" cy="7.5" r="2.6" fill="#FDE68A"/><circle cx="12" cy="6.2" r="2.8" fill="#FEF3C7"/><circle cx="15.5" cy="7.6" r="2.5" fill="#FCD34D"/><path fill="#DC2626" d="M6.2 9.5h11.6l-1.5 11.2a1.3 1.3 0 0 1-1.3 1.1H9a1.3 1.3 0 0 1-1.3-1.1L6.2 9.5z"/><path fill="#FEF3C7" d="M9.6 9.5h1.9l-.6 12.3H9.3l.3-12.3zm4.8 0h-1.9l.6 12.3h1.6l-.3-12.3z"/></svg>`,
  google: `<svg class="google-g-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.8 12.23c0-.72-.06-1.41-.18-2.08H12v3.94h5.5a4.7 4.7 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.51z"/><path fill="#34A853" d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.98-3.46.98-2.66 0-4.92-1.8-5.73-4.22H2.86v2.64A10.2 10.2 0 0 0 12 22z"/><path fill="#FBBC05" d="M6.27 13.73A6.13 6.13 0 0 1 5.95 12c0-.6.11-1.18.32-1.73V7.63H2.86A10.2 10.2 0 0 0 1.8 12c0 1.65.4 3.21 1.06 4.37l3.41-2.64z"/><path fill="#EA4335" d="M12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.06 3 14.76 2 12 2A10.2 10.2 0 0 0 2.86 7.63l3.41 2.64C7.08 7.85 9.34 6.05 12 6.05z"/></svg>`
};

export class DetailSheet {
  constructor(backdropEl, { engine, onRateFromSheet, onToggleMyListFromSheet }) {
    this.backdropEl = backdropEl;
    this.sheetEl = backdropEl.querySelector('.detail-sheet');
    this.engine = engine;
    this.onRateFromSheet = onRateFromSheet;
    this.onToggleMyListFromSheet = onToggleMyListFromSheet;
    this.currentItem = null;
    this.currentContext = 'me';

    this.backdropEl.addEventListener('click', (e) => {
      if (e.target === this.backdropEl) this.close();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen()) this.close();
    });
  }

  isOpen() {
    return this.backdropEl.classList.contains('is-open');
  }

  open(item, { context = 'me' } = {}) {
    this.currentItem = item;
    this.currentContext = context;
    this.renderSheet(item, null);
    this.backdropEl.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    // Silently check live Apple TV US rent/buy prices if not included free on user's active subscriptions
    const disabled = this.engine ? this.engine.getDisabledPlatforms() : [];
    const activeSubs = getEffectiveSubscriptions(item, disabled);
    if (activeSubs.length === 0 && item.ids?.itunes) {
      fetchLiveApplePricing(item).then((live) => {
        if (live && this.isOpen() && this.currentItem?.id === item.id) {
          this.renderWatchSection(item, live);
        }
      });
    }
  }

  close() {
    this.backdropEl.classList.remove('is-open');
    document.body.style.overflow = '';
    this.currentItem = null;
  }

  renderRatingsHtml(item) {
    const r = item.ratings || {};
    const ids = item.ids || {};
    const pills = [];

    if (r.imdb != null) {
      const imdbUrl = ids.imdb
        ? `https://www.imdb.com/title/${encodeURIComponent(ids.imdb)}/`
        : `https://www.imdb.com/find/?q=${encodeURIComponent(item.title)}`;
      pills.push(`
        <a class="rating-pill" href="${escapeHtml(imdbUrl)}" target="_blank" rel="noopener noreferrer" aria-label="IMDb rating ${r.imdb.toFixed(1)} out of 10">
          <div class="rating-pill-top">
            ${RATING_ICONS.imdb}
            <span class="rating-pill-val">${escapeHtml(r.imdb.toFixed(1))}</span><span class="rating-pill-denom">/10</span>
          </div>
          <span class="rating-pill-src">IMDb</span>
        </a>
      `);
    }

    if (r.rtCritics != null) {
      const rtUrl = ids.rt
        ? `https://www.rottentomatoes.com/${ids.rt}`
        : `https://www.rottentomatoes.com/search?search=${encodeURIComponent(item.title)}`;
      const icon = r.rtCritics >= 60 ? RATING_ICONS.rtFresh : RATING_ICONS.rtRotten;
      pills.push(`
        <a class="rating-pill" href="${escapeHtml(rtUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Rotten Tomatoes Critics ${r.rtCritics} percent">
          <div class="rating-pill-top">
            ${icon}
            <span class="rating-pill-val">${escapeHtml(r.rtCritics)}%</span>
          </div>
          <span class="rating-pill-src">RT Critics</span>
        </a>
      `);
    }

    if (r.rtAudience != null) {
      const rtUrl = ids.rt
        ? `https://www.rottentomatoes.com/${ids.rt}`
        : `https://www.rottentomatoes.com/search?search=${encodeURIComponent(item.title)}`;
      pills.push(`
        <a class="rating-pill" href="${escapeHtml(rtUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Rotten Tomatoes Audience ${r.rtAudience} percent">
          <div class="rating-pill-top">
            ${RATING_ICONS.popcorn}
            <span class="rating-pill-val">${escapeHtml(r.rtAudience)}%</span>
          </div>
          <span class="rating-pill-src">Audience</span>
        </a>
      `);
    }

    if (r.metacritic != null) {
      const mcUrl = ids.metacritic
        ? `https://www.metacritic.com/${ids.metacritic}/`
        : `https://www.metacritic.com/search/${encodeURIComponent(item.title)}/`;
      const mcTone = r.metacritic >= 61 ? 'is-high' : r.metacritic >= 40 ? 'is-mid' : 'is-low';
      pills.push(`
        <a class="rating-pill" href="${escapeHtml(mcUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Metacritic score ${r.metacritic} out of 100">
          <div class="rating-pill-top">
            <span class="mc-badge ${mcTone}">${escapeHtml(r.metacritic)}</span>
          </div>
          <span class="rating-pill-src">Metascore</span>
        </a>
      `);
    }

    if (pills.length === 0) return '';

    const mediaWord = item.type === 'tv' ? 'TV show' : 'movie';
    const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(`${item.title} ${item.year} ${mediaWord} ratings`)}`;

    return `
      <section class="ratings-section" aria-label="Ratings">
        <div class="watch-section-head">
          <h3 class="watch-section-label">Ratings</h3>
          <a class="google-rating-link" href="${escapeHtml(googleUrl)}" target="_blank" rel="noopener noreferrer">
            ${RATING_ICONS.google}
            <span>Google</span>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="7" y1="17" x2="17" y2="7"/>
              <polyline points="7 7 17 7 17 17"/>
            </svg>
          </a>
        </div>
        <div class="ratings-strip">${pills.join('')}</div>
      </section>
    `;
  }

  renderSheet(item, liveData) {
    const genresStr = (item.genres || []).join(' · ');
    const actorsStr = (item.actors || []).join(', ');
    const dockMode =
      this.currentContext === 'quiz'
        ? 'quiz'
        : this.currentContext === 'mylist'
          ? 'mylist'
          : 'rec';
    const inMyList = this.engine ? this.engine.isInMyList(item.id) : false;

    this.sheetEl.innerHTML = `
      <div class="sheet-hero">
        <div class="sheet-grabber" aria-hidden="true"></div>
        <button type="button" class="sheet-close-btn" aria-label="Close details">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
        <img class="sheet-hero-bg" src="${escapeHtml(item.backdrop || item.poster)}" alt="" aria-hidden="true" />
        <div class="sheet-hero-scrim"></div>
      </div>

      <div class="sheet-header-content">
        <img class="sheet-poster-thumb" src="${escapeHtml(item.poster)}" alt="${escapeHtml(item.title)} poster" />
        <div class="sheet-title-block">
          <h2 class="sheet-title">${escapeHtml(item.title)}</h2>
          <div class="sheet-submeta">
            <span>${escapeHtml(item.year)}</span>
            <span>·</span>
            <span class="accent-meta">${escapeHtml(genresStr)}</span>
          </div>
          ${item.seasons ? `<div class="sheet-seasons-meta">${escapeHtml(item.seasons)}</div>` : ''}
        </div>
      </div>

      <div class="sheet-body">
        ${this.renderRatingsHtml(item)}

        <section class="watch-section" id="sheet-watch-section"></section>

        <p class="sheet-synopsis">${escapeHtml(item.synopsis)}</p>

        <div class="sheet-cast-row">
          <span class="sheet-cast-label">Starring</span>
          <span class="sheet-cast-names">${escapeHtml(actorsStr)}</span>
        </div>

        <div class="sheet-rating-wrap">
          ${renderRatingDockHtml(item.id, { mode: dockMode, inMyList })}
        </div>
      </div>
    `;

    attachImageFallback(this.sheetEl.querySelector('.sheet-hero-bg'), item.poster);
    attachImageFallback(this.sheetEl.querySelector('.sheet-poster-thumb'), item.backdrop);

    this.sheetEl.querySelector('.sheet-close-btn').addEventListener('click', () => this.close());
    this.renderWatchSection(item, liveData);

    this.sheetEl.querySelectorAll('[data-rate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rating = btn.dataset.rate;
        const target = this.currentItem;
        const ctx = this.currentContext;
        this.close();
        if (this.onRateFromSheet && target) {
          this.onRateFromSheet(target, rating, ctx);
        }
      });
    });

    const myListBtn = this.sheetEl.querySelector('[data-mylist-toggle]');
    if (myListBtn) {
      myListBtn.addEventListener('click', () => {
        const target = this.currentItem;
        const ctx = this.currentContext;
        this.close();
        if (this.onToggleMyListFromSheet && target) {
          this.onToggleMyListFromSheet(target, ctx);
        }
      });
    }

    this.sheetEl.scrollTop = 0;
  }

  renderWatchSection(item, liveData) {
    const container = this.sheetEl.querySelector('#sheet-watch-section');
    if (!container) return;

    const disabled = this.engine ? this.engine.getDisabledPlatforms() : [];
    const subs = getEffectiveSubscriptions(item, disabled);
    const justWatchUrl = `https://www.justwatch.com/us/search?q=${encodeURIComponent(item.title)}`;

    const verifyFooter = `
      <a class="watch-verify-link" href="${escapeHtml(justWatchUrl)}" target="_blank" rel="noopener noreferrer">
        Check live streaming on JustWatch ↗
      </a>
    `;

    if (subs.length > 0) {
      const tilesHtml = subs
        .map((pid) => {
          const p = PLATFORMS[pid];
          const href = getPlatformUrl(pid, item);
          return `
            <a class="platform-tile" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">
              <div class="platform-left">
                <div class="platform-logo-box">${p.logoSvg}</div>
                <div class="platform-info">
                  <span class="platform-name">${escapeHtml(p.name)}</span>
                  <span class="platform-status">${escapeHtml(p.includedLabel)}</span>
                </div>
              </div>
              <span class="platform-cta">
                Watch
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="9 18 15 12 9 6"/>
                </svg>
              </span>
            </a>
          `;
        })
        .join('');

      container.innerHTML = `
        <div class="watch-section-head">
          <h3 class="watch-section-label">Where to Watch</h3>
          <span class="watch-badge-free">Free with Subscriptions</span>
        </div>
        <div class="platform-list">${tilesHtml}</div>
        ${verifyFooter}
      `;
      return;
    }

    const rentPrice = liveData?.rentPrice ?? item.rentPrice;
    const buyPrice = liveData?.buyPrice ?? item.buyPrice;
    const priceParts = [];
    if (rentPrice) priceParts.push(`Rent $${Number(rentPrice).toFixed(2)}`);
    if (buyPrice) priceParts.push(`Buy $${Number(buyPrice).toFixed(2)}`);
    const priceLine = priceParts.length ? priceParts.join(' · ') : 'Rent from $3.99 · Buy from $14.99';

    const appleUrl = liveData?.appleUrl || getPlatformUrl('apple_tv', item);
    const primeUrl = getPlatformUrl('prime', item);
    const ytUrl = getPlatformUrl('youtube', item);

    const storeOptions = [
      { def: PLATFORMS.apple_tv, url: appleUrl, status: priceLine },
      { def: PLATFORMS.prime, url: primeUrl, status: priceLine },
      { def: PLATFORMS.youtube, url: ytUrl, status: priceLine }
    ];

    const tilesHtml = storeOptions
      .map(
        ({ def, url, status }) => `
          <a class="platform-tile" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">
            <div class="platform-left">
              <div class="platform-logo-box">${def.logoSvg}</div>
              <div class="platform-info">
                <span class="platform-name">${escapeHtml(def.name)}</span>
                <span class="platform-status is-price">${escapeHtml(status)}</span>
              </div>
            </div>
            <span class="platform-cta">
              Open
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            </span>
          </a>
        `
      )
      .join('');

    container.innerHTML = `
      <div class="watch-section-head">
        <h3 class="watch-section-label">Rent or Buy</h3>
        <span class="watch-badge-rent">Not on Your Subs</span>
      </div>
      <div class="platform-list">${tilesHtml}</div>
      ${verifyFooter}
    `;
  }
}
