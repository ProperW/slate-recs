import { createMediaCard } from './card.js?v=13';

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
    this.lastTasteEpoch = -1;
    this.hasInteracted = false;
  }

  setProfile(profileId) {
    if (
      this.profileId !== profileId ||
      this.visibleIds.length === 0 ||
      this.lastTasteEpoch !== this.engine.tasteEpoch
    ) {
      this.profileId = profileId;
      this.resetFeed();
    } else {
      this.render();
    }
  }

  resetFeed() {
    const picks = this.engine.getRecommendations(this.mediaType, this.profileId, this.pageSize);
    this.visibleIds = picks.map((p) => p.id);
    this.lastTasteEpoch = this.engine.tasteEpoch;
    this.hasInteracted = false;
    this.render();
  }

  /**
   * Called when switching back to Movies/TV or after external changes (Quiz, My List, Detail Sheet,
   * or background extended-catalog merge). Re-ranks whenever tasteEpoch changed and defensively
   * strips any visible item that is blocked across all 4 zero-repeat layers.
   */
  syncAfterExternalChange() {
    if (this.lastTasteEpoch !== this.engine.tasteEpoch) {
      this.resetFeed();
      return;
    }

    const stillValid = [];
    for (const id of this.visibleIds) {
      const item = this.engine.byId.get(id);
      if (item && !this.engine.isBlockedForRec(item, this.profileId)) {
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

    // Final defensive filter: never render a card that is already rated, dismissed, saved, or profile-ineligible
    const items = [];
    const keptIds = [];
    for (const id of this.visibleIds) {
      const it = this.engine.byId.get(id);
      if (it && !this.engine.isBlockedForRec(it, this.profileId)) {
        items.push(it);
        keptIds.push(id);
      }
    }
    if (keptIds.length !== this.visibleIds.length) {
      const extras = this.engine.getRecommendations(
        this.mediaType,
        this.profileId,
        Math.max(0, this.pageSize - keptIds.length),
        new Set(keptIds)
      );
      extras.forEach((it) => {
        items.push(it);
        keptIds.push(it.id);
      });
      this.visibleIds = keptIds;
    }

    if (items.length === 0) {
      this.container.innerHTML = `
        <section class="empty-state">
          <h2>All Caught Up</h2>
          <p>You've gone through every ${this.mediaType === 'tv' ? 'TV show' : 'movie'} match for this profile.</p>
          <button type="button" class="primary-pill-btn" id="recs-show-skipped-btn">Reset Not Interested</button>
        </section>
      `;
      this.container.querySelector('#recs-show-skipped-btn')?.addEventListener('click', () => {
        this.engine.state.notInterested = { me: {}, jess: {}, parents: {} };
        this.engine.state.notInterestedMeta = {};
        this.engine.tasteEpoch++;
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
        inMyList: this.engine.isInMyList(item.id),
        disabledPlatforms: this.engine.getDisabledPlatforms(),
        onOpenDetail: (it) => this.onOpenDetail(it, { context: this.profileId }),
        onRate: (it, rating) => this.handleRate(it, rating, slot),
        onToggleMyList: (it) => this.handleToggleMyList(it, slot)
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

  cancelPendingSwap() {
    if (this._pendingTimer) {
      clearTimeout(this._pendingTimer);
      this._pendingTimer = null;
    }
    if (this._pendingCommit) {
      this._pendingCommit();
      this._pendingCommit = null;
    }
  }

  handleRate(item, rating, slotEl) {
    this.cancelPendingSwap();
    this.hasInteracted = true;
    const prevVisible = [...this.visibleIds];
    const slotIdx = this.visibleIds.indexOf(item.id);
    if (slotIdx === -1) return;

    const snapshot = this.engine.rateItem(item.id, rating, this.profileId);

    // Find immediate replacement recommendation not currently visible
    const exclude = new Set(this.visibleIds);
    const replacements = this.engine.getRecommendations(this.mediaType, this.profileId, 1, exclude);
    const replacement = replacements[0] || null;

    if (slotEl) slotEl.classList.add('is-removing');

    const commitSwap = () => {
      if (replacement) {
        this.visibleIds.splice(slotIdx, 1, replacement.id);
      } else {
        this.visibleIds.splice(slotIdx, 1);
      }
      this.lastTasteEpoch = this.engine.tasteEpoch;
    };
    this._pendingCommit = commitSwap;

    if (this.onShowUndo && snapshot) {
      this.onShowUndo(item, rating, () => {
        if (this._pendingTimer) {
          clearTimeout(this._pendingTimer);
          this._pendingTimer = null;
        }
        this._pendingCommit = null;
        this.engine.undoLast(snapshot);
        this.visibleIds = prevVisible;
        this.lastTasteEpoch = this.engine.tasteEpoch;
        if (this.onStateChange) this.onStateChange('rerender');
      });
    }

    if (this.onStateChange) this.onStateChange('updated');

    this._pendingTimer = setTimeout(() => {
      this._pendingTimer = null;
      this._pendingCommit = null;
      commitSwap();
      if (this.onStateChange) this.onStateChange('rerender');
    }, 240);
  }

  handleToggleMyList(item, slotEl) {
    this.cancelPendingSwap();
    this.hasInteracted = true;
    const alreadySaved = this.engine.isInMyList(item.id);

    if (alreadySaved) {
      const snapshot = this.engine.removeFromMyList(item.id);
      this.lastTasteEpoch = this.engine.tasteEpoch;
      if (this.onShowUndo && snapshot) {
        this.onShowUndo(item, 'Removed from My List', () => {
          this.engine.undoLast(snapshot);
          this.lastTasteEpoch = this.engine.tasteEpoch;
          if (this.onStateChange) this.onStateChange('rerender');
        });
      }
      this.render();
      if (this.onStateChange) this.onStateChange('updated');
      return;
    }

    // Adding to My List saves to backlog, boosts positive interest, removes card & slots in a fresh rec!
    const prevVisible = [...this.visibleIds];
    const slotIdx = this.visibleIds.indexOf(item.id);
    const snapshot = this.engine.addToMyList(item.id, this.profileId);

    const exclude = new Set(this.visibleIds);
    const replacements = this.engine.getRecommendations(this.mediaType, this.profileId, 1, exclude);
    const replacement = replacements[0] || null;

    if (slotEl) slotEl.classList.add('is-removing');

    const commitSwap = () => {
      if (slotIdx !== -1) {
        if (replacement) this.visibleIds.splice(slotIdx, 1, replacement.id);
        else this.visibleIds.splice(slotIdx, 1);
      }
      this.lastTasteEpoch = this.engine.tasteEpoch;
    };
    this._pendingCommit = commitSwap;

    if (this.onShowUndo && snapshot) {
      this.onShowUndo(item, 'Added to My List', () => {
        if (this._pendingTimer) {
          clearTimeout(this._pendingTimer);
          this._pendingTimer = null;
        }
        this._pendingCommit = null;
        this.engine.undoLast(snapshot);
        this.visibleIds = prevVisible;
        this.lastTasteEpoch = this.engine.tasteEpoch;
        if (this.onStateChange) this.onStateChange('rerender');
      });
    }

    if (this.onStateChange) this.onStateChange('updated');

    this._pendingTimer = setTimeout(() => {
      this._pendingTimer = null;
      this._pendingCommit = null;
      commitSwap();
      if (this.onStateChange) this.onStateChange('rerender');
    }, 240);
  }

  loadMore() {
    this.cancelPendingSwap();
    this.hasInteracted = true;
    const exclude = new Set(this.visibleIds);
    const nextBatch = this.engine.getRecommendations(this.mediaType, this.profileId, this.pageSize, exclude);
    if (nextBatch.length === 0) return;

    nextBatch.forEach((it) => this.visibleIds.push(it.id));
    this.render();

    const firstNew = this.container.querySelector(`[data-item-id="${nextBatch[0].id}"]`);
    if (firstNew) {
      firstNew.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }
}
