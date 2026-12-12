import { createMediaCard } from './card.js';

export class RecsView {
  constructor(container, { engine, mediaType, onOpenDetail, onShowUndo, onStateChange }) {
    this.container = container;
    this.engine = engine;
    this.mediaType = mediaType; // 'movie' | 'tv'
    this.onOpenDetail = onOpenDetail;
    this.onShowUndo = onShowUndo;
    this.onStateChange = onStateChange;

    this.profileId = 'me';
    this.visibleIds = []; // Ordered ids currently shown on screen (starts at 5)
    this.pageSize = 5;
  }

  setProfile(profileId) {
    if (this.profileId !== profileId) {
      this.profileId = profileId;
      this.resetFeed();
    } else if (this.visibleIds.length === 0) {
      this.resetFeed();
    } else {
      this.render();
    }
  }

  resetFeed() {
    const picks = this.engine.getRecommendations(this.mediaType, this.profileId, this.pageSize);
    this.visibleIds = picks.map((p) => p.id);
    this.render();
  }

  /**
   * Called if user rated an item from the Detail Sheet or Quiz so visible feed stays synced.
   */
  syncAfterExternalChange() {
    // Drop any visible id that is no longer unrated
    const stillValid = [];
    for (const id of this.visibleIds) {
      const r = this.engine.state.ratings[id];
      const def = this.engine.state.deferred[this.profileId]?.[id];
      if ((!r || r.rating === 'unseen') && !def) {
        stillValid.push(id);
      }
    }
    const targetCount = Math.max(this.pageSize, stillValid.length);
    const exclude = new Set(stillValid);
    if (stillValid.length < targetCount) {
      const extras = this.engine.getRecommendations(
        this.mediaType,
        this.profileId,
        targetCount - stillValid.length,
        exclude
      );
      extras.forEach((it) => stillValid.push(it.id));
    }
    this.visibleIds = stillValid;
    this.render();
  }

  render() {
    this.container.innerHTML = '';

    const items = this.visibleIds
      .map((id) => this.engine.byId.get(id))
      .filter(Boolean);

    if (items.length === 0) {
      this.container.innerHTML = `
        <section class="empty-state">
          <h2>All Caught Up</h2>
          <p>You've gone through every ${this.mediaType === 'tv' ? 'TV show' : 'movie'} match for this profile.</p>
          <button type="button" class="primary-pill-btn" id="recs-show-skipped-btn">Show Unseen Picks Again</button>
        </section>
      `;
      this.container.querySelector('#recs-show-skipped-btn')?.addEventListener('click', () => {
        this.engine.state.deferred[this.profileId] = {};
        this.engine.saveState();
        this.resetFeed();
      });
      return;
    }

    const list = document.createElement('div');
    list.className = 'recs-list';

    items.forEach((item, index) => {
      const slot = document.createElement('div');
      slot.className = 'rec-slot';
      slot.dataset.slotIndex = String(index);
      slot.dataset.itemId = item.id;

      const card = createMediaCard(item, {
        mode: 'rec',
        onOpenDetail: (it) => this.onOpenDetail(it, { context: this.profileId }),
        onRate: (it, rating) => this.handleRate(it, rating, slot)
      });

      slot.appendChild(card);
      list.appendChild(slot);
    });

    this.container.appendChild(list);

    // Preload next 5 replacement/more-picks posters silently for zero-flash transitions
    const upcoming = this.engine.getRecommendations(
      this.mediaType,
      this.profileId,
      5,
      new Set(this.visibleIds)
    );
    upcoming.forEach((it) => {
      if (it.poster) {
        const img = new Image();
        img.src = it.poster;
      }
    });

    if (upcoming.length > 0) {
      const footer = document.createElement('div');
      footer.className = 'recs-footer';
      footer.innerHTML = `
        <button type="button" class="more-recs-btn" id="more-recs-btn-${this.mediaType}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="12" y1="5" x2="12" y2="19"/>
            <line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
          <span>Show 5 More</span>
        </button>
      `;
      footer.querySelector('.more-recs-btn').addEventListener('click', () => this.loadMore());
      this.container.appendChild(footer);
    }
  }

  handleRate(item, rating, slotEl) {
    const prevVisible = [...this.visibleIds];
    const slotIdx = this.visibleIds.indexOf(item.id);
    if (slotIdx === -1) return;

    const snapshot = this.engine.rateItem(item.id, rating, this.profileId);

    // Find immediate replacement recommendation not currently visible
    const exclude = new Set(this.visibleIds);
    const replacements = this.engine.getRecommendations(this.mediaType, this.profileId, 1, exclude);
    const replacement = replacements[0] || null;

    if (slotEl) slotEl.classList.add('is-removing');

    if (this.onShowUndo && snapshot) {
      this.onShowUndo(item, rating, () => {
        this.engine.undoLast(snapshot);
        this.visibleIds = prevVisible;
        this.render();
        if (this.onStateChange) this.onStateChange('rated');
      });
    }

    if (this.onStateChange) this.onStateChange('rated');

    setTimeout(() => {
      if (replacement) {
        this.visibleIds.splice(slotIdx, 1, replacement.id);
      } else {
        this.visibleIds.splice(slotIdx, 1);
      }
      this.render();
    }, 240);
  }

  loadMore() {
    const exclude = new Set(this.visibleIds);
    const nextBatch = this.engine.getRecommendations(this.mediaType, this.profileId, this.pageSize, exclude);
    if (nextBatch.length === 0) return;

    nextBatch.forEach((it) => this.visibleIds.push(it.id));
    this.render();

    // Smoothly scroll slightly toward the first newly added card
    const firstNew = this.container.querySelector(`[data-item-id="${nextBatch[0].id}"]`);
    if (firstNew) {
      firstNew.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }
}
