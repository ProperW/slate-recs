import { createMediaCard } from './card.js?v=13';

export class MyListView {
  constructor(container, { engine, onOpenDetail, onShowUndo, onStateChange }) {
    this.container = container;
    this.engine = engine;
    this.onOpenDetail = onOpenDetail;
    this.onShowUndo = onShowUndo;
    this.onStateChange = onStateChange;
    this.filterType = 'all'; // 'all' | 'movie' | 'tv'
  }

  setFilter(filterType) {
    this.filterType = filterType;
    this.render();
  }

  render() {
    this.container.innerHTML = '';
    const items = this.engine.getMyList(this.filterType);

    if (items.length === 0) {
      const hasAny = this.engine.getMyList('all').length > 0;
      const filterNoun = this.filterType === 'movie' ? 'movies' : this.filterType === 'tv' ? 'TV shows' : 'titles';
      this.container.innerHTML = `
        <section class="empty-state">
          <h2>${hasAny ? `No Saved ${this.filterType === 'movie' ? 'Movies' : 'TV Shows'}` : 'Your List Is Empty'}</h2>
          <p>${
            hasAny
              ? `You haven't added any ${filterNoun} to your backlog yet.`
              : 'Tap Add to My List on any card in Quiz, Movies, or TV Shows to build your watchlist backlog.'
          }</p>
          ${
            !hasAny
              ? '<button type="button" class="primary-pill-btn" id="mylist-explore-btn">Explore Movies</button>'
              : ''
          }
        </section>
      `;
      this.container.querySelector('#mylist-explore-btn')?.addEventListener('click', () => {
        if (this.onStateChange) this.onStateChange('switch-movies');
      });
      return;
    }

    const list = document.createElement('div');
    list.className = 'recs-list';

    items.forEach((item) => {
      const slot = document.createElement('div');
      slot.className = 'rec-slot';
      slot.dataset.itemId = item.id;

      const card = createMediaCard(item, {
        mode: 'mylist',
        inMyList: true,
        disabledPlatforms: this.engine.getDisabledPlatforms(),
        onOpenDetail: (it) => this.onOpenDetail(it, { context: 'mylist' }),
        onRate: (it, rating) => this.handleRate(it, rating, slot),
        onToggleMyList: (it) => this.handleRemove(it, slot)
      });

      slot.appendChild(card);
      list.appendChild(slot);
    });

    this.container.appendChild(list);
  }

  cancelPending() {
    if (this._pendingTimer) {
      clearTimeout(this._pendingTimer);
      this._pendingTimer = null;
    }
  }

  handleRate(item, rating, slotEl) {
    this.cancelPending();
    const snapshot = this.engine.rateItem(item.id, rating, 'mylist');
    if (slotEl) slotEl.classList.add('is-removing');

    if (this.onShowUndo && snapshot) {
      this.onShowUndo(item, rating, () => {
        this.cancelPending();
        this.engine.undoLast(snapshot);
        if (this.onStateChange) this.onStateChange('rerender');
      });
    }

    if (this.onStateChange) this.onStateChange('updated');

    this._pendingTimer = setTimeout(() => {
      this._pendingTimer = null;
      if (this.onStateChange) this.onStateChange('rerender');
    }, 240);
  }

  handleRemove(item, slotEl) {
    this.cancelPending();
    const snapshot = this.engine.removeFromMyList(item.id);
    if (slotEl) slotEl.classList.add('is-removing');

    if (this.onShowUndo && snapshot) {
      this.onShowUndo(item, 'Removed from My List', () => {
        this.cancelPending();
        this.engine.undoLast(snapshot);
        if (this.onStateChange) this.onStateChange('rerender');
      });
    }

    if (this.onStateChange) this.onStateChange('updated');

    this._pendingTimer = setTimeout(() => {
      this._pendingTimer = null;
      if (this.onStateChange) this.onStateChange('rerender');
    }, 240);
  }
}
