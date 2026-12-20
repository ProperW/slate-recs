import { RecommendationEngine, RATING_META } from './engine.js?v=13';
import { loadExtendedCatalog } from './catalogLoader.js?v=13';
import { PLATFORMS, SUBSCRIPTION_PLATFORM_IDS } from './platforms.js?v=13';
import { USER_STATE_CACHE, readLocalState } from './storage.js?v=13';
import { QuizView } from './ui/quizView.js?v=13';
import { RecsView } from './ui/recsView.js?v=13';
import { MyListView } from './ui/myListView.js?v=13';
import { DetailSheet } from './ui/detailSheet.js?v=13';
import { escapeHtml } from './ui/card.js?v=13';

const APP_VERSION = 'v13';
const OWNERS_GUIDE_URL = './docs/Slate-Owners-Guide.pdf';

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
    this.catalogMeta = { curatedUpdatedAt: null, extendedUpdatedAt: null };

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
    this.bindGlobalSafetyNet();
    this.bindNavigation();
    this.bindSettings();

    // Kick off extended catalog download in parallel with base catalog so full 3,400+ library arrives ASAP
    const extendedPromise = loadExtendedCatalog();

    try {
      const res = await fetch('./data/catalog.json?v=13', { cache: 'no-cache' });
      if (!res.ok) throw new Error('Failed to load catalog');
      const data = await res.json();
      this.catalogMeta.curatedUpdatedAt = data.updatedAt || null;
      const validItems = (data.items || []).filter((it) => it && it.poster);
      if (validItems.length === 0) throw new Error('Catalog returned empty');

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
      this.renderBootRescueScreen();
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
      if (extraItems?.updatedAt) {
        this.catalogMeta.extendedUpdatedAt = extraItems.updatedAt;
      }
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

  bindGlobalSafetyNet() {
    window.addEventListener('unhandledrejection', (e) => {
      e.preventDefault();
    });
  }

  renderBootRescueScreen() {
    const savedLocal = readLocalState();
    this.els.main.innerHTML = `
      <section class="empty-state">
        <h2>Couldn't Load Catalog</h2>
        <p>Your saved ratings and My List are safe on this device. Check your connection and try reloading, or refresh the app cache below.</p>
        <div class="empty-state-actions">
          <button type="button" class="primary-pill-btn" id="rescue-retry-btn">Retry</button>
          <button type="button" class="secondary-pill-btn" id="rescue-cache-btn">Refresh App Cache</button>
          ${savedLocal ? '<button type="button" class="secondary-pill-btn" id="rescue-export-btn">Export Saved Data</button>' : ''}
        </div>
      </section>
    `;
    this.els.main.querySelector('#rescue-retry-btn')?.addEventListener('click', () => {
      window.location.reload();
    });
    this.els.main.querySelector('#rescue-cache-btn')?.addEventListener('click', () => {
      this.refreshShellCacheSafely();
    });
    this.els.main.querySelector('#rescue-export-btn')?.addEventListener('click', () => {
      if (savedLocal) this.exportBackupFile(JSON.stringify(savedLocal, null, 2));
    });
  }

  /**
   * Clears ONLY shell caches (slate-shell-*) and refreshes the Service Worker,
   * NEVER touching localStorage, IndexedDB, or the protected 'slate-user-state-v1' bucket.
   */
  async refreshShellCacheSafely() {
    try {
      if (this.engine) this.engine.repairStorageMirror();
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k !== USER_STATE_CACHE).map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // continue to fresh reload
    }
    const base = window.location.origin + window.location.pathname;
    window.location.replace(`${base}?refresh=${Date.now()}`);
  }

  /**
   * Exports backup JSON via iOS native Share Sheet ("Save to Files" -> iCloud Drive) when available,
   * falling back cleanly to a delayed-revoke file download on desktop/Safari.
   */
  async exportBackupFile(jsonStr) {
    const filename = `slate-taste-backup-${new Date().toISOString().slice(0, 10)}.json`;
    try {
      if (typeof File !== 'undefined' && navigator.share && navigator.canShare) {
        const file = new File([jsonStr], filename, { type: 'application/json' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: 'Slate Taste Backup',
            text: 'Save to Files / iCloud Drive to keep a permanent backup of your Slate ratings and list.'
          });
          this.showInfoToast('Backup ready to save');
          return;
        }
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }

    try {
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      this.showInfoToast('Backup downloaded');
    } catch {
      window.prompt('Copy and save this backup text:', jsonStr);
    }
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

    const closeBtnHtml = `
      <button type="button" class="icon-btn" id="close-settings-btn" aria-label="Close">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
          <line x1="18" y1="6" x2="6" y2="18"/>
          <line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    `;

    const bindBackAndClose = () => {
      sheet.querySelector('#back-settings-btn')?.addEventListener('click', renderSettingsMain);
      sheet.querySelector('#close-settings-btn')?.addEventListener('click', () => {
        backdrop.classList.remove('is-open');
      });
    };

    const renderSettingsMain = () => {
      if (!this.engine) return;
      const stats = this.engine.getStats();
      const totalSubs = SUBSCRIPTION_PLATFORM_IDS.length;
      const activeSubs = Math.max(0, totalSubs - stats.disabledPlatformCount);

      sheet.innerHTML = `
        <div class="settings-head">
          <div class="settings-title-wrap">
            <h2>Taste Profile</h2>
            <span class="settings-version">${APP_VERSION}</span>
          </div>
          ${closeBtnHtml}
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

        <div class="settings-section-label">Your Controls</div>
        <div class="settings-actions">
          <button type="button" class="settings-row-btn" id="view-rated-history-btn">
            <span>Rated Titles</span>
            <span class="settings-row-right"><span class="settings-row-pill">${stats.ratedCount}</span><span>›</span></span>
          </button>
          <button type="button" class="settings-row-btn" id="view-ni-history-btn">
            <span>Not Interested</span>
            <span class="settings-row-right"><span class="settings-row-pill">${stats.notInterestedCount}</span><span>›</span></span>
          </button>
          <button type="button" class="settings-row-btn" id="manage-subs-btn">
            <span>My Subscriptions</span>
            <span class="settings-row-right"><span class="settings-row-pill">${activeSubs}/${totalSubs} on</span><span>›</span></span>
          </button>
          <button type="button" class="settings-row-btn" id="manage-blocklist-btn">
            <span>Custom Blocklist</span>
            <span class="settings-row-right"><span class="settings-row-pill">${stats.customBlockCount}</span><span>›</span></span>
          </button>
        </div>

        <div class="settings-section-label">Backup &amp; Sync</div>
        <div class="settings-actions">
          <button type="button" class="settings-row-btn" id="copy-sync-link-btn">
            <span>Copy Sync Link (Safari ↔ Home Screen)</span>
            <span>↗</span>
          </button>
          <button type="button" class="settings-row-btn" id="export-backup-btn">
            <span>Export Taste Backup</span>
            <span>↓</span>
          </button>
          <button type="button" class="settings-row-btn" id="restore-backup-menu-btn">
            <span>Restore or Merge Backup</span>
            <span>↑</span>
          </button>
        </div>

        <div class="settings-section-label">Care &amp; Troubleshooting</div>
        <div class="settings-actions">
          <button type="button" class="settings-row-btn" id="open-health-btn">
            <span>App Health &amp; Maintenance</span>
            <span>›</span>
          </button>
          <a class="settings-row-btn" href="${OWNERS_GUIDE_URL}" target="_blank" rel="noopener noreferrer">
            <span>Owner's Guide &amp; Fixes (PDF)</span>
            <span>↗</span>
          </a>
        </div>
        <input type="file" id="import-file-input" accept="application/json,.json" hidden />
      `;

      sheet.querySelector('#close-settings-btn').addEventListener('click', () => {
        backdrop.classList.remove('is-open');
      });
      sheet.querySelector('#view-rated-history-btn').addEventListener('click', () => renderRatedHistory(''));
      sheet.querySelector('#view-ni-history-btn').addEventListener('click', () => renderNotInterestedHistory(''));
      sheet.querySelector('#manage-subs-btn').addEventListener('click', renderSubscriptions);
      sheet.querySelector('#manage-blocklist-btn').addEventListener('click', renderCustomBlocklist);
      sheet.querySelector('#restore-backup-menu-btn').addEventListener('click', renderRestoreScreen);
      sheet.querySelector('#open-health-btn').addEventListener('click', renderHealthScreen);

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
        this.exportBackupFile(this.engine.exportBackup());
      });
    };

    const renderRatedHistory = (query = '') => {
      const allHistory = this.engine.getRatedHistory();
      const q = query.trim().toLowerCase();
      const filtered = q ? allHistory.filter(({ item }) => item.title.toLowerCase().includes(q)) : allHistory;

      const buildRows = (list) =>
        list.length
          ? list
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
          : `<p class="rated-empty">${q ? 'No rated titles match that search.' : 'No rated titles yet. Rate movies or shows in Quiz, Movies, or TV Shows to sharpen your picks.'}</p>`;

      sheet.innerHTML = `
        <div class="settings-head">
          <button type="button" class="icon-btn" id="back-settings-btn" aria-label="Back">‹</button>
          <h2>Rated Titles (${allHistory.length})</h2>
          ${closeBtnHtml}
        </div>
        ${allHistory.length > 5 ? `<input type="search" class="rated-search-input" id="rated-search-input" placeholder="Search rated titles…" value="${escapeHtml(query)}" autocomplete="off" />` : ''}
        <div class="rated-list" id="rated-list-body">${buildRows(filtered)}</div>
      `;

      bindBackAndClose();

      const bindRowClicks = () => {
        sheet.querySelectorAll('[data-unrate-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const id = btn.dataset.unrateId;
            if (id && this.engine.removeRating(id)) {
              const curQ = sheet.querySelector('#rated-search-input')?.value || '';
              renderRatedHistory(curQ);
              this.renderActiveTab(false);
              this.updateChrome();
            }
          });
        });
      };
      bindRowClicks();

      sheet.querySelector('#rated-search-input')?.addEventListener('input', (e) => {
        const val = e.target.value.trim().toLowerCase();
        const nextList = val ? allHistory.filter(({ item }) => item.title.toLowerCase().includes(val)) : allHistory;
        const body = sheet.querySelector('#rated-list-body');
        if (body) {
          body.innerHTML = buildRows(nextList);
          bindRowClicks();
        }
      });
    };

    const renderNotInterestedHistory = (query = '') => {
      const allHistory = this.engine.getNotInterestedHistory();
      const q = query.trim().toLowerCase();
      const filtered = q ? allHistory.filter(({ item }) => item.title.toLowerCase().includes(q)) : allHistory;

      const buildRows = (list) =>
        list.length
          ? list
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
          : `<p class="rated-empty">${q ? 'No hidden titles match that search.' : 'No hidden titles yet. Tapping Not interested hides a title and its franchise everywhere.'}</p>`;

      sheet.innerHTML = `
        <div class="settings-head">
          <button type="button" class="icon-btn" id="back-settings-btn" aria-label="Back">‹</button>
          <h2>Not Interested (${allHistory.length})</h2>
          ${closeBtnHtml}
        </div>
        ${allHistory.length > 5 ? `<input type="search" class="rated-search-input" id="ni-search-input" placeholder="Search hidden titles…" value="${escapeHtml(query)}" autocomplete="off" />` : ''}
        <div class="rated-list" id="ni-list-body">${buildRows(filtered)}</div>
      `;

      bindBackAndClose();

      const bindRowClicks = () => {
        sheet.querySelectorAll('[data-restore-ni-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const id = btn.dataset.restoreNiId;
            if (id && this.engine.removeNotInterested(id)) {
              const curQ = sheet.querySelector('#ni-search-input')?.value || '';
              renderNotInterestedHistory(curQ);
              this.renderActiveTab(false);
              this.updateChrome();
            }
          });
        });
      };
      bindRowClicks();

      sheet.querySelector('#ni-search-input')?.addEventListener('input', (e) => {
        const val = e.target.value.trim().toLowerCase();
        const nextList = val ? allHistory.filter(({ item }) => item.title.toLowerCase().includes(val)) : allHistory;
        const body = sheet.querySelector('#ni-list-body');
        if (body) {
          body.innerHTML = buildRows(nextList);
          bindRowClicks();
        }
      });
    };

    const renderSubscriptions = () => {
      const disabled = new Set(this.engine.getDisabledPlatforms());
      const rowsHtml = SUBSCRIPTION_PLATFORM_IDS.map((pid) => {
        const p = PLATFORMS[pid];
        if (!p) return '';
        const checked = !disabled.has(pid);
        return `
          <label class="sub-toggle-row">
            <div class="sub-toggle-left">
              <div class="sub-toggle-logo">${p.logoSvg}</div>
              <span class="sub-toggle-name">${escapeHtml(p.name)}</span>
            </div>
            <span class="ios-switch">
              <input type="checkbox" data-sub-toggle="${escapeHtml(pid)}" ${checked ? 'checked' : ''} />
              <span class="ios-switch-track"></span>
            </span>
          </label>
        `;
      }).join('');

      sheet.innerHTML = `
        <div class="settings-head">
          <button type="button" class="icon-btn" id="back-settings-btn" aria-label="Back">‹</button>
          <h2>My Subscriptions</h2>
          ${closeBtnHtml}
        </div>
        <p class="settings-note">Turn off any service you cancel. Slate will immediately show remaining free apps or rent/buy prices instead.</p>
        <div class="sub-toggle-list">${rowsHtml}</div>
      `;

      bindBackAndClose();

      sheet.querySelectorAll('[data-sub-toggle]').forEach((input) => {
        input.addEventListener('change', () => {
          const pid = input.dataset.subToggle;
          this.engine.setPlatformEnabled(pid, input.checked);
          this.renderActiveTab(false);
        });
      });
    };

    const renderCustomBlocklist = () => {
      const terms = this.engine.getCustomBlocklist();
      const rowsHtml = terms.length
        ? terms
            .map((term) => {
              const count = this.engine.countCustomBlockMatches(term);
              return `
                <div class="blocklist-item">
                  <div>
                    <div class="blocklist-term">${escapeHtml(term)}</div>
                    <div class="blocklist-count">Hides ${count} title${count === 1 ? '' : 's'} in catalog</div>
                  </div>
                  <button type="button" class="rated-del-btn" data-unblock-term="${escapeHtml(term)}" aria-label="Remove ${escapeHtml(term)} from blocklist">×</button>
                </div>
              `;
            })
            .join('')
        : `<p class="rated-empty">No custom blocks yet. Add any actor, director, title, or keyword to permanently hide matching movies &amp; shows across all tabs.</p>`;

      sheet.innerHTML = `
        <div class="settings-head">
          <button type="button" class="icon-btn" id="back-settings-btn" aria-label="Back">‹</button>
          <h2>Custom Blocklist</h2>
          ${closeBtnHtml}
        </div>
        <p class="settings-note">Block any actor, director, title, or keyword globally without needing code changes.</p>
        <form class="blocklist-form" id="blocklist-form">
          <input type="text" class="blocklist-input" id="blocklist-input" placeholder="e.g. actor name, director, keyword…" autocomplete="off" />
          <button type="submit" class="blocklist-add-btn">Block</button>
        </form>
        <div class="blocklist-list">${rowsHtml}</div>
      `;

      bindBackAndClose();

      sheet.querySelector('#blocklist-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const input = sheet.querySelector('#blocklist-input');
        const raw = input?.value?.trim() || '';
        if (raw.length < 2) return;
        const res = this.engine.addCustomBlockTerm(raw);
        if (res.added) {
          this.moviesView.resetFeed();
          this.tvView.resetFeed();
          this.renderActiveTab(false);
          this.updateChrome();
          this.showInfoToast(`Blocked "${res.term}" · hid ${res.matches} title${res.matches === 1 ? '' : 's'}`);
        }
        renderCustomBlocklist();
      });

      sheet.querySelectorAll('[data-unblock-term]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const term = btn.dataset.unblockTerm;
          if (term && this.engine.removeCustomBlockTerm(term)) {
            this.moviesView.resetFeed();
            this.tvView.resetFeed();
            this.renderActiveTab(false);
            this.updateChrome();
            renderCustomBlocklist();
          }
        });
      });
    };

    const renderRestoreScreen = () => {
      sheet.innerHTML = `
        <div class="settings-head">
          <button type="button" class="icon-btn" id="back-settings-btn" aria-label="Back">‹</button>
          <h2>Restore Backup</h2>
          ${closeBtnHtml}
        </div>
        <p class="settings-note">Restore safely <strong>merges</strong> your backup file or Sync Link into this device without wiping ratings you made here.</p>
        <div class="settings-actions" style="margin-bottom: 14px;">
          <button type="button" class="settings-row-btn" id="pick-backup-file-btn">
            <span>Choose Backup File (.json)</span>
            <span>↑</span>
          </button>
        </div>
        <div class="paste-restore-box">
          <textarea class="paste-restore-textarea" id="paste-restore-input" placeholder="Or paste a Slate Sync Link (#sync=...) or backup JSON text here…"></textarea>
          <div class="paste-restore-btns">
            <button type="button" class="primary-pill-btn" id="paste-merge-btn">Merge Pasted Data</button>
          </div>
        </div>
        <input type="file" id="restore-file-input" accept="application/json,.json" hidden />
      `;

      bindBackAndClose();

      const applyImportedText = (rawText) => {
        try {
          const res = this.engine.importBackup(rawText, { mode: 'merge' });
          backdrop.classList.remove('is-open');
          this.moviesView.resetFeed();
          this.tvView.resetFeed();
          this.renderActiveTab(true);
          this.updateChrome();
          this.showInfoToast(
            res.merged > 0
              ? `Merged ${res.merged} saved item${res.merged === 1 ? '' : 's'}`
              : 'Backup already up to date'
          );
        } catch {
          alert('Could not read that backup file or sync link. Make sure it is a valid Slate backup.');
        }
      };

      const fileInput = sheet.querySelector('#restore-file-input');
      sheet.querySelector('#pick-backup-file-btn')?.addEventListener('click', () => fileInput.click());
      fileInput?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const text = await file.text();
        applyImportedText(text);
      });

      sheet.querySelector('#paste-merge-btn')?.addEventListener('click', () => {
        const txt = sheet.querySelector('#paste-restore-input')?.value || '';
        if (!txt.trim()) return;
        applyImportedText(txt);
      });
    };

    const renderHealthScreen = async () => {
      const stats = this.engine.getStats();
      const catDate =
        [this.catalogMeta.curatedUpdatedAt, this.catalogMeta.extendedUpdatedAt]
          .filter(Boolean)
          .sort()
          .pop() || 'Unknown';

      sheet.innerHTML = `
        <div class="settings-head">
          <button type="button" class="icon-btn" id="back-settings-btn" aria-label="Back">‹</button>
          <h2>App Health</h2>
          ${closeBtnHtml}
        </div>
        <div class="health-card" id="health-diag-card">
          <div class="health-row"><span class="health-label">App Version</span><span class="health-val">${APP_VERSION}</span></div>
          <div class="health-row"><span class="health-label">Catalog Updated</span><span class="health-val">${escapeHtml(catDate)}</span></div>
          <div class="health-row"><span class="health-label">Loaded Library</span><span class="health-val">${stats.totalCatalog.toLocaleString()} titles</span></div>
          <div class="health-row"><span class="health-label">Local Storage</span><span class="health-badge">Checking…</span></div>
          <div class="health-row"><span class="health-label">IndexedDB Backup</span><span class="health-badge">Checking…</span></div>
          <div class="health-row"><span class="health-label">Protected Cache Backup</span><span class="health-badge">Checking…</span></div>
        </div>
        <div class="settings-actions">
          <button type="button" class="settings-row-btn" id="health-repair-btn">
            <span>Repair 3-Layer Storage Backup</span>
            <span>✓</span>
          </button>
          <button type="button" class="settings-row-btn" id="health-rebuild-btn">
            <span>Rebuild Taste Model</span>
            <span>↻</span>
          </button>
          <button type="button" class="settings-row-btn" id="health-refresh-cache-btn">
            <span>Refresh App &amp; Clear Cache (Keeps Data)</span>
            <span>⟳</span>
          </button>
          <a class="settings-row-btn" href="${OWNERS_GUIDE_URL}" target="_blank" rel="noopener noreferrer">
            <span>Open Owner's Guide (PDF)</span>
            <span>↗</span>
          </a>
          <button type="button" class="settings-row-btn is-danger" id="reset-taste-btn">
            <span>Reset All Ratings &amp; List</span>
            <span>↺</span>
          </button>
        </div>
      `;

      bindBackAndClose();

      sheet.querySelector('#health-repair-btn')?.addEventListener('click', () => {
        this.engine.repairStorageMirror();
        this.showInfoToast('All 3 storage backups synced');
        setTimeout(() => renderHealthScreen(), 250);
      });

      sheet.querySelector('#health-rebuild-btn')?.addEventListener('click', () => {
        this.engine.rebuildTasteModelNow();
        this.moviesView.resetFeed();
        this.tvView.resetFeed();
        this.renderActiveTab(false);
        this.showInfoToast('Taste model rebuilt cleanly');
      });

      sheet.querySelector('#health-refresh-cache-btn')?.addEventListener('click', () => {
        if (confirm('Refresh Slate from GitHub Pages and clear old app cache? Your ratings and My List will NOT be deleted.')) {
          this.refreshShellCacheSafely();
        }
      });

      sheet.querySelector('#reset-taste-btn')?.addEventListener('click', () => {
        if (
          confirm('Reset ALL your ratings, Not Interested history, and My List? (Tip: Export a Taste Backup first if you might want them back.)') &&
          confirm('Are you 100% sure? This wipes your local ratings and My List.')
        ) {
          this.engine.resetAll();
          backdrop.classList.remove('is-open');
          this.moviesView.resetFeed();
          this.tvView.resetFeed();
          this.renderActiveTab(true);
          this.updateChrome();
          this.showInfoToast('All ratings and list cleared');
        }
      });

      const diag = await this.engine.getStorageDiagnostics();
      const card = sheet.querySelector('#health-diag-card');
      if (!card) return;
      const badgeHtml = (layer) =>
        layer.ok
          ? `<span class="health-badge health-badge--ok">OK · ${layer.signals} saved</span>`
          : `<span class="health-badge health-badge--warn">Unavailable</span>`;
      card.innerHTML = `
        <div class="health-row"><span class="health-label">App Version</span><span class="health-val">${APP_VERSION}</span></div>
        <div class="health-row"><span class="health-label">Catalog Updated</span><span class="health-val">${escapeHtml(catDate)}</span></div>
        <div class="health-row"><span class="health-label">Loaded Library</span><span class="health-val">${stats.totalCatalog.toLocaleString()} titles</span></div>
        <div class="health-row"><span class="health-label">Local Storage</span>${badgeHtml(diag.localStorage)}</div>
        <div class="health-row"><span class="health-label">IndexedDB Backup</span>${badgeHtml(diag.indexedDB)}</div>
        <div class="health-row"><span class="health-label">Protected Cache Backup</span>${badgeHtml(diag.cacheStorage)}</div>
      `;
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
