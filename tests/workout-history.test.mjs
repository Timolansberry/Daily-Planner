/**
 * One-day recentSessionPaths must not hide dated nodes, and save must not set() that index.
 * Fails if tests/fixtures/workout-tree.json is missing. Run: node tests/workout-history.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests/fixtures/workout-tree.json');
const tree = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const sets = [];
const db = { projects: { 'daily-planner': { users: { 'user-1': { workout: structuredClone(tree) } } } } };

function at(nodePath) {
  return nodePath.split('/').filter(Boolean).reduce((cur, part) => (cur == null ? null : cur[part] ?? null), db);
}
function put(nodePath, value) {
  const parts = nodePath.split('/').filter(Boolean);
  let cur = db;
  for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]] ||= {};
  if (value === null) delete cur[parts.at(-1)];
  else cur[parts.at(-1)] = value;
}

const api = {
  ref: (_db, nodePath) => ({ _path: nodePath }),
  async get(ref) {
    const val = at(ref._path);
    const exists = val !== null && val !== undefined;
    return { exists: () => exists, val: () => (exists ? structuredClone(val) : null) };
  },
  async set(ref, value) {
    sets.push(ref._path);
    put(ref._path, structuredClone(value));
  },
  async remove(ref) {
    put(ref._path, null);
  }
};

const mem = new Map();
const localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(String(k), String(v)),
  removeItem: (k) => mem.delete(k),
  key: (i) => [...mem.keys()][i] ?? null,
  get length() {
    return mem.size;
  },
  clear() {
    mem.clear();
  }
};
const document = {
  addEventListener() {},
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
    return {};
  },
  body: { appendChild() {}, style: {} },
  documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } }
};
const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  Map,
  Set,
  Date,
  JSON,
  Math,
  Number,
  Object,
  Array,
  Promise,
  parseInt,
  isNaN,
  document,
  localStorage,
  __firebaseDb: async () => api,
  window: {
    document,
    localStorage,
    firebase: { db: {} },
    location: { pathname: '/workout-tracker.html' },
    addEventListener() {},
    setTimeout,
    clearTimeout
  }
};
sandbox.window.window = sandbox.window;
sandbox.globalThis = sandbox;

const source = fs
  .readFileSync(path.join(root, 'script.js'), 'utf8')
  .replaceAll(
    'await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js")',
    'await globalThis.__firebaseDb()'
  );
vm.runInContext(source + '\nwindow.__storage = storage;\n', vm.createContext(sandbox), { filename: 'script.js' });

const ws = sandbox.window.workoutStore;
sandbox.window.__storage.initFirebase('user-1', 'daily-planner');

let treeGets = 0;
const readDb = api.get;
api.get = async (ref) => {
  if (String(ref._path).endsWith('/workout')) treeGets += 1;
  return readDb(ref);
};
await Promise.all([
  ws.getExerciseHistory('curl', 'Curl', '2026/12/15', 80),
  ws.getExerciseHistory('other', 'Other', '2026/12/15', 80)
]);
assert.equal(treeGets, 1, 'one tree read is shared across exercise history calls');

const paths = Array.from(await ws.collectAllSessionPaths());
assert.deepEqual(tree._meta.recentSessionPaths, ['2026/12/15']);
assert.deepEqual(paths, ['2026/04/06', '2026/08/01', '2026/12/15']);
const history = Array.from(await ws.getExerciseHistory('curl', 'Curl', '2026/12/15', 80));
assert.ok(history.some((row) => row.datePath === '2026/04/06'));

ws._exerciseHistoryCache.set('stale', []);
ws._recentSessionPathsCache = ['2026/12/15'];
ws._sessionCache.set('2026/04/06', {});
sandbox.window.__storage.clearLocalData();
assert.equal(ws._exerciseHistoryCache.size, 0);
assert.equal(ws._recentSessionPathsCache, null);
assert.equal(ws._sessionCache.size, 0);

await ws.saveSession('2026-12-16', {
  dayPlan: 'A',
  exercises: [{ name: 'Curl', templateId: 'curl', oneOff: false, sets: [{ weightKg: 8, reps: 8 }] }]
});
assert.ok(sets.some((p) => p.endsWith('/2026/12/16')));
assert.equal(sets.some((p) => p.includes('recentSessionPaths')), false);

ws._exerciseHistoryCache.clear();
sandbox.__firebaseDb = async () => {
  throw new Error('tree read failed');
};
await assert.rejects(() => ws.getExerciseHistory('curl', 'Curl', '2026/12/15', 80));
assert.equal(ws._exerciseHistoryCache.size, 0, 'a failed tree read must not be cached');
sandbox.__firebaseDb = async () => api;
assert.ok((await ws.collectAllSessionPaths()).includes('2026/04/06'));

console.log('ok workout history reads the date tree and save does not write the index');
