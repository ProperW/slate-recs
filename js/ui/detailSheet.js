import { PLATFORMS, getPlatformUrl } from '../platforms.js';
import { fetchLiveApplePricing } from '../liveLookup.js';
import { escapeHtml, renderRatingDockHtml } from './card.js';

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

    // Silently check live Apple TV US rent/buy prices if not included free on major subscriptions
    const hasFreeSubs = item.subscriptions && item.subscriptions.length > 0;
    if (!hasFreeSubs && item.ids?.itunes) {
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

    const subs = (item.subscriptions || []).filter((pid) => PLATFORMS[pid]);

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
        <span class="watch-badge-rent">Not on Free Subs</span>
      </div>
      <div class="platform-list">${tilesHtml}</div>
    `;
  }
}
