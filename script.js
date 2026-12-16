/**
 * Daily Planner - JavaScript Module
 * 
 * Features:
 * - localStorage persistence with Firebase-ready hooks
 * - Date-based planning with automatic saving
 * - Drag and drop reordering
 * - Accessibility support
 * - Mobile-first responsive design
 */

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Generate unique ID for items
 */
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
}

/**
 * Get current page name from URL
 */
function getCurrentPage() {
  const path = window.location.pathname;
  const filename = path.split('/').pop() || 'index.html';
  
  if (filename === 'index.html' || filename === '') return 'planner';
  if (filename === 'habit-builder.html') return 'habits';
  if (filename === 'expense-tracker.html') return 'expenses';
  if (filename === 'workout-tracker.html') return 'workoutTracker';

  return 'planner'; // default
}

/**
 * Format date to YYYY-MM-DD string using local timezone
 */
function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Get weekday number (0 = Sunday, 1 = Monday, etc.)
 */
function getWeekday(date) {
  return date.getDay();
}

/**
 * Debounce function to limit API calls
 */
function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

/**
 * Announce status changes for screen readers
 */
function announceStatus(message) {
  const announcer = document.getElementById('status-announcements');
  if (announcer) {
    announcer.textContent = message;
    setTimeout(() => {
      announcer.textContent = '';
    }, 1000);
  }
}

/**
 * Escape HTML to prevent injection when rendering user text
 */
function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>\"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}

// ============================================================================
// STORAGE ADAPTER (Firebase + localStorage fallback)
// ============================================================================

/**
 * Storage adapter - uses Firebase Realtime Database with localStorage fallback
 */
const storage = {
  _firebaseReady: false,
  _userId: null,
  _projectId: 'daily-planner', // Default project ID

  /**
   * Initialize Firebase storage
   */
  initFirebase(userId, projectId = 'daily-planner') {
    this._firebaseReady = true;
    this._userId = userId;
    this._projectId = projectId;
    console.log('✅ Firebase storage initialized for user:', userId, 'in project:', projectId);
    console.log('Storage state:', {
      _firebaseReady: this._firebaseReady,
      _userId: this._userId,
      _projectId: this._projectId,
      firebase: !!window.firebase
    });
  },

  /**
   * Initialize or update user info
   */
  async initializeUserInfo(userId) {
    try {
      if (!this._firebaseReady || !window.firebase) {
        console.log('Firebase not ready, skipping user info initialization');
        return;
      }

      // Check if user info already exists
      const existingUserInfo = await this.get('userInfo', 'userInfo');
      
      if (!existingUserInfo) {
        // Get current user data from Firebase Auth
        const user = window.firebase.auth.currentUser;
        if (user) {
          const userInfo = {
            email: user.email,
            displayName: user.displayName || user.email?.split('@')[0] || 'User',
            uid: user.uid,
            createdAt: user.metadata?.creationTime || new Date().toISOString(),
            lastLoginAt: new Date().toISOString(),
            provider: user.providerData[0]?.providerId || 'unknown'
          };

          await this.set('userInfo', userInfo, 'userInfo');
          console.log('✅ User info initialized:', userInfo);
        }
      } else {
        // Update last login time
        const updatedUserInfo = {
          ...existingUserInfo,
          lastLoginAt: new Date().toISOString()
        };
        await this.set('userInfo', updatedUserInfo, 'userInfo');
        console.log('✅ User info updated with last login time');
      }
    } catch (error) {
      console.error('Error initializing user info:', error);
    }
  },

  /**
   * Get user info
   */
  async getUserInfo() {
    try {
      const userInfo = await this.get('userInfo', 'userInfo');
      return userInfo;
    } catch (error) {
      console.error('Error getting user info:', error);
      return null;
    }
  },

  /**
   * Update user info
   */
  async updateUserInfo(userInfo) {
    try {
      await this.set('userInfo', userInfo, 'userInfo');
      console.log('✅ User info updated:', userInfo);
    } catch (error) {
      console.error('Error updating user info:', error);
    }
  },

  /**
   * Get data for a specific date and page
   * @param {string} dateStr - Date in YYYY-MM-DD format
   * @param {string} page - Page name (planner, habits, expenses, work, pomodoro)
   * @returns {Promise<Object>} Page data
   */
  async get(dateStr, page = 'planner') {
    try {
      // Try Firebase first if available
      if (this._firebaseReady && this._userId && window.firebase) {
        const { ref, get } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js");
        const dataRef = ref(window.firebase.db, `projects/${this._projectId}/users/${this._userId}/${page}/${dateStr}`);
        const snapshot = await get(dataRef);
        
        if (snapshot.exists()) {
          console.log(`Loaded ${page} from Firebase:`, dateStr);
          return snapshot.val();
        }
      }
      
      // Fallback to localStorage
      const data = localStorage.getItem(`${page}:${dateStr}`);
      if (data) {
        console.log(`Loaded ${page} from localStorage:`, dateStr);
        return JSON.parse(data);
      }
      
      return null;
    } catch (error) {
      console.error(`Error loading ${page} data:`, error);
      // Fallback to localStorage on error
      const data = localStorage.getItem(`${page}:${dateStr}`);
      return data ? JSON.parse(data) : null;
    }
  },

  /**
   * Save data for a specific date and page
   * @param {string} dateStr - Date in YYYY-MM-DD format
   * @param {Object} data - Page data to save
   * @param {string} page - Page name (planner, habits, expenses, work, pomodoro)
   */
  async set(dateStr, data, page = 'planner') {
    try {
      // Save to localStorage immediately for offline support
      localStorage.setItem(`${page}:${dateStr}`, JSON.stringify(data));
      
      // Try Firebase if available
      if (this._firebaseReady && this._userId && window.firebase && window.firebase.db) {
        console.log(`Attempting to save ${page} to Firebase for user projects/${this._projectId}/users/${this._userId} on ${dateStr}`);
        console.log('Data to save:', data);
        try {
          const { ref, set } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js");
          const dataRef = ref(window.firebase.db, `projects/${this._projectId}/users/${this._userId}/${page}/${dateStr}`);
          console.log('Firebase path:', `projects/${this._projectId}/users/${this._userId}/${page}/${dateStr}`);
          await set(dataRef, {
            ...data,
            lastUpdated: new Date().toISOString(),
            userId: this._userId,
            projectId: this._projectId,
            page: page
          });
          console.log(`✅ Successfully saved ${page} to Firebase:`, dateStr);
        } catch (firebaseError) {
          console.error(`❌ Firebase save error for ${page}:`, firebaseError);
          throw firebaseError;
        }
      } else {
        console.log(`Firebase not ready - _firebaseReady: ${this._firebaseReady}, _userId: projects/${this._projectId}/users/${this._userId}, firebase: ${!!window.firebase}`);
      }
    } catch (error) {
      console.error(`Error saving ${page} data:`, error);
      // localStorage backup already saved above
    }
  },

  /**
   * Clear all local data for the current user
   */
  clearLocalData() {
    try {
      const pages = ['planner', 'habits', 'expenses', 'work', 'pomodoro', 'userInfo'];
      let totalCleared = 0;
      
      // Clear page-specific data
      for (const page of pages) {
        const keys = Object.keys(localStorage).filter(key => key.startsWith(`${page}:`));
        
        for (const key of keys) {
          localStorage.removeItem(key);
          totalCleared++;
        }
      }
      
      // Clear work page specific data
      const workKeys = ['dailyplanner:worktasks', 'dailyplanner:dailyduties'];
      for (const key of workKeys) {
        if (localStorage.getItem(key)) {
          localStorage.removeItem(key);
          totalCleared++;
        }
      }
      
      // Clear any other daily planner related data
      const allKeys = Object.keys(localStorage);
      const dailyPlannerKeys = allKeys.filter(key => 
        key.includes('dailyplanner') || 
        key.includes('daily-planner') ||
        key.startsWith('planner:') ||
        key.startsWith('habits:') ||
        key.startsWith('expenses:') ||
        key.startsWith('work:') ||
        key.startsWith('pomodoro:')
      );
      
      for (const key of dailyPlannerKeys) {
        localStorage.removeItem(key);
        totalCleared++;
      }

      Object.keys(localStorage)
        .filter((key) => key.startsWith('workoutLocal:'))
        .forEach((key) => {
          localStorage.removeItem(key);
          totalCleared++;
        });
      
      console.log('✅ Cleared', totalCleared, 'items from localStorage');
      console.log('Local data cleared for clean Firebase-only experience');

      // In-memory workout caches may have been filled from localStorage before
      // sign-in. Drop them so the next read comes from the session tree.
      if (window.workoutStore && typeof window.workoutStore.resetMemoryCaches === 'function') {
        window.workoutStore.resetMemoryCaches();
      }
    } catch (error) {
      console.error('Error clearing localStorage:', error);
    }
  },

  /**
   * Get data from Firebase only (no localStorage fallback)
   */
  async getFromFirebase(dateStr, page = 'planner') {
    try {
      if (this._firebaseReady && this._userId && window.firebase) {
        const { ref, get } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js");
        const dataRef = ref(window.firebase.db, `projects/${this._projectId}/users/${this._userId}/${page}/${dateStr}`);
        const snapshot = await get(dataRef);
        
        if (snapshot.exists()) {
          console.log(`Loaded ${page} from Firebase:`, dateStr);
          return snapshot.val();
        }
      }
      
      console.log(`No Firebase data found for ${page}:`, dateStr);
      return null;
    } catch (error) {
      console.error(`Error loading ${page} from Firebase:`, error);
      return null;
    }
  },

  /**
   * Sync localStorage data to Firebase
   */
  async syncToFirebase() {
    if (!this._firebaseReady || !this._userId) return;
    
    try {
      const { ref, set } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js");
      
        // Get all localStorage keys for all pages
        const pages = ['planner', 'habits', 'expenses', 'work', 'pomodoro', 'userInfo'];
      let totalSynced = 0;
      
      for (const page of pages) {
        const keys = Object.keys(localStorage).filter(key => key.startsWith(`${page}:`));
        
        for (const key of keys) {
          const dateStr = key.replace(`${page}:`, '');
          const data = JSON.parse(localStorage.getItem(key));
          
          const dataRef = ref(window.firebase.db, `projects/${this._projectId}/users/${this._userId}/${page}/${dateStr}`);
          await set(dataRef, {
            ...data,
            lastUpdated: new Date().toISOString(),
            userId: this._userId,
            projectId: this._projectId,
            page: page,
            synced: true
          });
          totalSynced++;
        }
      }
      
      console.log('Synced', totalSynced, 'items to Firebase');
    } catch (error) {
      console.error('Error syncing to Firebase:', error);
    }
  }
};

window.storage = storage;

/**
 * Workout templates and session logs under
 * projects/{project}/users/{uid}/workout/workoutDay
 * projects/{project}/users/{uid}/workout/YYYY/MM/DD
 */
window.workoutStore = {
  LS_DAY: 'workoutLocal:workoutDay',
  LS_META: 'workoutLocal:workoutMeta',
  _sessionCache: new Map(),
  _recentSessionPathsCache: null,
  _recentSessionPathsFromRemote: false,
  _exerciseHistoryCache: new Map(),
  _indexCache: null,
  _indexInflight: null,
  _cacheGeneration: 0,
  _localWrites: null,
  // Derived index only. Views read the YYYY/MM/DD tree, so this cap cannot hide history.
  RECENT_PATHS_CAP: 500,
  sessionLsKey(path) {
    return 'workoutLocal:session:' + path;
  },

  _readMetaLocal() {
    const raw = localStorage.getItem(this.LS_META);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  },

  _writeMetaLocal(patch) {
    const next = { ...this._readMetaLocal(), ...(patch || {}) };
    localStorage.setItem(this.LS_META, JSON.stringify(next));
    return next;
  },

  _clearDerivedCaches() {
    this._exerciseHistoryCache.clear();
  },

  /**
   * Drop in-memory session/index caches. Does not write to Firebase.
   * Used when sign-in clears localStorage so a pre-auth empty read cannot
   * later be uploaded over the remote index.
   */
  resetMemoryCaches() {
    this._cacheGeneration += 1;
    this._sessionCache.clear();
    this._exerciseHistoryCache.clear();
    this._recentSessionPathsCache = null;
    this._recentSessionPathsFromRemote = false;
    this._indexCache = null;
    this._indexInflight = null;
    this._localWrites = new Map();
  },

  async _dbApi() {
    if (typeof this._dbApiOverride === 'function') return this._dbApiOverride();
    return import('https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js');
  },

  _firebaseCanRead() {
    return !!(storage._firebaseReady && this._base() && window.firebase && window.firebase.db);
  },

  _pad2(value) {
    return String(value).padStart(2, '0');
  },

  _sortPathsDesc(paths) {
    return paths.slice().sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  },

  /**
   * RTDB may return a JS array or an object with numeric keys.
   * @returns {string[]}
   */
  _coerceRecentPathList(current) {
    if (Array.isArray(current)) {
      return current.filter((p) => typeof p === 'string' && p);
    }
    if (current && typeof current === 'object') {
      return Object.keys(current)
        .sort((a, b) => Number(a) - Number(b))
        .map((key) => current[key])
        .filter((p) => typeof p === 'string' && p);
    }
    return [];
  },

  _localSessionPaths() {
    const paths = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('workoutLocal:session:')) {
          paths.push(key.slice('workoutLocal:session:'.length));
        }
      }
    } catch (e) {
      console.error('workoutStore._localSessionPaths', e);
    }
    return paths;
  },

  /**
   * Pull YYYY/MM/DD session nodes out of a workout tree. `workoutDay` and `_meta`
   * are not sessions. Session bodies are returned so the caller can cache them
   * only after it knows this read is still current.
   */
  _sessionsFromWorkoutTree(val) {
    const sessions = [];
    if (!val || typeof val !== 'object') return sessions;
    for (const y of Object.keys(val)) {
      if (y === 'workoutDay' || y === '_meta') continue;
      if (!/^\d{4}$/.test(y)) continue;
      const months = val[y];
      if (!months || typeof months !== 'object') continue;
      for (const m of Object.keys(months)) {
        if (!/^\d{1,2}$/.test(m)) continue;
        const days = months[m];
        if (!days || typeof days !== 'object') continue;
        for (const d of Object.keys(days)) {
          if (!/^\d{1,2}$/.test(d)) continue;
          const path = `${y}/${this._pad2(m)}/${this._pad2(d)}`;
          const node = days[d];
          sessions.push({ path, session: node && typeof node === 'object' ? node : null });
        }
      }
    }
    return sessions;
  },

  _rememberListedSession(path, sessionOrNull) {
    if (!this._localWrites) this._localWrites = new Map();
    this._localWrites.set(path, sessionOrNull);
    if (sessionOrNull == null) this._cacheSession(path, null);
    else this._cacheSession(path, sessionOrNull);
    if (!this._indexCache) return;
    const next = this._indexCache.paths.filter((p) => p !== path);
    if (sessionOrNull != null) next.push(path);
    this._indexCache = {
      fromRemote: this._indexCache.fromRemote,
      paths: this._sortPathsDesc(next)
    };
  },

  _applyLocalWrites(paths) {
    const next = new Set(paths);
    if (this._localWrites) {
      this._localWrites.forEach((session, path) => {
        if (session == null) next.delete(path);
        else next.add(path);
      });
    }
    return this._sortPathsDesc(Array.from(next));
  },

  async _loadSessionPathList() {
    const paths = new Set(this._localSessionPaths());
    const sessions = [];
    let fromRemote = false;
    if (this._firebaseCanRead()) {
      try {
        const { ref, get } = await this._dbApi();
        const snap = await get(ref(window.firebase.db, this._base()));
        fromRemote = true;
        if (snap.exists()) {
          this._sessionsFromWorkoutTree(snap.val()).forEach((entry) => {
            paths.add(entry.path);
            if (entry.session) sessions.push(entry);
          });
        }
      } catch (e) {
        console.error('workoutStore.listAllSessionPaths', e);
        fromRemote = false;
      }
    }
    return {
      paths: this._sortPathsDesc(Array.from(paths)),
      fromRemote,
      sessions
    };
  },

  /**
   * Every logged session path, newest first.
   * The YYYY/MM/DD tree is the source of truth. `_meta/recentSessionPaths` is ignored
   * so a truncated or corrupted index cannot hide history.
   */
  async listAllSessionPaths() {
    const remoteNow = this._firebaseCanRead();
    if (this._indexCache && this._indexCache.fromRemote === remoteNow) {
      return this._indexCache.paths.slice();
    }
    if (this._indexInflight) {
      const paths = await this._indexInflight;
      return this._applyLocalWrites(paths);
    }
    const generation = this._cacheGeneration;
    const pending = this._loadSessionPathList();
    const inflight = pending.then((result) => result.paths);
    this._indexInflight = inflight;
    try {
      const result = await pending;
      const paths = this._applyLocalWrites(result.paths);
      if (generation === this._cacheGeneration && (result.fromRemote || !this._firebaseCanRead())) {
        result.sessions.forEach((entry) => {
          if (this._localWrites && this._localWrites.has(entry.path)) return;
          this._cacheSession(entry.path, entry.session);
        });
        this._indexCache = { paths: paths.slice(), fromRemote: result.fromRemote };
      }
      return paths.slice();
    } finally {
      if (this._indexInflight === inflight) this._indexInflight = null;
    }
  },

  _updateLocalRecentPaths(mutator) {
    try {
      const meta = this._readMetaLocal();
      const list = this._coerceRecentPathList(meta.recentSessionPaths);
      this._writeMetaLocal({ recentSessionPaths: mutator(list) });
    } catch (e) {
      console.error('workoutStore recent local', e);
    }
  },

  /**
   * Read-modify-write the derived recent-path index on the server.
   * A transaction retries with the server value when the client has no cache,
   * so an empty local list cannot replace the remote one.
   * Returns null when Firebase is not ready (no write attempted).
   */
  async _transactRecentPaths(mutator) {
    if (!this._firebaseCanRead()) return null;
    const { ref, get, runTransaction } = await this._dbApi();
    const metaRef = ref(window.firebase.db, `${this._base()}/_meta/recentSessionPaths`);
    // Prime the client cache so the transaction callback is not handed null
    // for a node that already has data. A null current merged into set() is
    // what overwrote this list with a single date.
    await get(metaRef);
    await runTransaction(metaRef, (current) => mutator(this._coerceRecentPathList(current)));
    this._recentSessionPathsCache = null;
    this._recentSessionPathsFromRemote = false;
    return true;
  },

  _cacheSession(path, value) {
    if (!path) return value;
    if (value == null) this._sessionCache.delete(path);
    else this._sessionCache.set(path, value);
    return value;
  },

  _historyCacheKey(templateId, name, excludePath, limit) {
    return JSON.stringify({
      templateId: templateId || null,
      name: (name || '').trim().toLowerCase(),
      excludePath: excludePath || '',
      limit: limit || 15
    });
  },

  getCachedExerciseHistory(templateId, name, excludePath, limit) {
    const key = this._historyCacheKey(templateId, name, excludePath, limit);
    return this._exerciseHistoryCache.has(key) ? this._exerciseHistoryCache.get(key) : null;
  },

  _normalizeStrengthWeight(weight) {
    if (weight === '' || weight == null) return null;
    const n = Number(weight);
    if (Number.isNaN(n) || n === 0) return null;
    return n;
  },

  _normalizeStrengthHistorySet(set) {
    return {
      weightKg: this._normalizeStrengthWeight(set && set.weightKg),
      reps:
        set && set.reps != null && set.reps !== '' && !Number.isNaN(Number(set.reps))
          ? Number(set.reps)
          : null
    };
  },

  _base() {
    if (!storage._userId) return null;
    return `projects/${storage._projectId}/users/${storage._userId}/workout`;
  },

  normalizeTemplates(raw) {
    const out = {
      A: [],
      B: [],
      C: [],
      weekdayByPlan: { A: [], B: [], C: [] }
    };
    if (!raw || typeof raw !== 'object') return out;
    ['A', 'B', 'C'].forEach((k) => {
      const arr = Array.isArray(raw[k]) ? raw[k] : [];
      out[k] = arr
        .map((item, i) => {
          if (typeof item === 'string') {
            const name = item.trim();
            if (!name) return null;
            return { id: 't_' + k + '_' + i + '_' + generateId(), name };
          }
          const name = (item.name || '').trim();
          if (!name) return null;
          return {
            id: item.id && String(item.id).length ? item.id : 't_' + k + '_' + generateId(),
            name
          };
        })
        .filter(Boolean);
    });
    const wbp = raw.weekdayByPlan;
    if (wbp && typeof wbp === 'object') {
      ['A', 'B', 'C'].forEach((k) => {
        const arr = Array.isArray(wbp[k]) ? wbp[k] : [];
        out.weekdayByPlan[k] = [
          ...new Set(
            arr
              .map((n) => parseInt(n, 10))
              .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 6)
          )
        ].sort((a, b) => a - b);
      });
    }
    return out;
  },

  splitDatePath(isoDate) {
    const parts = (isoDate || '').split('-');
    const y = parts[0] || '1970';
    const m = parts[1] || '01';
    const d = parts[2] || '01';
    return { y, m, d, path: `${y}/${m}/${d}` };
  },

  async getTemplates() {
    const base = this._base();
    if (this._firebaseCanRead()) {
      try {
        const { ref, get } = await this._dbApi();
        const snap = await get(ref(window.firebase.db, `${base}/workoutDay`));
        if (snap.exists()) return this.normalizeTemplates(snap.val());
      } catch (e) {
        console.error('workoutStore.getTemplates', e);
      }
    }
    const raw = localStorage.getItem(this.LS_DAY);
    return this.normalizeTemplates(raw ? JSON.parse(raw) : {});
  },

  async saveTemplates(templates) {
    const norm = this.normalizeTemplates(templates);
    const base = this._base();
    if (this._firebaseCanRead()) {
      try {
        const { ref, set } = await this._dbApi();
        await set(ref(window.firebase.db, `${base}/workoutDay`), norm);
      } catch (e) {
        console.error('workoutStore.saveTemplates', e);
      }
    }
    localStorage.setItem(this.LS_DAY, JSON.stringify(norm));
    return norm;
  },

  async getSession(isoDate) {
    const { y, m, d, path } = this.splitDatePath(isoDate);
    if (this._sessionCache.has(path)) return this._sessionCache.get(path);
    const base = this._base();
    if (this._firebaseCanRead()) {
      try {
        const { ref, get } = await this._dbApi();
        const snap = await get(ref(window.firebase.db, `${base}/${y}/${m}/${d}`));
        if (snap.exists()) return this._cacheSession(path, snap.val());
      } catch (e) {
        console.error('workoutStore.getSession', e);
      }
    }
    const raw = localStorage.getItem(this.sessionLsKey(path));
    return this._cacheSession(path, raw ? JSON.parse(raw) : null);
  },

  /**
   * True if the session has at least one strength set with reps &gt; 0 or cardio with minutes &gt; 0.
   */
  _sessionPayloadHasWork(sessionData) {
    if (!sessionData || !Array.isArray(sessionData.exercises)) return false;
    for (const ex of sessionData.exercises) {
      const sets = ex.sets || [];
      const name = (ex.name || '').trim().toLowerCase();
      const isCardio = name === 'cardio';
      for (const s of sets) {
        if (isCardio) {
          const min = s.minutes != null && s.minutes !== '' ? Number(s.minutes) : NaN;
          if (!Number.isNaN(min) && min > 0) return true;
        } else {
          const reps = s.reps != null && s.reps !== '' ? Number(s.reps) : NaN;
          if (!Number.isNaN(reps) && reps > 0) return true;
        }
      }
    }
    return false;
  },

  sessionRecordHasWork(raw) {
    if (!raw || typeof raw !== 'object') return false;
    return this._sessionPayloadHasWork({ dayPlan: raw.dayPlan, exercises: raw.exercises });
  },

  async deleteSession(isoDate) {
    const { y, m, d, path } = this.splitDatePath(isoDate);
    const base = this._base();
    if (this._firebaseCanRead()) {
      try {
        const { ref, remove } = await this._dbApi();
        await remove(ref(window.firebase.db, `${base}/${y}/${m}/${d}`));
      } catch (e) {
        console.error('workoutStore.deleteSession', e);
      }
    }
    try {
      localStorage.removeItem(this.sessionLsKey(path));
    } catch (e) {
      console.error('workoutStore.deleteSession ls', e);
    }
    this._rememberListedSession(path, null);
    this._clearDerivedCaches();
    this._updateLocalRecentPaths((list) => list.filter((p) => p !== path));
    if (!this._firebaseCanRead()) return;
    try {
      await this._transactRecentPaths((list) => list.filter((p) => p !== path));
    } catch (e) {
      console.error('workoutStore.deleteSession meta', e);
    }
  },

  async saveSession(isoDate, sessionData) {
    if (!this._sessionPayloadHasWork(sessionData)) {
      await this.deleteSession(isoDate);
      return;
    }
    const { y, m, d, path } = this.splitDatePath(isoDate);
    const payload = {
      ...sessionData,
      dateISO: isoDate,
      lastUpdated: new Date().toISOString()
    };
    const base = this._base();
    if (this._firebaseCanRead()) {
      try {
        const { ref, set } = await this._dbApi();
        await set(ref(window.firebase.db, `${base}/${y}/${m}/${d}`), payload);
      } catch (e) {
        console.error('workoutStore.saveSession', e);
      }
    }
    localStorage.setItem(this.sessionLsKey(path), JSON.stringify(payload));
    this._rememberListedSession(path, payload);
    this._clearDerivedCaches();
    await this._pushRecentPath(path);
  },

  /**
   * Keep the derived recent-path index in sync.
   * Local storage is updated for offline use only. The remote list is merged
   * with a transaction and is never replaced by a local or cached copy.
   * Sign-in calls clearLocalData(), which used to leave that copy empty and
   * then set() it over months of paths.
   */
  async _pushRecentPath(path) {
    const cap = this.RECENT_PATHS_CAP;
    const merge = (list) => [path, ...list.filter((p) => p !== path)].slice(0, cap);
    this._updateLocalRecentPaths(merge);
    if (!this._firebaseCanRead()) return;
    try {
      await this._transactRecentPaths(merge);
    } catch (e) {
      console.error('workoutStore._pushRecentPath', e);
    }
  },

  async getRecentSessionPaths(limit) {
    const cap = typeof limit === 'number' ? limit : this.RECENT_PATHS_CAP;
    if (this._recentSessionPathsFromRemote && Array.isArray(this._recentSessionPathsCache) && this._firebaseCanRead()) {
      return this._recentSessionPathsCache.slice(0, cap);
    }
    if (this._firebaseCanRead()) {
      try {
        const { ref, get } = await this._dbApi();
        const snap = await get(ref(window.firebase.db, `${this._base()}/_meta/recentSessionPaths`));
        const list = snap.exists() ? this._coerceRecentPathList(snap.val()) : [];
        this._recentSessionPathsCache = list.slice();
        this._recentSessionPathsFromRemote = true;
        return list.slice(0, cap);
      } catch (e) {
        console.error('workoutStore.getRecentSessionPaths', e);
      }
    }
    // Do not cache a local/empty fallback. The next read after Firebase is
    // ready must hit the server instead of reusing [].
    const meta = this._readMetaLocal();
    return this._coerceRecentPathList(meta.recentSessionPaths).slice(0, cap);
  },

  async loadSessionByPath(path) {
    const [y, m, d] = path.split('/');
    if (!y || !m || !d) return null;
    if (this._sessionCache.has(path)) return this._sessionCache.get(path);
    const base = this._base();
    if (this._firebaseCanRead()) {
      try {
        const { ref, get } = await this._dbApi();
        const snap = await get(ref(window.firebase.db, `${base}/${y}/${m}/${d}`));
        if (snap.exists()) return this._cacheSession(path, snap.val());
      } catch (e) {
        console.error('workoutStore.loadSessionByPath', e);
      }
    }
    const raw = localStorage.getItem(this.sessionLsKey(path));
    return this._cacheSession(path, raw ? JSON.parse(raw) : null);
  },

  async preloadRecentSessions(limit) {
    const paths = await this.listAllSessionPaths();
    const slice = typeof limit === 'number' ? paths.slice(0, limit) : paths;
    await Promise.all(slice.map((path) => this.loadSessionByPath(path)));
    return slice;
  },

  async getPreferredWeightUnit() {
    const meta = this._readMetaLocal();
    const localUnit = meta.preferredWeightUnit === 'lbs' ? 'lbs' : meta.preferredWeightUnit === 'kg' ? 'kg' : null;
    const base = this._base();
    if (this._firebaseCanRead()) {
      try {
        const { ref, get } = await this._dbApi();
        const snap = await get(ref(window.firebase.db, `${base}/_meta/preferredWeightUnit`));
        if (snap.exists()) {
          const remoteUnit = snap.val() === 'lbs' ? 'lbs' : 'kg';
          this._writeMetaLocal({ preferredWeightUnit: remoteUnit });
          return remoteUnit;
        }
      } catch (e) {
        console.error('workoutStore.getPreferredWeightUnit', e);
      }
    }
    return localUnit || 'kg';
  },

  async savePreferredWeightUnit(unit) {
    const normalized = unit === 'lbs' ? 'lbs' : 'kg';
    const base = this._base();
    if (this._firebaseCanRead()) {
      try {
        const { ref, set } = await this._dbApi();
        await set(ref(window.firebase.db, `${base}/_meta/preferredWeightUnit`), normalized);
      } catch (e) {
        console.error('workoutStore.savePreferredWeightUnit', e);
      }
    }
    this._writeMetaLocal({ preferredWeightUnit: normalized });
    return normalized;
  },

  /**
   * @param {string} excludePath — YYYY/MM/DD of current session (skip same day)
   */
  async getExerciseHistory(templateId, name, excludePath, limit) {
    const cap = limit || 15;
    const cacheKey = this._historyCacheKey(templateId, name, excludePath, cap);
    if (this._exerciseHistoryCache.has(cacheKey)) {
      return this._exerciseHistoryCache.get(cacheKey);
    }
    const paths = await this.listAllSessionPaths();
    const history = [];
    const nameKey = (name || '').trim().toLowerCase();
    const candidatePaths = paths.filter((p) => p !== excludePath);

    for (const p of candidatePaths) {
      const session = await this.loadSessionByPath(p);
      if (!session || !Array.isArray(session.exercises)) continue;
      for (const ex of session.exercises) {
        let match = false;
        if (templateId) {
          match = ex.templateId === templateId;
        } else {
          match = !!ex.oneOff && (ex.name || '').trim().toLowerCase() === nameKey;
        }
        if (!match) continue;
        const sets = Array.isArray(ex.sets) ? ex.sets : [];
        if (!sets.length) continue;
        const isCardio = nameKey === 'cardio';
        if (isCardio) {
          const normalizedSets = sets.map((set) => ({
            minutes:
              set && set.minutes != null && set.minutes !== '' && !Number.isNaN(Number(set.minutes))
                ? Number(set.minutes)
                : null,
            cardioActivity:
              set && set.cardioActivity != null && String(set.cardioActivity).trim() !== ''
                ? String(set.cardioActivity).trim()
                : ''
          }));
          const last = normalizedSets[normalizedSets.length - 1];
          const minutes = last.minutes != null ? last.minutes : '—';
          const act = last.cardioActivity || '—';
          history.push({
            datePath: p,
            kind: 'cardio',
            summary: `${minutes} min`,
            detail: act,
            sets: normalizedSets
          });
        } else {
          const normalizedSets = sets.map((set) => this._normalizeStrengthHistorySet(set));
          const weightKeys = new Set(
            normalizedSets.map((set) => (set.weightKg == null ? 'bw' : String(set.weightKg)))
          );
          history.push({
            datePath: p,
            kind: 'strength',
            sets: normalizedSets,
            repsDisplay: normalizedSets.map((set) => String(set.reps != null ? set.reps : '—')).join('-'),
            hasWeightChanges: weightKeys.size > 1
          });
        }
        break;
      }
      if (history.length >= cap) break;
    }
    const pathToTime = (p) => {
      const parts = (p || '').split('/');
      const y = parseInt(parts[0], 10);
      const mo = parseInt(parts[1], 10);
      const da = parseInt(parts[2], 10);
      if (Number.isNaN(y) || Number.isNaN(mo) || Number.isNaN(da)) return 0;
      return new Date(y, mo - 1, da).getTime();
    };
    history.sort((a, b) => pathToTime(b.datePath) - pathToTime(a.datePath));
    this._exerciseHistoryCache.set(cacheKey, history);
    return history;
  },

  /**
   * Paths under workout/ that are sessions: YYYY/MM/DD, oldest first.
   * Walks the session tree (and local session keys). Does not trust recentSessionPaths.
   */
  async collectAllSessionPaths() {
    const paths = await this.listAllSessionPaths();
    return paths.slice().sort();
  },

  /**
   * One-off repair for the derived index at `_meta/recentSessionPaths`.
   *
   * View Progress and exercise history read the YYYY/MM/DD session nodes, so
   * history shows up without running this. Call it only if you want that index
   * rewritten from the tree (newest first). It is not run on startup.
   *
   * From the browser console, while signed in to the account you mean to repair:
   *
   *   await workoutStore.rebuildRecentSessionPaths()
   *
   * Do not point this at production unless you intend to replace that one meta node.
   *
   * @returns {Promise<string[]>} paths written
   */
  async rebuildRecentSessionPaths() {
    if (!this._firebaseCanRead()) {
      throw new Error('rebuildRecentSessionPaths: sign in and wait for Firebase before running this.');
    }
    this._indexCache = null;
    this._indexInflight = null;
    const paths = await this.listAllSessionPaths();
    const { ref, set } = await this._dbApi();
    await set(ref(window.firebase.db, `${this._base()}/_meta/recentSessionPaths`), paths);
    this._recentSessionPathsCache = paths.slice();
    this._recentSessionPathsFromRemote = true;
    this._updateLocalRecentPaths(() => paths.slice());
    return paths.slice();
  },

  _normalizeExportSet(ex, s) {
    const nameCardio = (ex.name || '').trim().toLowerCase() === 'cardio';
    const hasCardioFields =
      (s && s.minutes != null && s.minutes !== '') ||
      (s && s.cardioActivity != null && String(s.cardioActivity).trim() !== '');
    if (nameCardio || hasCardioFields) {
      return {
        type: 'cardio',
        minutes: s.minutes != null && s.minutes !== '' ? Number(s.minutes) : null,
        activity: s.cardioActivity != null ? String(s.cardioActivity).trim() : null
      };
    }
    return {
      type: 'strength',
      weightKg: s.weightKg != null && s.weightKg !== '' ? Number(s.weightKg) : null,
      reps: s.reps != null && s.reps !== '' ? Number(s.reps) : null
    };
  },

  /**
   * Full JSON export for backup: all known sessions, by date, with strength vs cardio sets.
   */
  async exportAllWorkoutSessionsJson() {
    const pathList = await this.collectAllSessionPaths();
    const sessionsByDate = [];
    for (const path of pathList) {
      const raw = await this.loadSessionByPath(path);
      if (!raw || typeof raw !== 'object') continue;
      const parts = path.split('/');
      const y = parts[0];
      const m = parts[1];
      const d = parts[2];
      const dateISO =
        raw.dateISO && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateISO)
          ? raw.dateISO
          : `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      sessionsByDate.push({
        date: dateISO,
        datePath: path,
        dayPlan: raw.dayPlan != null ? raw.dayPlan : null,
        lastUpdated: raw.lastUpdated != null ? raw.lastUpdated : null,
        exercises: Array.isArray(raw.exercises)
          ? raw.exercises.map((ex) => ({
              name: ex.name || 'Exercise',
              oneOff: !!ex.oneOff,
              templateId: ex.templateId != null ? ex.templateId : null,
              sets: Array.isArray(ex.sets) ? ex.sets.map((set) => this._normalizeExportSet(ex, set)) : []
            }))
          : []
      });
    }
    return {
      exportVersion: 1,
      exportedAt: new Date().toISOString(),
      source: 'daily-planner-workout-tracker',
      userId: storage._userId || null,
      sessionCount: sessionsByDate.length,
      sessionsByDate
    };
  }
};

// ============================================================================
// DATA MODEL
// ============================================================================

/**
 * Get empty planner state
 */
function getEmptyPlan() {
  return {
    topThree: [],
    todos: [],
    schedule: {
      '06:00': '', '07:00': '', '08:00': '', '09:00': '', '10:00': '', '11:00': '',
      '12:00': '', '13:00': '', '14:00': '', '15:00': '', '16:00': '', '17:00': '',
      '18:00': '', '19:00': '', '20:00': '', '21:00': '', '22:00': '', '23:00': ''
    },
    notes: '',
    meals: {
      breakfast: '',
      lunch: '',
      dinner: ''
    },
    water: 0,
    // Habits: each habit has { id, title, description, color, repeat, reminder, goal, frequency, days, createdAt, completions }
    habits: []
  };
}

/**
 * Current planner state
 */
let currentPlan = getEmptyPlan();
let currentDate = new Date();

// ============================================================================
// PLANNER MANAGER
// ============================================================================

class PlannerManager {
  constructor() {
    this.saveDebounced = debounce(this.savePlan.bind(this), 300);
  }

  /**
   * Load planner for specific date
   */
  async loadPlan(dateStr) {
    try {
      const currentPage = getCurrentPage();
      if (currentPage === 'workoutTracker') {
        currentPlan = getEmptyPlan();
        return;
      }
      // When user is logged in, load from Firebase only (no localStorage fallback)
      const data = storage._firebaseReady && storage._userId 
        ? await storage.getFromFirebase(dateStr, currentPage)
        : await storage.get(dateStr, currentPage);
      currentPlan = data || getEmptyPlan();

      // Normalize older/newer data shapes: ensure `habits` and `todos` are arrays
      if (!Array.isArray(currentPlan.habits)) {
        // If there is an older habitCompletion map, we can't reconstruct habit text here,
        // so default to an empty array. This prevents runtime errors when rendering.
        currentPlan.habits = [];
      }
      
      // Ensure todos is always an array
      if (!Array.isArray(currentPlan.todos)) {
        currentPlan.todos = [];
      }
      
      // Ensure topThree is always an array
      if (!Array.isArray(currentPlan.topThree)) {
        currentPlan.topThree = [];
      }
      
      // Ensure schedule is always an object
      if (!currentPlan.schedule || typeof currentPlan.schedule !== 'object') {
        currentPlan.schedule = {
          '06:00': '', '07:00': '', '08:00': '', '09:00': '', '10:00': '', '11:00': '',
          '12:00': '', '13:00': '', '14:00': '', '15:00': '', '16:00': '', '17:00': '',
          '18:00': '', '19:00': '', '20:00': '', '21:00': '', '22:00': '', '23:00': ''
        };
      }
      this.renderAll();
      announceStatus(`Loaded plan for ${dateStr}`);
    } catch (error) {
      console.error('Error loading plan:', error);
      currentPlan = getEmptyPlan();
      this.renderAll();
    }
  }

  /**
   * Save current plan
   */
  async savePlan() {
    const currentPage = getCurrentPage();
    if (currentPage === 'workoutTracker') return;
    const dateStr = formatDate(currentDate);
    await storage.set(dateStr, currentPlan, currentPage);
    console.log(`Plan saved for ${dateStr} to ${currentPage}`);
  }

  /**
   * Trigger save with debouncing
   */
  triggerSave() {
    this.saveDebounced();
  }

  /**
   * Clear all data for the current date
   */
  clearAllData() {
    // Show confirmation dialog
    const confirmed = confirm(
      'Are you sure you want to clear all data for this date?\n\n' +
      'This will remove:\n' +
      '• All Top 3 priorities\n' +
      '• All To-Do items\n' +
      '• All Schedule entries\n' +
      '• All Notes\n' +
      '• All Meal plans\n' +
      '• Water intake tracking\n\n' +
      'This action cannot be undone.'
    );
    
    if (confirmed) {
      // Reset to empty plan
      currentPlan = getEmptyPlan();
      
      // Re-render all sections
      this.renderAll();
      
      // Save the empty state
      this.triggerSave();
      
      // Announce to screen reader
      announceStatus('All data cleared for this date');
      
      console.log('All data cleared for', formatDate(currentDate));
    }
  }

  /**
   * Render all sections
   */
  renderAll() {
    this.renderTopThree();
    this.renderTodos();
    this.renderSchedule();
    this.renderNotes();
    this.renderMeals();
    this.renderWater();
    this.renderHabits();
  }

  // ========================================================================
  // TOP 3 SECTION
  // ========================================================================

  renderTopThree() {
    const container = document.querySelector('.top-three-list');
    if (!container) return;
    container.innerHTML = '';

    for (let i = 0; i < 3; i++) {
      const item = currentPlan.topThree[i] || { id: generateId(), text: '', done: false };
      currentPlan.topThree[i] = item;

      const li = document.createElement('li');
      li.className = `top-three-item ${item.done ? 'done' : ''}`;
      li.innerHTML = `
        <input type="checkbox" class="top-three-checkbox" ${item.done ? 'checked' : ''} 
               data-id="${item.id}" aria-label="Complete task">
        <textarea class="top-three-input" rows="1" data-id="${item.id}" 
                  placeholder="Priority ${i + 1}...">${item.text}</textarea>
      `;

      container.appendChild(li);
    }

    // Initialize auto-resize for all top-three textareas
    const topThreeTextareas = container.querySelectorAll('.top-three-input');
    topThreeTextareas.forEach(textarea => {
      this.autoResizeTextarea(textarea);
    });

    this.bindTopThreeEvents();
  }

  bindTopThreeEvents() {
    const checkboxes = document.querySelectorAll('.top-three-checkbox');
    const inputs = document.querySelectorAll('.top-three-input');

    checkboxes.forEach(checkbox => {
      checkbox.addEventListener('change', (e) => {
        const id = e.target.dataset.id;
        const item = currentPlan.topThree.find(item => item.id === id);
        if (item) {
          item.done = e.target.checked;
          
          // Toggle the done class on the list item
          const listItem = e.target.closest('.top-three-item');
          if (listItem) {
            listItem.classList.toggle('done', item.done);
          }
          
          this.triggerSave();
          announceStatus(item.done ? 'Task completed' : 'Task uncompleted');
        }
      });
    });

    inputs.forEach(input => {
      input.addEventListener('input', (e) => {
        const id = e.target.dataset.id;
        const item = currentPlan.topThree.find(item => item.id === id);
        if (item) {
          item.text = e.target.value;
          this.triggerSave();
        }
        // Auto-resize textarea
        this.autoResizeTextarea(e.target);
      });

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.target.blur();
        }
      });
    });
  }

  autoResizeTextarea(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = textarea.scrollHeight + 'px';
  }

  // ========================================================================
  // TODO SECTION
  // ========================================================================

  renderTodos() {
    const container = document.querySelector('.todo-list');
    const emptyState = document.getElementById('todo-empty-state');
    if (!container || !emptyState) {
      console.warn('Todo elements not found');
      return;
    }

    container.innerHTML = '';

    if (currentPlan.todos.length === 0) {
      emptyState.classList.remove('hidden');
      return;
    }

    emptyState.classList.add('hidden');

    // Sort by order
    const sortedTodos = [...currentPlan.todos].sort((a, b) => (a.order || 0) - (b.order || 0));

    sortedTodos.forEach(todo => {
      const li = document.createElement('li');
      li.className = `todo-item ${todo.done ? 'done' : ''}`;
      li.draggable = true;
      li.dataset.id = todo.id;
      li.innerHTML = `
        <input type="checkbox" class="todo-checkbox" ${todo.done ? 'checked' : ''} 
               aria-label="Complete task">
        <textarea class="todo-text" rows="1">${todo.text}</textarea>
        <button type="button" class="todo-delete" aria-label="Delete task">×</button>
      `;

      container.appendChild(li);
    });

    // Initialize auto-resize for all todo textareas
    const todoTextareas = container.querySelectorAll('.todo-text');
    todoTextareas.forEach(textarea => {
      this.autoResizeTextarea(textarea);
    });
  }

  bindTodoEvents() {
    const container = document.querySelector('.todo-list');
    const addBtn = document.getElementById('add-todo-btn');
    const addInput = document.getElementById('todo-input');

    // Check if elements exist
    if (!addBtn || !addInput) {
      console.error('Todo elements not found');
      return;
    }

    // Add new todo
    const addTodo = () => {
      const text = addInput.value.trim();
      
      if (!text) {
        return;
      }

      const todo = {
        id: generateId(),
        text: text,
        done: false,
        order: currentPlan.todos.length
      };

      currentPlan.todos.push(todo);
      addInput.value = '';
      this.renderTodos();
      this.triggerSave();
      announceStatus('Task added');
    };

    // Add event listeners (only once)
    addBtn.addEventListener('click', addTodo);
    addInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addTodo();
      }
    });

    // Todo item events
    container.addEventListener('change', (e) => {
      if (e.target.classList.contains('todo-checkbox')) {
        const item = e.target.closest('.todo-item');
        const id = item.dataset.id;
        const todo = currentPlan.todos.find(t => t.id === id);
        if (todo) {
          todo.done = e.target.checked;
          item.classList.toggle('done', todo.done);
          this.triggerSave();
          announceStatus(todo.done ? 'Task completed' : 'Task uncompleted');
        }
      }
    });

    container.addEventListener('input', (e) => {
      if (e.target.classList.contains('todo-text')) {
        const item = e.target.closest('.todo-item');
        const id = item.dataset.id;
        const todo = currentPlan.todos.find(t => t.id === id);
        if (todo) {
          todo.text = e.target.value;
          this.triggerSave();
          
          // Auto-resize textarea
          this.autoResizeTextarea(e.target);
        }
      }
    });

    container.addEventListener('keydown', (e) => {
      if (e.target.classList.contains('todo-text')) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.target.blur();
        }
      }
    });

    container.addEventListener('click', (e) => {
      if (e.target.classList.contains('todo-delete')) {
        const item = e.target.closest('.todo-item');
        const id = item.dataset.id;
        currentPlan.todos = currentPlan.todos.filter(t => t.id !== id);
        this.renderTodos();
        this.triggerSave();
        announceStatus('Task deleted');
      }
    });

    // Drag and drop
    container.addEventListener('dragstart', (e) => {
      if (e.target.classList.contains('todo-item')) {
        e.target.style.opacity = '0.5';
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/html', e.target.outerHTML);
      }
    });

    container.addEventListener('dragend', (e) => {
      if (e.target.classList.contains('todo-item')) {
        e.target.style.opacity = '';
      }
    });

    container.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    });

    container.addEventListener('drop', (e) => {
      e.preventDefault();
      const draggedId = e.dataTransfer.getData('text/html').match(/data-id="([^"]+)"/)?.[1];
      const target = e.target.closest('.todo-item');
      
      if (draggedId && target && draggedId !== target.dataset.id) {
        const draggedIndex = currentPlan.todos.findIndex(t => t.id === draggedId);
        const targetIndex = currentPlan.todos.findIndex(t => t.id === target.dataset.id);
        
        if (draggedIndex !== -1 && targetIndex !== -1) {
          const draggedTodo = currentPlan.todos.splice(draggedIndex, 1)[0];
          currentPlan.todos.splice(targetIndex, 0, draggedTodo);
          
          // Update order values
          currentPlan.todos.forEach((todo, index) => {
            todo.order = index;
          });
          
          this.renderTodos();
          this.triggerSave();
        }
      }
    });
  }

  // ========================================================================
  // SCHEDULE SECTION
  // ========================================================================

  renderSchedule() {
    const container = document.querySelector('.schedule-container');
    if (!container) return;
    container.innerHTML = '';

    Object.entries(currentPlan.schedule).forEach(([time, content]) => {
      const div = document.createElement('div');
      div.className = 'schedule-item';
      div.innerHTML = `
        <div class="schedule-time">${time}</div>
        <input type="text" class="schedule-input" value="${content}" 
               placeholder="Add event..." data-time="${time}">
      `;

      container.appendChild(div);
    });

    this.bindScheduleEvents();
  }

  bindScheduleEvents() {
    const inputs = document.querySelectorAll('.schedule-input');
    inputs.forEach(input => {
      input.addEventListener('input', (e) => {
        const time = e.target.dataset.time;
        currentPlan.schedule[time] = e.target.value;
        this.triggerSave();
      });
    });
  }

  // ========================================================================
  // NOTES SECTION
  // ========================================================================

  renderNotes() {
    const textarea = document.getElementById('notes-textarea');
    if (!textarea) return;
    textarea.value = currentPlan.notes;
  }

  bindNotesEvents() {
    const textarea = document.getElementById('notes-textarea');
    if (!textarea) return;
    textarea.addEventListener('input', (e) => {
      currentPlan.notes = e.target.value;
      this.triggerSave();
    });
  }

  // ========================================================================
  // MEALS SECTION
  // ========================================================================

  renderMeals() {
    const breakfast = document.getElementById('breakfast-input');
    const lunch = document.getElementById('lunch-input');
    const dinner = document.getElementById('dinner-input');

    if (breakfast) breakfast.value = currentPlan.meals.breakfast;
    if (lunch) lunch.value = currentPlan.meals.lunch;
    if (dinner) dinner.value = currentPlan.meals.dinner;
  }

  bindMealsEvents() {
    const inputs = document.querySelectorAll('.meal-input');
    if (!inputs || inputs.length === 0) return;
    inputs.forEach(input => {
      input.addEventListener('input', (e) => {
        const meal = e.target.id.replace('-input', '');
        currentPlan.meals[meal] = e.target.value;
        this.triggerSave();
      });
    });
  }

  // ========================================================================
  // WATER SECTION
  // ========================================================================

  renderWater() {
    const container = document.querySelector('.water-dots');
    const count = document.getElementById('water-count');
    if (!container || !count) return;

    container.innerHTML = '';

    for (let i = 0; i < 8; i++) {
      const button = document.createElement('button');
      button.className = `water-dot ${i < currentPlan.water ? 'filled' : ''}`;
      button.type = 'button';
      button.dataset.index = i;
      button.setAttribute('aria-label', `Water intake ${i + 1} of 8`);

      container.appendChild(button);
    }

    count.textContent = `${currentPlan.water}/8`;
  }

  bindWaterEvents() {
    const container = document.querySelector('.water-dots');
    if (!container) return;
    container.addEventListener('click', (e) => {
      if (e.target.classList.contains('water-dot')) {
        const index = parseInt(e.target.dataset.index);

        // Toggle water intake
        if (e.target.classList.contains('filled')) {
          // Unfill this dot and all after it
          currentPlan.water = index;
        } else {
          // Fill up to this dot
          currentPlan.water = index + 1;
        }

        this.renderWater();
        this.triggerSave();
        announceStatus(`Water intake: ${currentPlan.water}/8`);
      }
    });
  }

  // ========================================================================
  // HABITS SECTION
  // ========================================================================


  renderHabits() {
    const container = document.querySelector('.habits-list');
    if (!container) return;

    container.innerHTML = '';

    if (currentPlan.habits && currentPlan.habits.length > 0) {
      const today = new Date();
      const currentDay = today.getDay(); // 0 = Sunday, 1 = Monday, etc.
      
      // Filter habits that should appear today
      const todaysHabits = currentPlan.habits.filter(habit => {
        // If no days specified (old habits), show every day
        if (!habit.days || habit.days.length === 0) {
          return true;
        }
        // Check if current day is in the habit's selected days
        return habit.days.includes(currentDay);
      });

      if (todaysHabits.length > 0) {
        todaysHabits.forEach(habit => {
          const li = document.createElement('li');
          li.className = 'habit-item';
          li.dataset.id = habit.id;
          
          li.innerHTML = `
            <span class="habit-text">${habit.title}</span>
            <div class="habit-actions">
              <button type="button" class="habit-action-btn no" data-action="no" aria-label="Mark as not done">✕</button>
              <button type="button" class="habit-action-btn skip" data-action="skip" aria-label="Skip for today">—</button>
              <button type="button" class="habit-action-btn yes" data-action="yes" aria-label="Mark as done">✓</button>
            </div>
          `;
          
          container.appendChild(li);
        });
      } else {
        container.innerHTML = '<li class="empty-state">No habits scheduled for today. Click + to add a new habit!</li>';
      }
    } else {
      container.innerHTML = '<li class="empty-state">No habits yet. Click + to add your first habit!</li>';
    }

    this.updateCompletionStatus();
  }

  updateCompletionStatus() {
    const completionCount = document.getElementById('completion-count');
    if (completionCount && currentPlan.habits) {
      const today = new Date();
      const currentDay = today.getDay();
      
      // Only count habits that are scheduled for today
      const todaysHabits = currentPlan.habits.filter(habit => {
        if (!habit.days || habit.days.length === 0) {
          return true;
        }
        return habit.days.includes(currentDay);
      });
      
      const completedToday = todaysHabits.filter(habit => 
        habit.completions && habit.completions[this.getTodayString()] === 'completed'
      ).length;
      
      completionCount.textContent = `${completedToday} completed`;
    }
  }

  getTodayString() {
    return formatDate(new Date());
  }

  bindHabitsEvents() {
    const container = document.querySelector('.habits-list');
    const addBtn = document.getElementById('add-habit-btn');
    const modal = document.getElementById('habit-modal');
    const closeBtn = document.querySelector('.habit-modal-close');
    const form = document.querySelector('.habit-form');

    if (container) {
      container.addEventListener('click', (e) => {
        if (e.target.classList.contains('habit-action-btn')) {
          const habitItem = e.target.closest('.habit-item');
          const habitId = habitItem.dataset.id;
          const action = e.target.dataset.action;
          
          this.handleHabitAction(habitId, action);
        }
      });
    }

    // Clear any existing event listeners and bind new ones
    if (addBtn) {
      // Remove any existing listeners by cloning the element
      const newAddBtn = addBtn.cloneNode(true);
      addBtn.parentNode.replaceChild(newAddBtn, addBtn);
      
      newAddBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (modal) {
          modal.style.display = 'flex';
        }
      });
    }

    if (closeBtn && modal) {
      closeBtn.addEventListener('click', () => {
        modal.style.display = 'none';
      });
    }

    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) {
          modal.style.display = 'none';
        }
      });
    }

    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.createHabit();
      });
    }

    // Tab switching
    const tabs = document.querySelectorAll('.habit-tab');
    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        // Handle tab switching logic here
      });
    });

    // Day button toggling in modal
    const dayButtons = document.querySelectorAll('.day-btn');
    dayButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        btn.classList.toggle('active');
      });
    });

    // Frequency button switching
    const freqButtons = document.querySelectorAll('.freq-btn');
    freqButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        freqButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });
  }

  handleHabitAction(habitId, action) {
    const habit = currentPlan.habits.find(h => h.id === habitId);
    if (!habit) return;

    const today = this.getTodayString();
    if (!habit.completions) habit.completions = {};

    if (action === 'yes') {
      habit.completions[today] = 'completed';
    } else if (action === 'no') {
      habit.completions[today] = 'not_done';
    } else if (action === 'skip') {
      habit.completions[today] = 'skipped';
    }

    this.triggerSave();
    this.updateCompletionStatus();
    announceStatus(`Habit ${action === 'yes' ? 'completed' : action === 'no' ? 'marked as not done' : 'skipped'}`);
  }

  createHabit() {
    const title = document.getElementById('habit-title').value.trim();
    const description = document.getElementById('habit-description').value.trim();
    const color = document.getElementById('habit-color').value;
    const repeat = document.getElementById('habit-repeat').checked;
    const reminder = document.getElementById('habit-reminder').checked;
    const goal = document.getElementById('habit-goal').checked;

    if (!title) {
      announceStatus('Please enter a habit title');
      return;
    }

    // Get selected days
    const selectedDays = [];
    const dayButtons = document.querySelectorAll('.day-btn.active');
    dayButtons.forEach(btn => {
      selectedDays.push(parseInt(btn.dataset.day));
    });

    // Get selected frequency
    const activeFreqBtn = document.querySelector('.freq-btn.active');
    const frequency = activeFreqBtn ? activeFreqBtn.dataset.freq : 'daily';

    const habit = {
      id: generateId(),
      title: title,
      description: description,
      color: color,
      repeat: repeat,
      reminder: reminder,
      goal: goal,
      frequency: frequency,
      days: selectedDays,
      createdAt: new Date().toISOString(),
      completions: {}
    };

    // Ensure habits array exists
    if (!currentPlan.habits) {
      currentPlan.habits = [];
    }
    
    currentPlan.habits.push(habit);
    
    console.log('Created habit:', habit);
    console.log('All habits:', currentPlan.habits);

    this.triggerSave();
    this.renderHabits();
    
    // Close modal and reset form
    document.getElementById('habit-modal').style.display = 'none';
    document.querySelector('.habit-form').reset();
    
    announceStatus('Habit created successfully');
  }



}

// ============================================================================
// DATE MANAGEMENT
// ============================================================================

class DateManager {
  constructor(planner) {
    this.planner = planner;
    this.datePicker = document.getElementById('date-picker');
    this.weekdayBtns = document.querySelectorAll('.weekday-btn');
    
    // Only initialize if we're on a page that has the calendar elements
    if (this.datePicker && this.weekdayBtns.length > 0) {
      this.init();
    } else {
      console.log('[DateManager] Calendar elements not found - skipping initialization');
    }
  }

  init() {
    // Set initial date
    this.datePicker.value = formatDate(currentDate);
    this.updateWeekdayButtons();
    
    // Bind events
    this.datePicker.addEventListener('change', (e) => {
      // Parse the date picker value as local date to avoid timezone issues
      const dateValue = e.target.value; // This is in YYYY-MM-DD format
      const [year, month, day] = dateValue.split('-').map(Number);
      const selectedDate = new Date(year, month - 1, day); // month is 0-indexed
      
      currentDate = selectedDate;
      this.updateWeekdayButtons();
      
      // Load plan for the selected date using the original date string
      this.planner.loadPlan(dateValue);
      
      // Announce the date change for accessibility
      announceStatus(`Loading plan for ${dateValue}`);
      
      console.log('Date changed to:', dateValue);
    });

    this.weekdayBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const day = parseInt(e.target.dataset.day);
        this.goToWeekday(day);
      });
    });
  }

  updateWeekdayButtons() {
    if (!this.weekdayBtns || this.weekdayBtns.length === 0) return;
    
    const currentWeekday = getWeekday(currentDate);
    
    this.weekdayBtns.forEach(btn => {
      const day = parseInt(btn.dataset.day);
      btn.classList.toggle('active', day === currentWeekday);
    });
  }

  goToWeekday(targetDay) {
    if (!this.datePicker) return;
    
    const currentWeekday = getWeekday(currentDate);
    const diff = targetDay - currentWeekday;
    
    currentDate.setDate(currentDate.getDate() + diff);
    const dateString = formatDate(currentDate);
    this.datePicker.value = dateString;
    this.updateWeekdayButtons();
    
    // Load plan for the selected weekday
    this.planner.loadPlan(dateString);
    
    // Announce the date change for accessibility
    announceStatus(`Loading plan for ${dateString}`);
    
    console.log('Weekday changed to:', dateString);
  }
}

// ============================================================================
// THEME MANAGEMENT
// ============================================================================

class ThemeManager {
  constructor() {
    this.currentTheme = localStorage.getItem('theme') || 'dark';
    this.init();
  }

  init() {
    // Set initial theme
    this.setTheme(this.currentTheme);
    
    // Bind theme toggle events
    document.addEventListener('click', (e) => {
      if (e.target.closest('#theme-toggle')) {
        this.toggleTheme();
      }
    });
  }

  setTheme(theme) {
    this.currentTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
    
    // Update theme toggle button text
    const themeToggle = document.getElementById('theme-toggle');
    if (themeToggle) {
      const icon = themeToggle.querySelector('.theme-icon');
      const text = themeToggle.querySelector('.theme-text');
      
      if (theme === 'light') {
        icon.textContent = '☀️';
        text.textContent = 'Light Mode';
      } else {
        icon.textContent = '🌙';
        text.textContent = 'Dark Mode';
      }
    }
  }

  toggleTheme() {
    const newTheme = this.currentTheme === 'dark' ? 'light' : 'dark';
    this.setTheme(newTheme);
    announceStatus(`Switched to ${newTheme} mode`);
  }
}

// ============================================================================
// INITIALIZATION
// ============================================================================

// Global app instance
let plannerApp = null;
let themeManager = null;

// Initialize the app when DOM is loaded
document.addEventListener('DOMContentLoaded', async () => {
  console.log('[planner] DOMContentLoaded — starting init');
  try {
    // Create theme manager
    themeManager = new ThemeManager();
    
    // Initialize authentication event handlers
    initializeAuthHandlers();
    
    // Initialize user info dropdown
    initializeUserInfoDropdown();
    
    // Create planner manager
    const planner = new PlannerManager();
    
    // Create date manager
    const dateManager = new DateManager(planner);
    
    // Bind all events (each in its own try/catch so one failure doesn't stop init)
    try { planner.bindNotesEvents(); } catch (err) { console.warn('bindNotesEvents failed', err); }
    try { planner.bindMealsEvents(); } catch (err) { console.warn('bindMealsEvents failed', err); }
    try { planner.bindWaterEvents(); } catch (err) { console.warn('bindWaterEvents failed', err); }
    try { planner.bindTodoEvents(); } catch (err) { console.warn('bindTodoEvents failed', err); }

    // Bind habits (habit-builder page) separately
    try { planner.bindHabitsEvents(); } catch (err) { console.warn('bindHabitsEvents failed', err); }
    try { planner.renderHabits(); } catch (err) { console.warn('renderHabits failed', err); }
    
    // Bind clear all buttons only on the planner (index) page
    // Determine current page filename ('' or 'index.html' considered planner)
    const pageName = window.location.pathname.split('/').pop();
    const isPlannerPage = (!pageName || pageName === 'index.html' || pageName === 'index.htm');

    const clearBtnMobile = document.getElementById('clear-all-btn-mobile');
    const clearBtnDesktop = document.getElementById('clear-all-btn-desktop');

    if (isPlannerPage) {
      if (clearBtnMobile) {
        clearBtnMobile.style.display = '';
        clearBtnMobile.addEventListener('click', () => planner.clearAllData());
      }
      if (clearBtnDesktop) {
        clearBtnDesktop.style.display = '';
        clearBtnDesktop.addEventListener('click', () => planner.clearAllData());
      }
    } else {
      // Hide clear-all controls on non-planner pages to avoid confusion
      const els = document.querySelectorAll('.clear-all-btn');
      els.forEach(el => {
        el.style.display = 'none';
      });
    }
    
    // Bind back to top button
    const backToTopBtn = document.getElementById('back-to-top-btn');
    if (backToTopBtn) {
      backToTopBtn.addEventListener('click', () => {
        window.scrollTo({
          top: 0,
          behavior: 'smooth'
        });
        announceStatus('Scrolled to top');
      });
      
      // Show/hide button based on scroll position
      const toggleBackToTopButton = () => {
        const scrollPosition = window.scrollY;
        const windowHeight = window.innerHeight;
        const documentHeight = document.documentElement.scrollHeight;
        
        // Show button when scrolled down more than 300px or near bottom
        const shouldShow = scrollPosition > 300 || 
                          (scrollPosition + windowHeight) >= (documentHeight - 100);
        
        if (shouldShow) {
          backToTopBtn.classList.add('visible');
        } else {
          backToTopBtn.classList.remove('visible');
        }
      };
      
      // Check on scroll
      window.addEventListener('scroll', toggleBackToTopButton);
      
      // Check on initial load
      toggleBackToTopButton();
    }
    
    // Load today's plan
    await planner.loadPlan(formatDate(currentDate));
    
    // Make planner globally accessible for debugging
    window.planner = planner;
    window.currentPlan = () => currentPlan;
    window.currentDate = () => currentDate;
    window.plannerApp = planner;
    window.storage = storage;
    window.getEmptyPlan = getEmptyPlan;
    window.PlannerManager = PlannerManager;
    window.DateManager = DateManager;
    window.formatDate = formatDate;
    
    // Store app instance for Firebase initialization
    plannerApp = planner;
    
    console.log('Daily Planner initialized successfully');
    console.log('[planner] init complete');
    // Close nav when clicking outside the panel (backdrop area)
    document.addEventListener('click', (e) => {
      const root = document.documentElement;
      const header = document.querySelector('.header');
      const nav = document.querySelector('.app-nav');
      const toggle = document.getElementById('nav-toggle');
      if (!nav) return;

      // If nav is open via root or header class
      const open = root.classList.contains('nav-open') || (header && header.classList.contains('nav-open'));
      if (!open) return;

      // If click is inside the nav or on the toggle, do nothing
      if (e.target.closest && (e.target.closest('.app-nav') || e.target.closest('#nav-toggle'))) return;

      // Otherwise close the nav
      if (header) header.classList.remove('nav-open');
      root.classList.remove('nav-open');
      if (toggle) toggle.setAttribute('aria-expanded', 'false');
    });
    
  } catch (error) {
    console.error('Error initializing planner:', error);
    announceStatus('Error loading planner');
    // show an on-page banner to help debugging if init fails
    try {
      const b = document.createElement('div');
      b.style.position = 'fixed';
      b.style.left = '0';
      b.style.right = '0';
      b.style.top = '0';
      b.style.background = 'rgba(200,30,30,0.9)';
      b.style.color = '#fff';
      b.style.padding = '10px';
      b.style.zIndex = 9999;
      b.textContent = 'Error initializing planner — see console for details';
      document.body.appendChild(b);
    } catch (err) { /* ignore */ }
  }
});

// Firebase initialization handler
window.initWithFirebase = async function(userId) {
  try {
    console.log('Initializing Firebase integration for user:', userId);
    
    // Initialize storage with Firebase
    storage.initFirebase(userId, 'daily-planner');
    
    // Initialize or update user info
    await storage.initializeUserInfo(userId);
    
    // Clear local data to ensure we load from Firebase
    storage.clearLocalData();
    
    // Load current plan from Firebase (or start fresh if no data exists)
    if (plannerApp) {
      await plannerApp.loadPlan(formatDate(currentDate));
    }
    
    announceStatus('Connected to cloud storage');
    console.log('Firebase integration complete');
    
  } catch (error) {
    console.error('Error initializing Firebase:', error);
    announceStatus('Using local storage only');
  }
};

// ============================================================================
// FIREBASE INTEGRATION COMPLETE
// ============================================================================

// ============================================================================
// AUTHENTICATION HANDLERS
// ============================================================================

/**
 * Initialize user info dropdown
 */
function initializeUserInfoDropdown() {
  const userEmail = document.getElementById('user-email');
  const mobileUserEmail = document.getElementById('mobile-user-email');
  const userInfoDropdown = document.getElementById('user-info-dropdown');
  const saveUserInfoBtn = document.getElementById('save-user-info-btn');
  const dropdownLogoutBtn = document.getElementById('dropdown-logout-btn');
  const deleteAccountBtn = document.getElementById('delete-account-btn');
  
  // Mobile user info menu elements
  const userInfoMenu = document.getElementById('user-info-menu');
  const userInfoMenuBackdrop = document.getElementById('user-info-menu-backdrop');
  const userInfoCloseBtn = document.getElementById('user-info-close-btn');
  const menuSaveBtn = document.getElementById('menu-save-btn');
  const menuLogoutBtn = document.getElementById('menu-logout-btn');
  const menuDeleteBtn = document.getElementById('menu-delete-btn');
  
  if (!userEmail || !userInfoDropdown) return;
  
  
  let isDropdownOpen = false;
  
  // Toggle dropdown when clicking on email (desktop)
  userEmail.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleDropdown();
  });
  
  // Open user info menu when clicking on mobile user email
  if (mobileUserEmail && userInfoMenu) {
    mobileUserEmail.addEventListener('click', (e) => {
      e.stopPropagation();
      
      // Close the right side navigation menu if it's open
      if (window.closeMobileMenu) {
        window.closeMobileMenu();
      }
      
      openUserInfoMenu();
    });
  }
  
  // Close dropdown when clicking outside
  document.addEventListener('click', (e) => {
    if (!userInfoDropdown.contains(e.target) && !userEmail.contains(e.target) && !(mobileUserEmail && mobileUserEmail.contains(e.target))) {
      closeDropdown();
    }
  });
  
  // Save user info
  if (saveUserInfoBtn) {
    saveUserInfoBtn.addEventListener('click', async () => {
      await saveUserInfo();
    });
  }
  
  // Logout from dropdown
  if (dropdownLogoutBtn) {
    dropdownLogoutBtn.addEventListener('click', async () => {
      await logoutUser();
    });
  }
  
  // Delete account
  if (deleteAccountBtn) {
    deleteAccountBtn.addEventListener('click', async () => {
      await deleteUserAccount();
    });
  }
  
  // User info menu event handlers
  if (userInfoCloseBtn) {
    userInfoCloseBtn.addEventListener('click', () => {
      closeUserInfoMenu();
    });
  }
  
  if (userInfoMenuBackdrop) {
    userInfoMenuBackdrop.addEventListener('click', () => {
      closeUserInfoMenu();
    });
  }
  
  if (menuSaveBtn) {
    menuSaveBtn.addEventListener('click', async () => {
      await saveUserInfoFromMenu();
    });
  }
  
  if (menuLogoutBtn) {
    menuLogoutBtn.addEventListener('click', async () => {
      await logoutUserFromMenu();
    });
  }
  
  if (menuDeleteBtn) {
    menuDeleteBtn.addEventListener('click', async () => {
      await deleteUserAccountFromMenu();
    });
  }
  
  // Close user info menu on escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && userInfoMenu && userInfoMenu.classList.contains('open')) {
      closeUserInfoMenu();
    }
  });
  
  function toggleDropdown() {
    if (isDropdownOpen) {
      closeDropdown();
    } else {
      openDropdown();
    }
  }
  
  function openDropdown() {
    userInfoDropdown.style.display = 'block';
    isDropdownOpen = true;
    
    // Check if user is authenticated
    const user = window.firebase?.auth?.currentUser;
    if (user) {
      loadUserInfoToDropdown();
    } else {
      // User is not authenticated, show sign-in/sign-up content
      updateAccountInfoForSignedOutUser();
    }
  }
  
  function closeDropdown() {
    userInfoDropdown.style.display = 'none';
    isDropdownOpen = false;
  }
  
  // Update account info section for signed out users (accessible from script.js)
  window.updateAccountInfoForSignedOutUser = function() {
    if (userInfoDropdown) {
      // Replace the account info content with sign-in/sign-up options
      const header = userInfoDropdown.querySelector('.user-info-header h3');
      const content = userInfoDropdown.querySelector('.user-info-content');
      const actions = userInfoDropdown.querySelector('.user-info-actions');
      
      if (header) header.textContent = 'Sign In / Sign Up';
      if (content) {
        content.innerHTML = `
          <div class="auth-options">
            <p>Please sign in to access your account information and sync your data across devices.</p>
            <div class="auth-buttons">
              <button type="button" id="dropdown-signin-btn" class="dropdown-signin-btn">Sign In</button>
              <button type="button" id="dropdown-signup-btn" class="dropdown-signup-btn">Sign Up</button>
            </div>
          </div>
        `;
      }
      if (actions) actions.style.display = 'none';
    }
    
    // Add event listeners for the new buttons
    addAuthButtonListeners();
  };
  
  // Use the global closeMobileMenu function
  function closeMobileMenu() {
    if (window.closeMobileMenu) {
      window.closeMobileMenu();
    }
  }
  
  // Add event listeners for auth buttons in account info sections
  let authButtonListenersAdded = false;
  function addAuthButtonListeners() {
    // Only add listeners once to avoid duplicates
    if (authButtonListenersAdded) return;
    authButtonListenersAdded = true;
    
    // Use event delegation to handle dynamically created buttons
    document.addEventListener('click', (e) => {
      // Handle desktop dropdown buttons
      if (e.target && e.target.id === 'dropdown-signin-btn') {
        e.preventDefault();
        switchAuthTab('signin');
        showAuthModal();
      }
      
      if (e.target && e.target.id === 'dropdown-signup-btn') {
        e.preventDefault();
        switchAuthTab('signup');
        showAuthModal();
      }
      
      // Handle mobile menu buttons (close menu when clicked)
      if (e.target && e.target.id === 'menu-signin-btn') {
        e.preventDefault();
        closeMobileMenu(); // Close mobile menu first
        switchAuthTab('signin');
        showAuthModal();
      }
      
      if (e.target && e.target.id === 'menu-signup-btn') {
        e.preventDefault();
        closeMobileMenu(); // Close mobile menu first
        switchAuthTab('signup');
        showAuthModal();
      }
    });
  }
  
          async function loadUserInfoToDropdown() {
            try {
              const userInfo = await storage.getUserInfo();
              if (userInfo) {
                document.getElementById('dropdown-email').textContent = userInfo.email || 'N/A';
                document.getElementById('dropdown-display-name').value = userInfo.displayName || '';
                document.getElementById('dropdown-created').textContent = formatDateDisplay(userInfo.createdAt);
              }
            } catch (error) {
              console.error('Error loading user info to dropdown:', error);
            }
          }
  
  async function saveUserInfo() {
    try {
      const userInfo = await storage.getUserInfo();
      if (!userInfo) return;
      
      const displayName = document.getElementById('dropdown-display-name').value.trim();
      if (displayName && displayName !== userInfo.displayName) {
        userInfo.displayName = displayName;
        await storage.updateUserInfo(userInfo);
        
        // Update Firebase Auth profile
        if (window.firebase?.auth?.currentUser) {
          const { updateProfile } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js");
          await updateProfile(window.firebase.auth.currentUser, {
            displayName: displayName
          });
        }
        
        console.log('✅ Profile updated successfully');
        alert('Profile updated successfully!');
        
        // Refresh the page to close the account info window
        window.location.reload();
      }
    } catch (error) {
      console.error('Error saving user info:', error);
      alert('Error saving profile. Please try again.');
    }
  }
  
  async function logoutUser() {
    try {
      if (window.authFunctions?.signOut) {
        await window.authFunctions.signOut();
        
        // Clear local data to prevent data mixing between users
        storage.clearLocalData();
        
        // Reset to empty plan
        if (plannerApp) {
          currentPlan = getEmptyPlan();
          await plannerApp.render();
        }
        
        closeDropdown();
        
        // Refresh the page to ensure clean UI state
        window.location.reload();
      }
    } catch (error) {
      console.error('Error logging out:', error);
    }
  }
  
  async function deleteUserAccount() {
    const confirmed = confirm(
      'Are you sure you want to delete your account? This action cannot be undone and will permanently delete all your data.'
    );
    
    if (!confirmed) return;
    
    const doubleConfirmed = confirm(
      'This will permanently delete ALL your data including:\n' +
      '• All planner entries\n' +
      '• All habits and tracking data\n' +
      '• All expense records\n' +
      '• All work tasks and duties\n' +
      '• All account information\n\n' +
      'Are you absolutely sure?'
    );
    
    if (!doubleConfirmed) return;
    
    try {
      const user = window.firebase?.auth?.currentUser;
      if (!user) {
        alert('No user found. Please sign in again.');
        return;
      }
      
      // Show loading message
      const loadingMessage = 'Deleting account and all data... This may take a moment.';
      console.log(loadingMessage);
      
      // Delete all user data from Firebase Realtime Database
      const { ref, remove } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js");
      const userDataRef = ref(window.firebase.db, `projects/daily-planner/users/${user.uid}`);
      await remove(userDataRef);
      
      // Delete the user account from Firebase Auth
      await user.delete();
      
      // Close the user info menu
      closeUserInfoMenu();
      
      // Sign out the user
      if (window.authFunctions?.signOut) {
        await window.authFunctions.signOut();
      }
      
      alert('Account successfully deleted. You will be redirected to the sign-in page.');
      
      // Refresh the page to clear any remaining UI elements
      window.location.reload();
      
    } catch (error) {
      console.error('Error deleting account:', error);
      
      // Handle specific Firebase errors
      if (error.code === 'auth/requires-recent-login') {
        alert('For security reasons, you need to sign in again before deleting your account. Please sign out and sign back in, then try again.');
      } else if (error.code === 'auth/network-request-failed') {
        alert('Network error. Please check your internet connection and try again.');
      } else {
        alert(`Error deleting account: ${error.message}\n\nPlease try again or contact support if the problem persists.`);
      }
    }
  }
  
  function formatDateDisplay(dateString) {
    if (!dateString) return 'N/A';
    const date = new Date(dateString);
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString();
  }
  
  function formatProvider(provider) {
    const providers = {
      'google.com': 'Google',
      'password': 'Email/Password',
      'unknown': 'Unknown'
    };
    return providers[provider] || provider;
  }
  
  // User Info Menu Functions
  function openUserInfoMenu() {
    if (userInfoMenu && userInfoMenuBackdrop) {
      userInfoMenu.classList.add('open');
      userInfoMenuBackdrop.classList.add('show');
      loadUserInfoToMenu();
    }
  }
  
  function closeUserInfoMenu() {
    if (userInfoMenu && userInfoMenuBackdrop) {
      userInfoMenu.classList.remove('open');
      userInfoMenuBackdrop.classList.remove('show');
    }
  }

  // Make closeUserInfoMenu available globally
  window.closeUserInfoMenu = closeUserInfoMenu;
  
  async function loadUserInfoToMenu() {
    try {
      const userInfo = await storage.getUserInfo();
      if (userInfo) {
        document.getElementById('menu-email').textContent = userInfo.email || 'N/A';
        document.getElementById('menu-display-name').value = userInfo.displayName || '';
        document.getElementById('menu-created').textContent = formatDateDisplay(userInfo.createdAt);
      }
    } catch (error) {
      console.error('Error loading user info to menu:', error);
    }
  }
  
  async function saveUserInfoFromMenu() {
    try {
      const userInfo = await storage.getUserInfo();
      if (!userInfo) return;
      
      const displayName = document.getElementById('menu-display-name').value.trim();
      if (displayName && displayName !== userInfo.displayName) {
        userInfo.displayName = displayName;
        await storage.updateUserInfo(userInfo);
        
        // Update Firebase Auth profile
        if (window.firebase?.auth?.currentUser) {
          const { updateProfile } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js");
          await updateProfile(window.firebase.auth.currentUser, {
            displayName: displayName
          });
        }
        
        console.log('✅ Profile updated successfully');
        alert('Profile updated successfully!');
        
        // Refresh the page to close the account info window
        window.location.reload();
      }
    } catch (error) {
      console.error('Error saving user info:', error);
      alert('Error saving profile. Please try again.');
    }
  }
  
  async function logoutUserFromMenu() {
    try {
      if (window.authFunctions?.signOut) {
        await window.authFunctions.signOut();
        
        // Clear local data to prevent data mixing between users
        storage.clearLocalData();
        
        // Reset to empty plan
        if (plannerApp) {
          currentPlan = getEmptyPlan();
          await plannerApp.render();
        }
        
        closeUserInfoMenu();
        
        // Refresh the page to ensure clean UI state
        window.location.reload();
      }
    } catch (error) {
      console.error('Error logging out:', error);
    }
  }
  
  async function deleteUserAccountFromMenu() {
    const confirmed = confirm(
      'Are you sure you want to delete your account? This action cannot be undone and will permanently delete all your data.'
    );
    
    if (!confirmed) return;
    
    const doubleConfirmed = confirm(
      'This will permanently delete ALL your data including:\n' +
      '• All planner entries\n' +
      '• All habits and tracking data\n' +
      '• All expense records\n' +
      '• All work tasks and duties\n' +
      '• All account information\n\n' +
      'Are you absolutely sure?'
    );
    
    if (!doubleConfirmed) return;
    
    try {
      const user = window.firebase?.auth?.currentUser;
      if (!user) {
        alert('No user found. Please sign in again.');
        return;
      }
      
      // Show loading message
      const loadingMessage = 'Deleting account and all data... This may take a moment.';
      console.log(loadingMessage);
      
      // Delete all user data from Firebase Realtime Database
      const { ref, remove } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js");
      const userDataRef = ref(window.firebase.db, `projects/daily-planner/users/${user.uid}`);
      await remove(userDataRef);
      
      // Delete the user account from Firebase Auth
      await user.delete();
      
      // Close the user info menu
      closeUserInfoMenu();
      
      // Sign out the user
      if (window.authFunctions?.signOut) {
        await window.authFunctions.signOut();
      }
      
      alert('Account successfully deleted. You will be redirected to the sign-in page.');
      
      // Refresh the page to clear any remaining UI elements
      window.location.reload();
      
    } catch (error) {
      console.error('Error deleting account:', error);
      
      // Handle specific Firebase errors
      if (error.code === 'auth/requires-recent-login') {
        alert('For security reasons, you need to sign in again before deleting your account. Please sign out and sign back in, then try again.');
      } else if (error.code === 'auth/network-request-failed') {
        alert('Network error. Please check your internet connection and try again.');
      } else {
        alert(`Error deleting account: ${error.message}\n\nPlease try again or contact support if the problem persists.`);
      }
    }
  }
}

/**
 * Initialize authentication event handlers
 */
function initializeAuthHandlers() {
  // Sign in button
  const signInBtn = document.getElementById('sign-in-btn');
  if (signInBtn) {
    signInBtn.addEventListener('click', () => {
      showAuthModal();
    });
    
  }

  // Sign out button
  const signOutBtn = document.getElementById('sign-out-btn');
  if (signOutBtn) {
    signOutBtn.addEventListener('click', async () => {
      try {
        if (window.authFunctions) {
          await window.authFunctions.signOut();
          
          // Clear local data to prevent data mixing between users
          storage.clearLocalData();
          
          // Reset to empty plan
          if (plannerApp) {
            currentPlan = getEmptyPlan();
            await plannerApp.render();
          }
          
          announceStatus('Signed out successfully');
          
          // Refresh the page to ensure clean UI state
          window.location.reload();
        }
      } catch (error) {
        console.error('Sign out error:', error);
        announceStatus('Error signing out');
      }
    });
  }

  // Auth modal controls
  const authModal = document.getElementById('auth-modal');
  const authModalClose = document.querySelector('.auth-modal-close');
  
  if (authModalClose) {
    authModalClose.addEventListener('click', () => {
      hideAuthModal();
    });
  }

  if (authModal) {
    authModal.addEventListener('click', (e) => {
      if (e.target === authModal) {
        hideAuthModal();
      }
    });
  }

  // Auth tabs
  const authTabs = document.querySelectorAll('.auth-tab');
  authTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const tabType = tab.dataset.tab;
      switchAuthTab(tabType);
    });
  });

  // Auth forms
  const signinForm = document.getElementById('signin-form');
  const signupForm = document.getElementById('signup-form');
  
  if (signinForm) {
    signinForm.addEventListener('submit', handleSignIn);
  }
  
  if (signupForm) {
    signupForm.addEventListener('submit', handleSignUp);
  }

  // Google sign in button
  const googleSigninBtn = document.getElementById('google-signin-btn');
  if (googleSigninBtn) {
    googleSigninBtn.addEventListener('click', handleGoogleSignIn);
  }

  // Close modal on escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && authModal && authModal.style.display === 'flex') {
      hideAuthModal();
    }
  });
}

/**
 * Show authentication modal
 */
function showAuthModal() {
  const authModal = document.getElementById('auth-modal');
  if (authModal) {
    authModal.style.display = 'flex';
    // Focus on first input
    const firstInput = authModal.querySelector('input');
    if (firstInput) {
      setTimeout(() => firstInput.focus(), 100);
    }
  }
}

/**
 * Hide authentication modal
 */
function hideAuthModal() {
  const authModal = document.getElementById('auth-modal');
  if (authModal) {
    authModal.style.display = 'none';
    // Clear forms
    clearAuthForms();
  }
}

/**
 * Switch between sign in and sign up tabs
 */
function switchAuthTab(tabType) {
  const authTabs = document.querySelectorAll('.auth-tab');
  const signinForm = document.getElementById('signin-form');
  const signupForm = document.getElementById('signup-form');
  const modalTitle = document.querySelector('.auth-modal-header h3');

  // Update tab active states
  authTabs.forEach(tab => {
    tab.classList.toggle('active', tab.dataset.tab === tabType);
  });

  // Show/hide forms
  if (signinForm && signupForm) {
    if (tabType === 'signin') {
      signinForm.style.display = 'block';
      signupForm.style.display = 'none';
      if (modalTitle) modalTitle.textContent = 'Sign In';
    } else {
      signinForm.style.display = 'none';
      signupForm.style.display = 'block';
      if (modalTitle) modalTitle.textContent = 'Sign Up';
    }
  }

  // Clear any error messages
  clearAuthErrors();
}

/**
 * Handle sign in form submission
 */
async function handleSignIn(e) {
  e.preventDefault();
  
  const email = document.getElementById('signin-email').value;
  const password = document.getElementById('signin-password').value;
  const errorDiv = document.getElementById('signin-error');

  if (!email || !password) {
    showAuthError('Please fill in all fields', 'signin');
    return;
  }

  try {
    if (window.authFunctions) {
      await window.authFunctions.signIn(email, password);
      hideAuthModal();
      announceStatus('Signed in successfully');
    }
  } catch (error) {
    console.error('Sign in error:', error);
    const errorMessage = getAuthErrorMessage(error.code);
    showAuthError(errorMessage, 'signin');
  }
}

/**
 * Handle sign up form submission
 */
async function handleSignUp(e) {
  e.preventDefault();
  
  const email = document.getElementById('signup-email').value;
  const password = document.getElementById('signup-password').value;
  const confirmPassword = document.getElementById('signup-confirm').value;

  if (!email || !password || !confirmPassword) {
    showAuthError('Please fill in all fields', 'signup');
    return;
  }

  if (password !== confirmPassword) {
    showAuthError('Passwords do not match', 'signup');
    return;
  }

  if (password.length < 6) {
    showAuthError('Password must be at least 6 characters', 'signup');
    return;
  }

  try {
    if (window.authFunctions) {
      await window.authFunctions.signUp(email, password);
      hideAuthModal();
      announceStatus('Account created successfully');
    }
  } catch (error) {
    console.error('Sign up error:', error);
    const errorMessage = getAuthErrorMessage(error.code);
    showAuthError(errorMessage, 'signup');
  }
}

/**
 * Handle Google sign in
 */
async function handleGoogleSignIn() {
  try {
    if (window.authFunctions) {
      await window.authFunctions.signInWithGoogle();
      hideAuthModal();
      announceStatus('Signed in with Google');
    }
  } catch (error) {
    console.error('Google sign in error:', error);
    if (error.code === 'auth/popup-closed-by-user') {
      announceStatus('Sign in cancelled');
    } else {
      announceStatus('Error signing in with Google');
    }
  }
}

/**
 * Show authentication error message
 */
function showAuthError(message, formType) {
  const errorDiv = document.getElementById(`${formType}-error`);
  if (errorDiv) {
    errorDiv.textContent = message;
    errorDiv.style.display = 'block';
  }
}

/**
 * Clear authentication error messages
 */
function clearAuthErrors() {
  const errorDivs = document.querySelectorAll('.auth-error');
  errorDivs.forEach(div => {
    div.style.display = 'none';
    div.textContent = '';
  });
}

/**
 * Clear authentication forms
 */
function clearAuthForms() {
  const signinForm = document.getElementById('signin-form');
  const signupForm = document.getElementById('signup-form');
  
  if (signinForm) signinForm.reset();
  if (signupForm) signupForm.reset();
  clearAuthErrors();
}

/**
 * Get user-friendly error message from Firebase error code
 */
function getAuthErrorMessage(errorCode) {
  const errorMessages = {
    'auth/user-not-found': 'No account found with this email address',
    'auth/wrong-password': 'Incorrect password',
    'auth/email-already-in-use': 'An account with this email already exists',
    'auth/weak-password': 'Password should be at least 6 characters',
    'auth/invalid-email': 'Invalid email address',
    'auth/user-disabled': 'This account has been disabled',
    'auth/too-many-requests': 'Too many failed attempts. Please try again later',
    'auth/network-request-failed': 'Network error. Please check your connection',
    'auth/popup-closed-by-user': 'Sign in cancelled',
    'auth/cancelled-popup-request': 'Sign in cancelled'
  };
  
  return errorMessages[errorCode] || 'An error occurred. Please try again';
}

/*
Firebase integration is now complete and includes:

✅ Firebase App initialization with your project config
✅ Firestore database integration
✅ Full authentication system (email/password + Google)
✅ Hybrid storage (Firebase + localStorage fallback)
✅ Automatic data syncing
✅ Offline support with localStorage backup
✅ User-specific data storage
✅ Authentication UI with sign in/out functionality

The app now supports:
1. Email/password authentication
2. Google sign-in
3. User registration
4. Sign out functionality
5. Persistent user sessions
6. Data storage per authenticated user
7. Fallback to localStorage when offline

Authentication is fully integrated with the planner functionality.
*/
