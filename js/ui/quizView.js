import { createMediaCard } from './card.js?v=10';

export class QuizView {
  constructor(container, { engine, onOpenDetail, onShowUndo, onStateChange }) {
    this.container = container;
    this.engine = engine;
    this.onOpenDetail = onOpenDetail;
    this.onShowUndo = onShowUndo;
    this.onStateChange = onStateChange;
    this.isAnimating = false;
    this.currentItemId = null;
  }

  render() {
    this.container.innerHTML = '';
    const queue = this.engine.getQuizQueue(3);

    if (queue.length === 0) {
      this.currentItemId = null;
      this.container.innerHTML = `
        <section class="empty-state">
          <h2>Taste Profile Dialed In</h2>
          <p>You've rated every title in the deck. Jump into Movies or TV Shows to browse your tailored picks.</p>
          <button type="button" class="primary-pill-btn" id="quiz-to-movies-btn">Browse Movies</button>
        </section>
      `;
      this.container.querySelector('#quiz-to-movies-btn')?.addEventListener('click', () => {
        if (this.onStateChange) this.onStateChange('switch-movies');
      });
      return;
    }

    const current = queue[0];
    const next = queue[1] || null;
    this.currentItemId = current.id;

    // Preload next 2 posters so card transitions are instantaneous
    queue.slice(1).forEach((it) => {
      if (it.poster) {
        const img = new Image();
        img.src = it.poster;
      }
    });

    const stage = document.createElement('div');
    stage.className = 'quiz-stage';

    const deck = document.createElement('div');
    deck.className = 'quiz-deck';

    if (next) {
      const underlay = document.createElement('div');
      underlay.className = 'quiz-card-underlay';
      underlay.innerHTML = `<img src="${next.poster}" alt="" aria-hidden="true" />`;
      deck.appendChild(underlay);
    }

    const card = createMediaCard(current, {
      mode: 'quiz',
      inMyList: this.engine.isInMyList(current.id),
      onOpenDetail: (item) => this.onOpenDetail(item, { context: 'quiz' }),
      onRate: (item, rating, cardEl) => this.handleRate(item, rating, cardEl),
      onToggleMyList: (item, _btn, cardEl) => this.handleAddToMyList(item, cardEl)
    });
    card.classList.add('quiz-card-active');
    deck.appendChild(card);

    stage.appendChild(deck);
    this.container.appendChild(stage);
  }

  cancelPending() {
    if (this._pendingTimer) {
      clearTimeout(this._pendingTimer);
      this._pendingTimer = null;
    }
    this.isAnimating = false;
  }

  handleRate(item, rating, cardEl) {
    if (this.isAnimating) return;
    this.isAnimating = true;

    const snapshot = this.engine.rateItem(item.id, rating, 'quiz');

    if (cardEl) {
      if (rating === 'love' || rating === 'good') {
        cardEl.classList.add('exit-right');
      } else if (rating === 'meh' || rating === 'hate') {
        cardEl.classList.add('exit-left');
      } else {
        cardEl.classList.add('exit-up');
      }
    }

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
      this.isAnimating = false;
      if (this.onStateChange) this.onStateChange('rerender');
    }, 240);
  }

  handleAddToMyList(item, cardEl) {
    if (this.isAnimating) return;
    this.isAnimating = true;

    const snapshot = this.engine.addToMyList(item.id, 'quiz');
    if (cardEl) cardEl.classList.add('exit-up');

    if (this.onShowUndo && snapshot) {
      this.onShowUndo(item, 'Added to My List', () => {
        this.cancelPending();
        this.engine.undoLast(snapshot);
        if (this.onStateChange) this.onStateChange('rerender');
      });
    }

    if (this.onStateChange) this.onStateChange('updated');

    this._pendingTimer = setTimeout(() => {
      this._pendingTimer = null;
      this.isAnimating = false;
      if (this.onStateChange) this.onStateChange('rerender');
    }, 240);
  }
}
