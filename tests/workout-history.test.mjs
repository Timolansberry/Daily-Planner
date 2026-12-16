/**
 * Workout history reads the YYYY/MM/DD tree, and saving a session must not
 * replace `_meta/recentSessionPaths` with a local or empty copy.
 *
 * Run: node tests/workout-history.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptSource = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
const pageSource = fs.readFileSync(path.join(root, 'workout-tracker.js'), 'utf8');

function createMemoryStorage() {
  const mem = new Map();
  return {
    getItem(key) {
      return mem.has(key) ? mem.get(key) : null;
    },
    setItem(key, value) {
      mem.set(String(key), String(value));
    },
    removeItem(key) {
      mem.delete(key);
    },
    key(index) {
      return Array.from(mem.keys())[index] ?? null;
    },
    get length() {
      return mem.size;
    },
    clear() {
      mem.clear();
    }
  };
}

function createMockDb(initial) {
  const data = structuredClone(initial);
  const calls = { set: [], transaction: [], get: [] };

  function read(nodePath) {
    const parts = nodePath.split('/').filter(Boolean);
    let cur = data;
    for (const part of parts) {
      if (cur == null || typeof cur !== 'object') return null;
      cur = cur[part];
    }
    return cur === undefined ? null : cur;
  }

  function write(nodePath, value) {
    const parts = nodePath.split('/').filter(Boolean);
    let cur = data;
    for (let i = 0; i < parts.length - 1; i++) {
      if (cur[parts[i]] == null || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    const last = parts[parts.length - 1];
    if (value === null) delete cur[last];
    else cur[last] = value;
  }

  const api = {
    ref(_db, nodePath) {
      return { _path: nodePath };
    },
    async get(ref) {
      calls.get.push(ref._path);
      const val = read(ref._path);
      const exists = val !== null && val !== undefined;
      return {
        exists: () => exists,
        val: () => (exists ? structuredClone(val) : null)
      };
    },
    async set(ref, value) {
      calls.set.push(ref._path);
      write(ref._path, structuredClone(value));
    },
    async remove(ref) {
      write(ref._path, null);
    },
    async runTransaction(ref, update) {
      calls.transaction.push(ref._path);
      const serverBefore = read(ref._path);
      // Match the client SDK: the first callback can see null when the
      // location is not cached, then the client retries with the server value.
      let next = update(null);
      if (serverBefore !== null && serverBefore !== undefined) {
        next = update(structuredClone(serverBefore));
      }
      if (next === undefined) return { committed: false };
      write(ref._path, structuredClone(next));
      return { committed: true, snapshot: { val: () => structuredClone(next) } };
    }
  };

  return { api, calls, read, write };
}

function loadStore() {
  const listeners = { document: {}, window: {} };
  const localStorage = createMemoryStorage();
  const document = {
    addEventListener(type, fn) {
      (listeners.document[type] ||= []).push(fn);
    },
    removeEventListener() {},
    getElementById() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement() {
      return { style: {}, setAttribute() {}, appendChild() {} };
    },
    body: { style: {}, appendChild() {} },
    documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } }
  };
  const window = {
    location: { pathname: '/workout-tracker.html' },
    document,
    localStorage,
    console,
    addEventListener(type, fn) {
      (listeners.window[type] ||= []).push(fn);
    },
    removeEventListener() {},
    dispatchEvent(event) {
      (listeners.window[event.type] || []).forEach((fn) => fn(event));
      return true;
    },
    setTimeout,
    clearTimeout
  };
  window.window = window;

  const context = vm.createContext({
    window,
    document,
    localStorage,
    console,
    setTimeout,
    clearTimeout,
    URL,
    Map,
    Set,
    Date,
    JSON,
    Math,
    Number,
    String,
    Object,
    Array,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    confirm: () => true,
    alert: () => {},
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        Object.assign(this, init || {});
      }
    }
  });
  vm.runInContext(scriptSource, context, { filename: 'script.js' });
  return { window, localStorage, listeners, context };
}

function workoutRoot(tree) {
  return {
    projects: {
      'daily-planner': {
        users: {
          'user-1': {
            workout: tree
          }
        }
      }
    }
  };
}

function session(iso, templateId, reps = 8) {
  return {
    dateISO: iso,
    dayPlan: 'A',
    lastUpdated: iso + 'T12:00:00.000Z',
    exercises: [
      {
        name: 'Horizontal Bicep Curls',
        oneOff: false,
        templateId,
        sets: [
          { weightKg: 8, reps },
          { weightKg: 8, reps }
        ]
      }
    ]
  };
}

function putSession(tree, iso, value, monthKey, dayKey) {
  const [y, m, d] = iso.split('-');
  tree[y] ||= {};
  tree[y][monthKey || m] ||= {};
  tree[y][monthKey || m][dayKey || d] = value;
}

function connect(env, tree) {
  const mock = createMockDb(workoutRoot(tree));
  const ws = env.window.workoutStore;
  env.window.firebase = { db: { mock: true } };
  env.window.storage.initFirebase('user-1', 'daily-planner');
  ws._dbApiOverride = async () => mock.api;
  ws.resetMemoryCaches();
  return { ws, mock };
}

function recentPath(mock) {
  return mock.read('projects/daily-planner/users/user-1/workout/_meta/recentSessionPaths');
}

function list(value) {
  return Array.from(value, (item) => (item && typeof item === 'object' ? { ...item } : item));
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('session tree is the history source when the recent index is a single day', async () => {
  const tree = { _meta: { recentSessionPaths: ['2026/12/15'] }, workoutDay: { A: [] } };
  for (let i = 0; i < 110; i++) {
    const day = String((i % 28) + 1).padStart(2, '0');
    const month = String(Math.floor(i / 28) + 1).padStart(2, '0');
    const iso = `2026-${month}-${day}`;
    putSession(tree, iso, session(iso, i < 40 ? 'curl' : 'press', 9));
  }
  // Unpadded keys still become canonical YYYY/MM/DD paths.
  putSession(tree, '2026-07-09', session('2026-07-09', 'curl', 9), '7', '9');

  const env = loadStore();
  const { ws } = connect(env, tree);
  const paths = list(await ws.listAllSessionPaths());
  assert.equal(paths.length, 111);
  assert.equal(paths[0], '2026/07/09');
  assert.ok(paths.includes('2026/01/01'));
  assert.equal(paths.includes('2026/12/15'), false);

  const history = list(await ws.getExerciseHistory('curl', 'Horizontal Bicep Curls', '2026/04/26', 500));
  assert.ok(history.length > 1, `expected curl history beyond the corrupt index, got ${history.length}`);
  assert.ok(history.some((row) => row.datePath === '2026/07/09'));
  assert.ok(history.some((row) => row.datePath === '2026/01/01'));
  assert.ok(history.every((row) => row.datePath !== '2026/04/26'));

  const exported = list(await ws.collectAllSessionPaths());
  assert.deepEqual(exported, paths.slice().sort());
  assert.equal(exported[0] < exported[exported.length - 1], true);
});

test('saving merges the recent index and does not replace it with an empty local list', async () => {
  const existing = ['2026/04/06', '2026/05/01', '2026/06/02', '2026/11/30'];
  const tree = {
    _meta: { recentSessionPaths: existing.slice() },
    workoutDay: { A: [] }
  };
  existing.forEach((p) => {
    const [y, m, d] = p.split('/');
    putSession(tree, `${y}-${m}-${d}`, session(`${y}-${m}-${d}`, 'curl'));
  });

  const env = loadStore();
  env.window.storage._firebaseReady = false;
  env.window.storage._userId = 'user-1';
  env.window.storage._projectId = 'daily-planner';
  const mock = createMockDb(workoutRoot(tree));
  const ws = env.window.workoutStore;
  env.window.firebase = { db: { mock: true } };
  ws._dbApiOverride = async () => mock.api;

  const beforeReady = list(await ws.getRecentSessionPaths(80));
  assert.deepEqual(beforeReady, []);
  assert.equal(ws._recentSessionPathsFromRemote, false);

  env.window.storage._firebaseReady = true;
  const afterReady = list(await ws.getRecentSessionPaths(80));
  assert.deepEqual(afterReady, existing);

  ws.resetMemoryCaches();
  await ws.getRecentSessionPaths(80);
  env.localStorage.clear();
  ws.resetMemoryCaches();
  await ws.getRecentSessionPaths(80);

  await ws.saveSession('2026-12-15', session('2026-12-15', 'curl'));

  const indexWrites = mock.calls.set.filter((p) => p.endsWith('/_meta/recentSessionPaths'));
  assert.deepEqual(indexWrites, [], 'save must not set() the recent-path index');
  assert.ok(mock.calls.transaction.some((p) => p.endsWith('/_meta/recentSessionPaths')));
  const stored = list(recentPath(mock));
  assert.equal(stored[0], '2026/12/15');
  existing.forEach((p) => assert.ok(stored.includes(p), `dropped ${p}`));

  const paths = list(await ws.listAllSessionPaths());
  assert.ok(paths.includes('2026/04/06'));
  assert.ok(paths.includes('2026/12/15'));
});

test('a numeric-key recent index is merged instead of discarded', async () => {
  const tree = {
    _meta: { recentSessionPaths: { 0: '2026/04/06', 1: '2026/05/01' } }
  };
  putSession(tree, '2026-04-06', session('2026-04-06', 'curl'));
  putSession(tree, '2026-05-01', session('2026-05-01', 'curl'));
  const env = loadStore();
  const { ws, mock } = connect(env, tree);
  await ws.saveSession('2026-06-02', session('2026-06-02', 'curl'));
  const stored = list(recentPath(mock));
  assert.ok(stored.includes('2026/04/06'));
  assert.ok(stored.includes('2026/05/01'));
  assert.equal(stored[0], '2026/06/02');
});

test('save while Firebase is not ready does not write remote metadata', async () => {
  const tree = { _meta: { recentSessionPaths: ['2026/04/06', '2026/05/01'] } };
  const env = loadStore();
  const { ws, mock } = connect(env, tree);
  env.window.storage._firebaseReady = false;
  await ws.saveSession('2026-12-15', session('2026-12-15', 'curl'));
  assert.deepEqual(mock.calls.set, []);
  assert.deepEqual(mock.calls.transaction, []);
  assert.deepEqual(list(recentPath(mock)), ['2026/04/06', '2026/05/01']);
  const localRaw = env.localStorage.getItem('workoutLocal:session:2026/12/15');
  assert.ok(localRaw && localRaw.includes('2026-12-15'));
});

test('delete removes one path from the index with a transaction', async () => {
  const tree = { _meta: { recentSessionPaths: ['2026/12/15', '2026/04/06'] } };
  putSession(tree, '2026-12-15', session('2026-12-15', 'curl'));
  putSession(tree, '2026-04-06', session('2026-04-06', 'curl'));
  const env = loadStore();
  const { ws, mock } = connect(env, tree);
  await ws.deleteSession('2026-12-15');
  assert.deepEqual(
    mock.calls.set.filter((p) => p.endsWith('/recentSessionPaths')),
    []
  );
  const stored = list(recentPath(mock));
  assert.deepEqual(stored, ['2026/04/06']);
  const paths = list(await ws.listAllSessionPaths());
  assert.equal(paths.includes('2026/12/15'), false);
  assert.ok(paths.includes('2026/04/06'));
});

test('rebuildRecentSessionPaths rewrites the index from the tree and is not run by a read', async () => {
  const tree = { _meta: { recentSessionPaths: ['2026/12/15'] }, workoutDay: { A: [{ id: 'curl', name: 'Curl' }] } };
  putSession(tree, '2026-04-06', session('2026-04-06', 'curl'));
  putSession(tree, '2026-08-01', session('2026-08-01', 'curl'));
  putSession(tree, '2026-12-15', session('2026-12-15', 'curl'));
  const env = loadStore();
  const { ws, mock } = connect(env, tree);
  const listed = list(await ws.listAllSessionPaths());
  assert.deepEqual(listed, ['2026/12/15', '2026/08/01', '2026/04/06']);
  assert.deepEqual(list(recentPath(mock)), ['2026/12/15']);
  assert.equal(mock.calls.set.some((p) => p.endsWith('/recentSessionPaths')), false);

  const written = list(await ws.rebuildRecentSessionPaths());
  assert.deepEqual(written, ['2026/12/15', '2026/08/01', '2026/04/06']);
  assert.deepEqual(list(recentPath(mock)), written);
});

test('real export: a one-day index cannot hide the 110 session nodes', async () => {
  const exportPath = '/home/ubuntu/.cursor/projects/workspace/uploads/workout-sessions-export-2026-12-16_42cc.json';
  if (!fs.existsSync(exportPath)) {
    console.log('skip real export (file not in this environment)');
    return;
  }
  const data = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  assert.equal(data.sessionCount, 110);
  const tree = {
    _meta: { recentSessionPaths: ['2026/12/15'] },
    workoutDay: { A: [], B: [], C: [] }
  };
  const templateCounts = new Map();
  for (const row of data.sessionsByDate) {
    const [y, m, d] = row.date.split('-');
    tree[y] ||= {};
    tree[y][m] ||= {};
    tree[y][m][d] = {
      dateISO: row.date,
      dayPlan: row.dayPlan,
      lastUpdated: row.lastUpdated,
      exercises: (row.exercises || []).map((ex) => {
        if (ex.templateId) templateCounts.set(ex.templateId, (templateCounts.get(ex.templateId) || 0) + 1);
        return {
          name: ex.name,
          oneOff: !!ex.oneOff,
          templateId: ex.templateId,
          sets: (ex.sets || []).map((set) =>
            set.type === 'cardio'
              ? { minutes: set.minutes, cardioActivity: set.activity || '' }
              : { weightKg: set.weightKg, reps: set.reps }
          )
        };
      })
    };
  }
  const env = loadStore();
  const { ws, mock } = connect(env, tree);
  const paths = list(await ws.listAllSessionPaths());
  assert.equal(paths.length, 110);
  assert.equal(paths[0], '2026/12/15');
  assert.equal(paths[paths.length - 1], '2026/04/06');
  assert.equal(mock.calls.set.length, 0);

  const repeated = [...templateCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  assert.ok(repeated[1] > 5, 'expected a template logged many times');
  const history = list(await ws.getExerciseHistory(repeated[0], 'Exercise', '2026/12/15', 500));
  assert.ok(history.length >= Math.min(repeated[1] - 1, 20));
  assert.ok(history.some((row) => row.datePath < '2026/12/01'));

  const exported = await ws.exportAllWorkoutSessionsJson();
  assert.equal(exported.sessionCount, 110);
  assert.equal(exported.sessionsByDate[0].date, '2026-04-06');
  assert.equal(exported.sessionsByDate[109].date, '2026-12-15');
});

function makeEl() {
  const el = {
    style: { display: 'none' },
    hidden: true,
    textContent: '',
    innerHTML: '',
    className: '',
    disabled: false,
    attributes: {},
    listeners: {},
    classList: {
      add() {},
      remove() {},
      toggle() {
        return false;
      },
      contains() {
        return false;
      }
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name];
    },
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    },
    click() {
      (this.listeners.click || []).forEach((fn) => fn({ target: el, preventDefault() {} }));
    },
    focus() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    }
  };
  return el;
}

test('a session saved while the tree read is in flight stays visible', async () => {
  const tree = { _meta: { recentSessionPaths: ['2026/04/06'] } };
  putSession(tree, '2026-04-06', session('2026-04-06', 'curl'));
  const env = loadStore();
  const mock = createMockDb(workoutRoot(tree));
  let release;
  let snapshotted;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const seen = new Promise((resolve) => {
    snapshotted = resolve;
  });
  const originalGet = mock.api.get;
  mock.api.get = async (ref) => {
    if (String(ref._path).endsWith('/workout')) {
      const snap = await originalGet(ref);
      snapshotted();
      await gate;
      return snap;
    }
    return originalGet(ref);
  };
  const ws = env.window.workoutStore;
  env.window.firebase = { db: { mock: true } };
  env.window.storage.initFirebase('user-1', 'daily-planner');
  ws._dbApiOverride = async () => mock.api;

  const listed = ws.listAllSessionPaths();
  await seen;
  await ws.saveSession('2026-12-15', session('2026-12-15', 'curl'));
  release();
  const paths = list(await listed);
  assert.ok(paths.includes('2026/04/06'));
  assert.ok(paths.includes('2026/12/15'));
  const again = list(await ws.listAllSessionPaths());
  assert.ok(again.includes('2026/12/15'));
  const today = await ws.loadSessionByPath('2026/12/15');
  assert.equal(today.dateISO, '2026-12-15');
});

test('View Progress lists the full tree and load more reveals older sessions', async () => {
  const tree = { _meta: { recentSessionPaths: ['2026/02/09'] }, workoutDay: { A: [] } };
  const dates = [];
  for (let i = 0; i < 40; i++) {
    const dt = new Date(2026, 0, 1 + i);
    const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    dates.push(iso);
    putSession(tree, iso, session(iso, 'curl', 10));
  }
  putSession(tree, '2026-03-01', {
    dateISO: '2026-03-01',
    dayPlan: 'B',
    exercises: [{ name: 'Empty', templateId: 'empty', oneOff: false, sets: [{ weightKg: 10, reps: 0 }] }]
  });

  const listeners = { document: {} };
  const els = {};
  function el(id) {
    if (!els[id]) els[id] = makeEl();
    return els[id];
  }
  [
    'view-progress-btn',
    'view-progress-list',
    'view-progress-more',
    'view-progress-count',
    'view-progress-modal',
    'view-progress-close',
    'view-progress-backdrop',
    'view-progress-export-btn'
  ].forEach(el);

  const localStorage = createMemoryStorage();
  const document = {
    addEventListener(type, fn) {
      (listeners.document[type] ||= []).push(fn);
    },
    removeEventListener() {},
    getElementById(id) {
      return els[id] || null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement() {
      return makeEl();
    },
    body: { style: {}, appendChild() {} },
    documentElement: {
      classList: { add() {}, remove() {}, toggle() { return false; }, contains() { return false; } }
    }
  };
  const window = {
    location: { pathname: '/workout-tracker.html' },
    document,
    localStorage,
    console,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
    setTimeout,
    clearTimeout,
    requestAnimationFrame(fn) {
      return setTimeout(fn, 0);
    }
  };
  window.window = window;
  const context = vm.createContext({
    window,
    document,
    localStorage,
    console,
    setTimeout,
    clearTimeout,
    URL,
    Map,
    Set,
    Date,
    JSON,
    Math,
    Number,
    String,
    Object,
    Array,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    confirm: () => true,
    alert: () => {},
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        Object.assign(this, init || {});
      }
    }
  });
  vm.runInContext(scriptSource, context, { filename: 'script.js' });
  const mock = createMockDb(workoutRoot(tree));
  window.firebase = { db: { mock: true } };
  window.storage.initFirebase('user-1', 'daily-planner');
  window.workoutStore._dbApiOverride = async () => mock.api;
  vm.runInContext(pageSource, context, { filename: 'workout-tracker.js' });
  const init = listeners.document.DOMContentLoaded.find((fn) => fn.name === 'initWorkoutTrackerPage');
  assert.ok(init, 'workout page init did not register');
  init();

  els['view-progress-btn'].click();
  for (let i = 0; i < 20 && !els['view-progress-list'].innerHTML.includes('2026/02/09'); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  const firstHtml = els['view-progress-list'].innerHTML;
  assert.ok(firstHtml.includes('data-session-path="2026/02/09"'), firstHtml.slice(0, 200));
  assert.equal(firstHtml.includes('data-session-path="2026/01/01"'), false);
  assert.equal(firstHtml.includes('2026/03/01'), false);
  assert.equal(els['view-progress-count'].textContent, 'Showing 25 of 40 sessions');
  assert.equal(els['view-progress-more'].hidden, false);
  assert.match(els['view-progress-more'].textContent, /15 remaining/);

  els['view-progress-more'].click();
  const allHtml = els['view-progress-list'].innerHTML;
  assert.ok(allHtml.includes('data-session-path="2026/01/01"'));
  assert.ok(allHtml.includes('data-session-path="2026/02/09"'));
  assert.equal(els['view-progress-count'].textContent, 'Showing all 40 sessions');
  assert.equal(els['view-progress-more'].hidden, true);
  assert.equal(recentPath(mock).length, 1, 'opening progress must not rewrite the index');
});

let failed = 0;
for (const entry of tests) {
  try {
    await entry.fn();
    console.log(`ok  ${entry.name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${entry.name}`);
    console.error(error);
  }
}
if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log(`${tests.length} passed`);
