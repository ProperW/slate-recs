import { RecommendationEngine, PROFILES, RATING_META } from './engine.js';
import { QuizView } from './ui/quizView.js';
import { RecsView } from './ui/recsView.js';
import { DetailSheet } from './ui/detailSheet.js';
import { escapeHtml } from './ui/card.js';

class SlateApp {
  constructor() {
    this.activeTab = 'quiz'; // 'quiz' | 'movies' | 'tv'
    this.activeProfile = 'me'; // 'me' | 'jess' | 'parents'
    this.engine = null;
    this.quizView = null;
    this.moviesView = null;
    this.tvView = null;
    this.detailSheet = null;
    this.undoTimer = null;
    this.currentUndoFn = null;

    this.els = {
      title: document.getElementById('header-page-title'),
      profileWrap: document.getElementById('profile-segment-wrap'),
      profileSegment: document.getElementById('profile-segment'),
      main: document.getElementById('app-main'),
      undoBtnHeader: document.getElementById('header-undo-btn'),
      settingsBtn: document.getElementById('header-settings-btn'),
      tabButtons: document.querySelectorAll('[data-tab]'),
      toast: document.getElementById('undo-toast'),
      toastText: document.getElementById('undo-toast-text'),
      toastUndoBtn: document.getElementById('undo-toast-btn'),
      detailBackdrop: document.getElementById('detail-sheet-backdrop'),
      settingsBackdrop: document.getElementById('settings-sheet-backdrop')
    };
  }

  async init() {
    this.bindNavigation();
    this.bindSettings();

    try {
      const res = await fetch('./data/catalog.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('Failed to load catalog');
      const data = await res.json();
      const validItems = (data.items || []).filter((it) => it && it.poster);
      this.engine = new RecommendationEngine(validItems);
    } catch (err) {
      this.els.main.innerHTML = `
        <section class="empty-state">
          <h2>Couldn't Load Catalog</h2>
          <p>Check your connection and reload Slate.</p>
          <button type="button" class="primary-pill-btn" onclick="location.reload()">Retry</button>
        </section>
      `;
      return;
    }

    this.detailSheet = new DetailSheet(this.els.detailBackdrop, {
      onRateFromSheet: (item, rating, ctx) => {
        if (this.activeTab === 'quiz') {
          const snap = this.engine.rateItem(item.id, rating, 'quiz');
          this.showUndoToast(item, rating, () => {
            this.engine.undoLast(snap);
            this.quizView.render();
          });
          this.quizView.render();
        } else if (this.activeTab === 'movies') {
          const slot = this.els.main.querySelector(`[data-item-id="${item.id}"]`);
          this.moviesView.handleRate(item, rating, slot);
        } else if (this.activeTab === 'tv') {
          const slot = this.els.main.querySelector(`[data-item-id="${item.id}"]`);
          this.tvView.handleRate(item, rating, slot);
        }
      }
    });

    this.quizView = new QuizView(this.els.main, {
      engine: this.engine,
      onOpenDetail: (item, opts) => this.detailSheet.open(item, opts),
      onShowUndo: (item, rating, fn) => this.showUndoToast(item, rating, fn),
      onStateChange: (ev) => {
        if (ev === 'switch-movies') this.switchTab('movies');
        this.updateHeaderUndoVisibility();
      }
    });

    this.moviesView = new RecsView(this.els.main, {
      engine: this.engine,
      mediaType: 'movie',
      onOpenDetail: (item, opts) => this.detailSheet.open(item, opts),
      onShowUndo: (item, rating, fn) => this.showUndoToast(item, rating, fn),
      onStateChange: () => this.updateHeaderUndoVisibility()
    });

    this.tvView = new RecsView(this.els.main, {
      engine: this.engine,
      mediaType: 'tv',
      onOpenDetail: (item, opts) => this.detailSheet.open(item, opts),
      onShowUndo: (item, rating, fn) => this.showUndoToast(item, rating, fn),
      onStateChange: () => this.updateHeaderUndoVisibility()
    });

    this.switchTab('quiz');
    this.registerServiceWorker();
  }

  bindNavigation() {
    this.els.tabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        if (tab) this.switchTab(tab);
      });
    });

    this.els.profileSegment.querySelectorAll('.profile-seg-btn').forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.profile;
        if (!pid) return;
        this.activeProfile = pid;
        this.els.profileSegment.dataset.active = String(idx);
        this.els.profileSegment.querySelectorAll('.profile-seg-btn').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.profile === pid);
          b.setAttribute('aria-pressed', String(b.dataset.profile === pid));
        });

        if (this.activeTab === 'movies') {
          this.moviesView.setProfile(pid);
        } else if (this.activeTab === 'tv') {
          this.tvView.setProfile(pid);
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    this.els.toastUndoBtn.addEventListener('click', () => {
      if (this.currentUndoFn) {
        const fn = this.currentUndoFn;
        this.hideUndoToast();
        fn();
      }
    });

    this.els.undoBtnHeader.addEventListener('click', () => {
      if (this.currentUndoFn) {
        const fn = this.currentUndoFn;
        this.hideUndoToast();
        fn();
      } else if (this.engine) {
        const undone = this.engine.undoLast();
        if (undone) {
          this.renderActiveTab(true);
          this.updateHeaderUndoVisibility();
        }
      }
    });
  }

  bindSettings() {
    const backdrop = this.els.settingsBackdrop;
    const sheet = backdrop.querySelector('.settings-sheet');

    this.els.settingsBtn.addEventListener('click', () => {
      if (!this.engine) return;
      const stats = this.engine.getStats();
      sheet.innerHTML = `
        <div class="settings-head">
          <h2>Taste Profile</h2>
          <button type="button" class="icon-btn" id="close-settings-btn" aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        <div class="settings-stats">
          <div class="stat-box">
            <div class="stat-val">${stats.ratedCount}</div>
            <div class="stat-lbl">Rated</div>
          </div>
          <div class="stat-box">
            <div class="stat-val">${stats.lovedCount}</div>
            <div class="stat-lbl">Loved</div>
          </div>
          <div class="stat-box">
            <div class="stat-val">${stats.totalCatalog}</div>
            <div class="stat-lbl">Vetted Titles</div>
          </div>
        </div>
        <div class="settings-actions">
          <button type="button" class="settings-row-btn" id="export-backup-btn">
            <span>Export Taste Backup</span>
            <span>↓</span>
          </button>
          <button type="button" class="settings-row-btn" id="import-backup-btn">
            <span>Restore Taste Backup</span>
            <span>↑</span>
          </button>
          <button type="button" class="settings-row-btn is-danger" id="reset-taste-btn">
            <span>Reset All Ratings</span>
            <span>↺</span>
          </button>
        </div>
        <input type="file" id="import-file-input" accept="application/json" hidden />
      `;

      sheet.querySelector('#close-settings-btn').addEventListener('click', () => {
        backdrop.classList.remove('is-open');
      });

      sheet.querySelector('#export-backup-btn').addEventListener('click', () => {
        const blob = new Blob([this.engine.exportBackup()], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `slate-taste-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      });

      const fileInput = sheet.querySelector('#import-file-input');
      sheet.querySelector('#import-backup-btn').addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          this.engine.importBackup(text);
          backdrop.classList.remove('is-open');
          this.moviesView.resetFeed();
          this.tvView.resetFeed();
          this.renderActiveTab(true);
        } catch {
          alert('Could not read that backup file.');
        }
      });

      sheet.querySelector('#reset-taste-btn').addEventListener('click', () => {
        if (confirm('Reset all your ratings and restart your taste quiz?')) {
          this.engine.resetAll();
          backdrop.classList.remove('is-open');
          this.moviesView.resetFeed();
          this.tvView.resetFeed();
          this.renderActiveTab(true);
          this.updateHeaderUndoVisibility();
        }
      });

      backdrop.classList.add('is-open');
    });

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.remove('is-open');
    });
  }

  switchTab(tab) {
    this.activeTab = tab;

    this.els.tabButtons.forEach((btn) => {
      const isAct = btn.dataset.tab === tab;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });

    const isQuiz = tab === 'quiz';
    this.els.main.classList.toggle('is-quiz', isQuiz);
    this.els.profileWrap.hidden = isQuiz;

    const titles = { quiz: 'Slate', movies: 'Movies', tv: 'TV Shows' };
    this.els.title.textContent = titles[tab] || 'Slate';

    this.renderActiveTab(false);
    this.updateHeaderUndoVisibility();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  renderActiveTab(forceReset) {
    if (this.activeTab === 'quiz') {
      this.quizView.render();
    } else if (this.activeTab === 'movies') {
      if (forceReset) {
        this.moviesView.profileId = this.activeProfile;
        this.moviesView.resetFeed();
      } else if (this.moviesView.profileId !== this.activeProfile || this.moviesView.visibleIds.length === 0) {
        this.moviesView.setProfile(this.activeProfile);
      } else {
        this.moviesView.syncAfterExternalChange();
      }
    } else if (this.activeTab === 'tv') {
      if (forceReset) {
        this.tvView.profileId = this.activeProfile;
        this.tvView.resetFeed();
      } else if (this.tvView.profileId !== this.activeProfile || this.tvView.visibleIds.length === 0) {
        this.tvView.setProfile(this.activeProfile);
      } else {
        this.tvView.syncAfterExternalChange();
      }
    }
  }

  showUndoToast(item, rating, onUndo) {
    clearTimeout(this.undoTimer);
    this.currentUndoFn = onUndo;
    const label = RATING_META[rating]?.label || rating;
    this.els.toastText.innerHTML = `${escapeHtml(item.title)} · <strong>${escapeHtml(label)}</strong>`;
    this.els.toast.classList.add('is-visible');

    this.undoTimer = setTimeout(() => {
      this.hideUndoToast();
    }, 6000);
  }

  hideUndoToast() {
    clearTimeout(this.undoTimer);
    this.els.toast.classList.remove('is-visible');
    this.currentUndoFn = null;
  }

  updateHeaderUndoVisibility() {
    if (!this.engine) return;
    const hasHist = this.engine.state.history.length > 0;
    this.els.undoBtnHeader.hidden = !(this.activeTab === 'quiz' && hasHist);
  }

  registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new SlateApp();
  app.init();
});
