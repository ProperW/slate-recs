import { RecommendationEngine, RATING_META } from './engine.js?v=12';
import { loadExtendedCatalog } from './catalogLoader.js?v=12';
import { QuizView } from './ui/quizView.js?v=12';
import { RecsView } from './ui/recsView.js?v=12';
import { MyListView } from './ui/myListView.js?v=12';
import { DetailSheet } from './ui/detailSheet.js?v=12';
import { escapeHtml } from './ui/card.js?v=12';

const APP_VERSION = 'v12';

class SlateApp {
  constructor() {
    this.activeTab = 'quiz'; // 'quiz' | 'movies' | 'tv' | 'mylist'
    this.activeProfile = 'me'; // 'me' | 'jess' | 'parents'
    this.activeListFilter = 'all'; // 'all' | 'movie' | 'tv'
    this.engine = null;
    this.quizView = null;
    this.moviesView = null;
    this.tvView = null;
    this.myListView = null;
    this.detailSheet = null;
    this.undoTimer = null;
    this._undoPulseTimer = null;
    this.currentUndoFn = null;

    this.els = {
      title: document.getElementById('header-page-title'),
      profileWrap: document.getElementById('profile-segment-wrap'),
      profileSegment: document.getElementById('profile-segment'),
      myListFilterWrap: document.getElementById('mylist-segment-wrap'),
      myListFilterSegment: document.getElementById('mylist-segment'),
      myListBadge: document.getElementById('mylist-tab-badge'),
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

    // Kick off extended catalog download in parallel with base catalog so full 3,400+ library arrives ASAP
    const extendedPromise = loadExtendedCatalog();

    try {
      const res = await fetch('./data/catalog.json?v=12', { cache: 'no-cache' });
      if (!res.ok) throw new Error('Failed to load catalog');
      const data = await res.json();
      const validItems = (data.items || []).filter((it) => it && it.poster);
      this.engine = new RecommendationEngine(validItems);
      await this.engine.hydrateDurableState();

      // Auto-merge if user opened a #sync=... link from Safari or another device
      if (window.location.hash && window.location.hash.startsWith('#sync=')) {
        const merged = this.engine.importSyncHash(window.location.hash);
        try {
          history.replaceState(null, '', window.location.pathname + window.location.search);
        } catch {
          // ignore
        }
        if (merged > 0) {
          this._pendingSyncBanner = merged;
        }
      }
    } catch {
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
      engine: this.engine,
      onRateFromSheet: (item, rating) => {
        if (this.activeTab === 'quiz') {
          this.quizView.cancelPending();
          this.engine.rateItem(item.id, rating, 'quiz');
          this.quizView.render();
          this.updateChrome();
          this.pulseHeaderUndo();
        } else if (this.activeTab === 'movies') {
          const slot = this.els.main.querySelector(`[data-item-id="${item.id}"]`);
          this.moviesView.handleRate(item, rating, slot);
        } else if (this.activeTab === 'tv') {
          const slot = this.els.main.querySelector(`[data-item-id="${item.id}"]`);
          this.tvView.handleRate(item, rating, slot);
        } else if (this.activeTab === 'mylist') {
          const slot = this.els.main.querySelector(`[data-item-id="${item.id}"]`);
          this.myListView.handleRate(item, rating, slot);
        }
      },
      onToggleMyListFromSheet: (item) => {
        if (this.activeTab === 'quiz') {
          const cardEl = this.els.main.querySelector(`[data-item-id="${item.id}"]`);
          this.quizView.handleAddToMyList(item, cardEl);
        } else if (this.activeTab === 'movies') {
          const slot = this.els.main.querySelector(`[data-item-id="${item.id}"]`);
          this.moviesView.handleToggleMyList(item, slot);
        } else if (this.activeTab === 'tv') {
          const slot = this.els.main.querySelector(`[data-item-id="${item.id}"]`);
          this.tvView.handleToggleMyList(item, slot);
        } else if (this.activeTab === 'mylist') {
          const slot = this.els.main.querySelector(`[data-item-id="${item.id}"]`);
          this.myListView.handleRemove(item, slot);
        }
      }
    });

    const handleViewChange = (ev) => {
      if (ev === 'switch-movies') {
        this.switchTab('movies');
        return;
      }
      if (ev === 'rerender') {
        this.renderActiveTab(false);
      }
      this.updateChrome();
      if (ev === 'quiz-acted') {
        this.pulseHeaderUndo();
      }
    };

    this.quizView = new QuizView(this.els.main, {
      engine: this.engine,
      onOpenDetail: (item, opts) => this.detailSheet.open(item, opts),
      onStateChange: handleViewChange
    });

    this.moviesView = new RecsView(this.els.main, {
      engine: this.engine,
      mediaType: 'movie',
      onOpenDetail: (item, opts) => this.detailSheet.open(item, opts),
      onShowUndo: (item, action, fn) => this.showUndoToast(item, action, fn),
      onStateChange: handleViewChange
    });

    this.tvView = new RecsView(this.els.main, {
      engine: this.engine,
      mediaType: 'tv',
      onOpenDetail: (item, opts) => this.detailSheet.open(item, opts),
      onShowUndo: (item, action, fn) => this.showUndoToast(item, action, fn),
      onStateChange: handleViewChange
    });

    this.myListView = new MyListView(this.els.main, {
      engine: this.engine,
      onOpenDetail: (item, opts) => this.detailSheet.open(item, opts),
      onShowUndo: (item, action, fn) => this.showUndoToast(item, action, fn),
      onStateChange: handleViewChange
    });

    this.switchTab('quiz');
    this.updateChrome();
    this.registerServiceWorker();

    if (this._pendingSyncBanner) {
      this.showInfoToast(`Synced ${this._pendingSyncBanner} saved selection${this._pendingSyncBanner === 1 ? '' : 's'}`);
      this._pendingSyncBanner = 0;
    }

    // Merge the extended vetted catalog as soon as it arrives & refresh cleanly
    extendedPromise.then((extraItems) => {
      if (!this.engine) return;
      if (!extraItems.length) {
        this.engine.markExtendedLoadFinished();
        return;
      }
      const added = this.engine.mergeExtendedItems(extraItems);
      if (added > 0) {
        if (this.activeTab === 'mylist') {
          this.myListView.render();
        } else if (this.activeTab === 'quiz') {
          const curItem = this.quizView.currentItemId ? this.engine.byId.get(this.quizView.currentItemId) : null;
          if (!curItem || this.engine.isBlockedForQuiz(curItem)) {
            this.quizView.render();
          }
        } else if (this.activeTab === 'movies') {
          if (!this.moviesView.hasInteracted) this.moviesView.resetFeed();
          else this.moviesView.syncAfterExternalChange();
        } else if (this.activeTab === 'tv') {
          if (!this.tvView.hasInteracted) this.tvView.resetFeed();
          else this.tvView.syncAfterExternalChange();
        }
        this.updateChrome();
      }
    });
  }

  bindNavigation() {
    this.els.tabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        if (tab) this.switchTab(tab);
      });
    });

    // Movies & TV audience profile filter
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

    // My List type filter (All | Movies | TV Shows)
    this.els.myListFilterSegment.querySelectorAll('.profile-seg-btn').forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        const f = btn.dataset.listFilter;
        if (!f) return;
        this.activeListFilter = f;
        this.els.myListFilterSegment.dataset.active = String(idx);
        this.els.myListFilterSegment.querySelectorAll('.profile-seg-btn').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.listFilter === f);
          b.setAttribute('aria-pressed', String(b.dataset.listFilter === f));
        });
        if (this.activeTab === 'mylist') {
          this.myListView.setFilter(f);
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
      if (!this.engine) return;
      if (this.activeTab === 'quiz') {
        this.quizView?.cancelPending();
        const hist = this.engine.state.history;
        let targetSnap = null;
        for (let i = hist.length - 1; i >= 0; i--) {
          if (hist[i]?.context === 'quiz') {
            targetSnap = hist[i];
            break;
          }
        }
        if (!targetSnap) return;
        const undone = this.engine.undoLast(targetSnap);
        if (undone) {
          this.quizView.render(undone.itemId);
          this.updateChrome();
        }
        return;
      }
      if (this.currentUndoFn) {
        const fn = this.currentUndoFn;
        this.hideUndoToast();
        fn();
      } else {
        const undone = this.engine.undoLast();
        if (undone) {
          this.renderActiveTab(true);
          this.updateChrome();
        }
      }
    });
  }

  bindSettings() {
    const backdrop = this.els.settingsBackdrop;
    const sheet = backdrop.querySelector('.settings-sheet');

    const renderSettingsMain = () => {
      if (!this.engine) return;
      const stats = this.engine.getStats();
      sheet.innerHTML = `
        <div class="settings-head">
          <div class="settings-title-wrap">
            <h2>Taste Profile</h2>
            <span class="settings-version">${APP_VERSION}</span>
          </div>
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
            <div class="stat-lbl">Seen</div>
          </div>
          <div class="stat-box">
            <div class="stat-val">${stats.myListCount}</div>
            <div class="stat-lbl">My List</div>
          </div>
          <div class="stat-box">
            <div class="stat-val">${stats.totalCatalog.toLocaleString()}</div>
            <div class="stat-lbl">Catalog</div>
          </div>
        </div>
        <div class="settings-actions">
          <button type="button" class="settings-row-btn" id="view-rated-history-btn">
            <span>Rated Titles (${stats.ratedCount})</span>
            <span>›</span>
          </button>
          <button type="button" class="settings-row-btn" id="view-ni-history-btn">
            <span>Not Interested (${stats.notInterestedCount})</span>
            <span>›</span>
          </button>
          <button type="button" class="settings-row-btn" id="copy-sync-link-btn">
            <span>Copy Sync Link (Safari ↔ Home Screen)</span>
            <span>↗</span>
          </button>
          <button type="button" class="settings-row-btn" id="export-backup-btn">
            <span>Export Taste Backup</span>
            <span>↓</span>
          </button>
          <button type="button" class="settings-row-btn" id="import-backup-btn">
            <span>Restore Taste Backup</span>
            <span>↑</span>
          </button>
          <button type="button" class="settings-row-btn is-danger" id="reset-taste-btn">
            <span>Reset All Ratings &amp; List</span>
            <span>↺</span>
          </button>
        </div>
        <input type="file" id="import-file-input" accept="application/json" hidden />
      `;

      sheet.querySelector('#close-settings-btn').addEventListener('click', () => {
        backdrop.classList.remove('is-open');
      });

      sheet.querySelector('#view-rated-history-btn').addEventListener('click', () => {
        renderRatedHistory();
      });

      sheet.querySelector('#view-ni-history-btn').addEventListener('click', () => {
        renderNotInterestedHistory();
      });

      sheet.querySelector('#copy-sync-link-btn').addEventListener('click', async () => {
        const base = window.location.origin + window.location.pathname;
        const syncUrl = base + this.engine.exportSyncHash();
        try {
          await navigator.clipboard.writeText(syncUrl);
          backdrop.classList.remove('is-open');
          this.showInfoToast('Sync link copied — open in Safari or Home Screen');
        } catch {
          window.prompt('Copy this sync link and open it in Safari or your Home Screen app:', syncUrl);
        }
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
          this.updateChrome();
        } catch {
          alert('Could not read that backup file.');
        }
      });

      sheet.querySelector('#reset-taste-btn').addEventListener('click', () => {
        if (confirm('Reset all ratings and clear My List?')) {
          this.engine.resetAll();
          backdrop.classList.remove('is-open');
          this.moviesView.resetFeed();
          this.tvView.resetFeed();
          this.renderActiveTab(true);
          this.updateChrome();
        }
      });
    };

    const renderRatedHistory = () => {
      const history = this.engine.getRatedHistory();
      const rowsHtml = history.length
        ? history
            .map(
              ({ id, item, rating, label }) => `
              <div class="rated-row">
                <img class="rated-thumb" src="${escapeHtml(item.poster)}" alt="" loading="lazy" />
                <div class="rated-info">
                  <div class="rated-title">${escapeHtml(item.title)}</div>
                  <div class="rated-meta">${escapeHtml(item.year)} · ${item.type === 'tv' ? 'TV Show' : 'Movie'}</div>
                </div>
                <span class="rated-badge rated-badge--${escapeHtml(rating)}">${escapeHtml(label)}</span>
                <button type="button" class="rated-del-btn" data-unrate-id="${escapeHtml(id)}" aria-label="Remove rating for ${escapeHtml(item.title)}">×</button>
              </div>
            `
            )
            .join('')
        : `<p class="rated-empty">No rated titles yet. Rate movies or shows in Quiz, Movies, or TV Shows to sharpen your picks.</p>`;

      sheet.innerHTML = `
        <div class="settings-head">
          <button type="button" class="icon-btn" id="back-settings-btn" aria-label="Back">‹</button>
          <h2>Rated Titles (${history.length})</h2>
          <button type="button" class="icon-btn" id="close-settings-btn" aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        <div class="rated-list">${rowsHtml}</div>
      `;

      sheet.querySelector('#back-settings-btn').addEventListener('click', renderSettingsMain);
      sheet.querySelector('#close-settings-btn').addEventListener('click', () => {
        backdrop.classList.remove('is-open');
      });

      sheet.querySelectorAll('[data-unrate-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.unrateId;
          if (id && this.engine.removeRating(id)) {
            renderRatedHistory();
            this.renderActiveTab(false);
            this.updateChrome();
          }
        });
      });
    };

    const renderNotInterestedHistory = () => {
      const history = this.engine.getNotInterestedHistory();
      const rowsHtml = history.length
        ? history
            .map(
              ({ id, item }) => `
              <div class="rated-row">
                <img class="rated-thumb" src="${escapeHtml(item.poster)}" alt="" loading="lazy" />
                <div class="rated-info">
                  <div class="rated-title">${escapeHtml(item.title)}</div>
                  <div class="rated-meta">${escapeHtml(item.year)} · ${item.type === 'tv' ? 'TV Show' : 'Movie'}</div>
                </div>
                <span class="rated-badge">Hidden</span>
                <button type="button" class="rated-del-btn" data-restore-ni-id="${escapeHtml(id)}" aria-label="Restore ${escapeHtml(item.title)}">×</button>
              </div>
            `
            )
            .join('')
        : `<p class="rated-empty">No hidden titles yet. Tapping Not interested hides a title and its franchise everywhere.</p>`;

      sheet.innerHTML = `
        <div class="settings-head">
          <button type="button" class="icon-btn" id="back-settings-btn" aria-label="Back">‹</button>
          <h2>Not Interested (${history.length})</h2>
          <button type="button" class="icon-btn" id="close-settings-btn" aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        <div class="rated-list">${rowsHtml}</div>
      `;

      sheet.querySelector('#back-settings-btn').addEventListener('click', renderSettingsMain);
      sheet.querySelector('#close-settings-btn').addEventListener('click', () => {
        backdrop.classList.remove('is-open');
      });

      sheet.querySelectorAll('[data-restore-ni-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.restoreNiId;
          if (id && this.engine.removeNotInterested(id)) {
            renderNotInterestedHistory();
            this.renderActiveTab(false);
            this.updateChrome();
          }
        });
      });
    };

    this.els.settingsBtn.addEventListener('click', () => {
      if (!this.engine) return;
      renderSettingsMain();
      backdrop.classList.add('is-open');
    });

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.remove('is-open');
    });
  }

  switchTab(tab) {
    this.hideUndoToast();
    this.quizView?.cancelPending();
    this.moviesView?.cancelPendingSwap();
    this.tvView?.cancelPendingSwap();
    this.myListView?.cancelPending();

    this.activeTab = tab;

    this.els.tabButtons.forEach((btn) => {
      const isAct = btn.dataset.tab === tab;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });

    const isQuiz = tab === 'quiz';
    const isRecs = tab === 'movies' || tab === 'tv';
    const isMyList = tab === 'mylist';

    this.els.main.classList.toggle('is-quiz', isQuiz);
    this.els.profileWrap.hidden = !isRecs;
    this.els.myListFilterWrap.hidden = !isMyList;

    const titles = { quiz: 'Slate', movies: 'Movies', tv: 'TV Shows', mylist: 'My List' };
    this.els.title.textContent = titles[tab] || 'Slate';

    this.renderActiveTab(false);
    this.updateChrome();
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
    } else if (this.activeTab === 'mylist') {
      this.myListView.setFilter(this.activeListFilter);
    }
  }

  showUndoToast(item, actionKeyOrLabel, onUndo) {
    clearTimeout(this.undoTimer);
    this.currentUndoFn = onUndo;
    const label = RATING_META[actionKeyOrLabel]?.label || actionKeyOrLabel;
    this.els.toastUndoBtn.hidden = false;
    this.els.toastText.innerHTML = `<span class="undo-toast-title">${escapeHtml(item.title)}</span><span class="undo-toast-sep">·</span><strong>${escapeHtml(label)}</strong>`;
    this.els.toast.classList.add('is-visible');

    this.undoTimer = setTimeout(() => {
      this.hideUndoToast();
    }, 4200);
  }

  showInfoToast(message) {
    clearTimeout(this.undoTimer);
    this.currentUndoFn = null;
    this.els.toastUndoBtn.hidden = true;
    this.els.toastText.innerHTML = `<span class="undo-toast-title">${escapeHtml(message)}</span>`;
    this.els.toast.classList.add('is-visible');

    this.undoTimer = setTimeout(() => {
      this.hideUndoToast();
    }, 4200);
  }

  hideUndoToast() {
    clearTimeout(this.undoTimer);
    this.els.toast.classList.remove('is-visible');
    this.currentUndoFn = null;
  }

  pulseHeaderUndo() {
    const btn = this.els.undoBtnHeader;
    if (!btn || btn.hidden) return;
    clearTimeout(this._undoPulseTimer);
    btn.classList.remove('is-pulsing');
    void btn.offsetWidth;
    btn.classList.add('is-pulsing');
    this._undoPulseTimer = setTimeout(() => {
      btn.classList.remove('is-pulsing');
    }, 450);
  }

  updateChrome() {
    if (!this.engine) return;
    const hasQuizHist = this.engine.state.history.some((h) => h?.context === 'quiz');
    this.els.undoBtnHeader.hidden = !(this.activeTab === 'quiz' && hasQuizHist);

    const listCount = this.engine.state.myList.length;
    if (this.els.myListBadge) {
      if (listCount > 0) {
        this.els.myListBadge.textContent = listCount > 99 ? '99+' : String(listCount);
        this.els.myListBadge.hidden = false;
      } else {
        this.els.myListBadge.hidden = true;
      }
    }
  }

  registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) {
        reloaded = true;
        window.location.reload();
      }
    });

    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new SlateApp();
  app.init();
});
