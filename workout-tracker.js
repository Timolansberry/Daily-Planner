/**
 * Workout Tracker page: templates (days A/B/C), session logging, Firebase via window.workoutStore
 */
(function () {
  function escapeHtml(s) {
    if (!s) return '';
    return String(s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }

  const KG_PER_LB = 0.45359237;
  const HISTORY_LIMIT = 80;
  const RECENT_HISTORY_PRELOAD_LIMIT = 40;
  const PROGRESS_PAGE_SIZE = 25;

  function formatDisplayDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    if (!y) return iso;
    return `${m}/${d}/${y}`;
  }

  /** User weekday: 0 = Monday … 6 = Sunday (matches MTWTFSS row). */
  function isoToUserWeekday(iso) {
    const parts = (iso || '').split('-').map((x) => parseInt(x, 10));
    if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return 0;
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    const js = dt.getDay();
    return js === 0 ? 6 : js - 1;
  }

  function suggestDayPlanForDate(iso, templates) {
    const uw = isoToUserWeekday(iso);
    const map = (templates && templates.weekdayByPlan) || { A: [], B: [], C: [] };
    const order = ['A', 'B', 'C'];
    for (const k of order) {
      const days = map[k] || [];
      if (days.length && days.includes(uw)) return k;
    }
    for (const k of order) {
      const days = map[k] || [];
      if (!days.length) return k;
    }
    return 'A';
  }

  function applySuggestedDayPlanForIso(iso) {
    if (!iso || !state.templatesCache) return;
    const plan = suggestDayPlanForDate(iso, state.templatesCache);
    const id = plan === 'B' ? 'workout-day-b' : plan === 'C' ? 'workout-day-c' : 'workout-day-a';
    const el = $(id);
    if (el) el.checked = true;
  }

  const state = {
    session: {
      isoDate: null,
      dayPlan: 'A',
      exercises: [],
      currentIndex: 0
    },
    editDay: 'A',
    editRows: [],
    templatesCache: { A: [], B: [], C: [], weekdayByPlan: { A: [], B: [], C: [] } },
    editingSetIndex: null,
    progressSelectedPath: null,
    progressPaths: [],
    progressVisibleCount: 25,
    progressFromServer: false,
    historySyncedAfterAuth: false,
    historyShowAll: false,
    historyCollapsed: false,
    historyListForPanel: null,
    historyActiveKey: null,
    historyRequestToken: 0,
    weightUnit: 'kg'
  };

  const CARDIO_PRESETS = ['Walk', 'Inclined walk', 'Boxing'];

  function normalizeWeightUnit(unit) {
    return unit === 'lbs' ? 'lbs' : 'kg';
  }

  function otherWeightUnit(unit) {
    return normalizeWeightUnit(unit) === 'lbs' ? 'kg' : 'lbs';
  }

  function formatWeightNumber(value, unit) {
    if (value == null || Number.isNaN(Number(value))) return '';
    const decimals = normalizeWeightUnit(unit) === 'lbs' ? 1 : 2;
    return Number(value)
      .toFixed(decimals)
      .replace(/\.0+$/, '')
      .replace(/(\.\d*?)0+$/, '$1');
  }

  function kgToDisplayWeight(weightKg, unit) {
    if (weightKg == null || weightKg === '' || Number.isNaN(Number(weightKg))) return null;
    const numeric = Number(weightKg);
    return normalizeWeightUnit(unit) === 'lbs' ? numeric / KG_PER_LB : numeric;
  }

  function displayWeightToKg(weightValue, unit) {
    if (weightValue == null || weightValue === '' || Number.isNaN(Number(weightValue))) return null;
    const numeric = Number(weightValue);
    return normalizeWeightUnit(unit) === 'lbs' ? numeric * KG_PER_LB : numeric;
  }

  function roundStoredWeightKg(weightKg) {
    return Math.round(Number(weightKg) * 1000) / 1000;
  }

  function formatWeightLabel(weightKg, unit) {
    if (weightKg == null || weightKg === '' || Number(weightKg) === 0) return 'Bodyweight';
    const normalizedUnit = normalizeWeightUnit(unit);
    const displayWeight = kgToDisplayWeight(weightKg, normalizedUnit);
    return `${formatWeightNumber(displayWeight, normalizedUnit)} ${normalizedUnit === 'lbs' ? 'lb' : 'kg'}`;
  }

  function syncWeightInputMetadata() {
    const unit = normalizeWeightUnit(state.weightUnit);
    const label = $('workout-weight-input-label');
    const input = $('workout-weight-input');
    if (label) label.textContent = unit === 'lbs' ? 'Weight lb' : 'Weight kg';
    if (!input) return;
    input.placeholder = unit === 'lbs' ? 'lb' : 'kg';
    input.step = unit === 'lbs' ? '0.5' : '0.25';
    input.setAttribute('aria-label', unit === 'lbs' ? 'Weight in pounds' : 'Weight in kilograms');
  }

  function updateWeightConversionHint() {
    const toolbar = document.querySelector('.workout-weight-toolbar');
    const hint = $('workout-weight-convert-hint');
    const ex = currentExercise();
    const isCardio = ex && isCardioExercise(ex);
    if (toolbar) toolbar.style.display = isCardio ? 'none' : '';
    if (!hint) return;
    if (!ex || isCardio) {
      hint.textContent = '';
      return;
    }

    const unit = normalizeWeightUnit(state.weightUnit);
    const otherUnit = otherWeightUnit(unit);
    const input = $('workout-weight-input');
    const raw = input ? String(input.value).trim() : '';

    if (!raw) {
      hint.textContent =
        unit === 'kg'
          ? 'Tap LB to convert entries. Leave weight blank for bodyweight or to reuse the previous set.'
          : 'Tap KG to convert entries. Leave weight blank for bodyweight or to reuse the previous set.';
      return;
    }

    const numeric = parseFloat(raw);
    if (Number.isNaN(numeric) || numeric < 0) {
      hint.textContent = 'Enter a valid weight, or leave it blank for bodyweight.';
      return;
    }

    const converted = kgToDisplayWeight(displayWeightToKg(numeric, unit), otherUnit);
    hint.textContent = `${formatWeightNumber(numeric, unit)} ${unit === 'lbs' ? 'lb' : 'kg'} = ${formatWeightNumber(converted, otherUnit)} ${otherUnit === 'lbs' ? 'lb' : 'kg'}`;
  }

  function updateWeightUnitControls() {
    const unit = normalizeWeightUnit(state.weightUnit);
    const kgBtn = $('workout-weight-unit-kg');
    const lbsBtn = $('workout-weight-unit-lbs');
    [
      { btn: kgBtn, active: unit === 'kg' },
      { btn: lbsBtn, active: unit === 'lbs' }
    ].forEach(({ btn, active }) => {
      if (!btn) return;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    syncWeightInputMetadata();
    updateWeightConversionHint();
  }

  async function applyWeightUnit(nextUnit, options) {
    const unit = normalizeWeightUnit(nextUnit);
    const opts = options || {};
    const prevUnit = normalizeWeightUnit(state.weightUnit);
    const input = $('workout-weight-input');

    if (input && prevUnit !== unit && opts.convertInput !== false) {
      const raw = String(input.value).trim();
      if (raw !== '') {
        const numeric = parseFloat(raw);
        if (!Number.isNaN(numeric) && numeric >= 0) {
          const converted = kgToDisplayWeight(displayWeightToKg(numeric, prevUnit), unit);
          input.value = formatWeightNumber(converted, unit);
        }
      }
    }

    state.weightUnit = unit;
    updateWeightUnitControls();
    renderSetsToday();
    renderHistoryPanelBody();

    if (opts.persist === false) return;
    try {
      const ws = window.workoutStore;
      if (ws && typeof ws.savePreferredWeightUnit === 'function') {
        await ws.savePreferredWeightUnit(unit);
      }
    } catch (e) {
      console.warn('applyWeightUnit', e);
    }
  }

  async function loadWeightUnitPreference() {
    try {
      const ws = window.workoutStore;
      if (ws && typeof ws.getPreferredWeightUnit === 'function') {
        state.weightUnit = normalizeWeightUnit(await ws.getPreferredWeightUnit());
      } else {
        state.weightUnit = 'kg';
      }
    } catch (e) {
      console.warn('loadWeightUnitPreference', e);
      state.weightUnit = 'kg';
    }
    updateWeightUnitControls();
  }

  function isCardioExercise(ex) {
    return ex && String(ex.name || '').trim().toLowerCase() === 'cardio';
  }

  function mapSetFromStored(s, ex) {
    if (isCardioExercise(ex)) {
      return {
        minutes: s.minutes,
        cardioActivity: s.cardioActivity != null ? String(s.cardioActivity) : ''
      };
    }
    let w = s.weightKg;
    if (w === '' || w == null) w = null;
    else {
      const n = Number(w);
      if (Number.isNaN(n)) w = null;
      else if (n === 0) w = null;
      else w = n;
    }
    return { weightKg: w, reps: s.reps };
  }

  function $(id) {
    return document.getElementById(id);
  }

  function openModal(el) {
    if (!el) return;
    el.style.display = 'flex';
    el.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(el) {
    if (!el) return;
    el.style.display = 'none';
    el.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  async function openLogWorkoutModal() {
    const dateInput = $('log-workout-date');
    if (dateInput) {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      dateInput.value = `${y}-${m}-${day}`;
    }
    try {
      if (window.workoutStore) {
        state.templatesCache = await window.workoutStore.getTemplates();
      }
    } catch (e) {
      console.warn('openLogWorkoutModal templates', e);
    }
    applySuggestedDayPlanForIso(dateInput && dateInput.value);
    openModal($('log-workout-modal'));
    $('log-workout-modal-close') && $('log-workout-modal-close').focus();
  }

  function closeLogWorkoutModal() {
    closeModal($('log-workout-modal'));
    $('log-workout-btn') && $('log-workout-btn').focus();
  }

  window.closeLogWorkoutModal = closeLogWorkoutModal;

  function buildSessionPayload() {
    return {
      dayPlan: state.session.dayPlan,
      exercises: state.session.exercises.map((ex) => ({
        templateId: ex.templateId || null,
        oneOff: !!ex.oneOff,
        name: ex.name,
        sets: (ex.sets || []).map((s) => {
          if (isCardioExercise(ex)) {
            return {
              minutes: s.minutes === '' || s.minutes == null ? null : Number(s.minutes),
              cardioActivity: s.cardioActivity != null ? String(s.cardioActivity).trim() : ''
            };
          }
          return {
            weightKg: s.weightKg === '' || s.weightKg == null ? null : Number(s.weightKg),
            reps: s.reps === '' || s.reps == null ? null : Number(s.reps)
          };
        })
      }))
    };
  }

  async function persistSession() {
    if (!state.session.isoDate) return;
    const ws = window.workoutStore;
    if (!ws) return;
    await ws.saveSession(state.session.isoDate, buildSessionPayload());
  }

  async function mergeSessionForContinue(isoDate, dayPlan) {
    const ws = window.workoutStore;
    const templates = await ws.getTemplates();
    state.templatesCache = templates;
    const list = templates[dayPlan] || [];
    const existing = await ws.getSession(isoDate);
    const existingRows = existing && existing.exercises ? existing.exercises : [];

    const templateIdsInSession = new Set();
    const exercises = existingRows.map((ex) => {
      if (ex.templateId) templateIdsInSession.add(ex.templateId);
      const stub = { name: ex.name };
      return {
        templateId: ex.templateId || null,
        oneOff: !!ex.oneOff,
        name: ex.name || 'Exercise',
        sets: Array.isArray(ex.sets) ? ex.sets.map((s) => mapSetFromStored(s, stub)) : []
      };
    });

    for (const t of list) {
      if (templateIdsInSession.has(t.id)) continue;
      templateIdsInSession.add(t.id);
      exercises.push({
        templateId: t.id,
        oneOff: false,
        name: t.name,
        sets: []
      });
    }

    state.session = {
      isoDate,
      dayPlan,
      exercises,
      currentIndex: 0
    };
  }

  function currentExercise() {
    return state.session.exercises[state.session.currentIndex];
  }

  function strengthSetCarryoverState(s) {
    if (!s) return null;
    const w = s.weightKg;
    if (w === '' || w == null) return { kind: 'bw' };
    const n = Number(w);
    if (Number.isNaN(n)) return null;
    if (n === 0) return { kind: 'bw' };
    return { kind: 'kg', val: n };
  }

  function getLastStrengthCarryover(ex, excludeIndex) {
    if (isCardioExercise(ex)) return null;
    const sets = ex && ex.sets ? ex.sets : [];
    for (let i = sets.length - 1; i >= 0; i--) {
      if (excludeIndex != null && i === excludeIndex) continue;
      const st = strengthSetCarryoverState(sets[i]);
      if (st) return st;
    }
    return null;
  }

  function getLastLoggedMinutes(ex, excludeIndex) {
    if (!isCardioExercise(ex)) return null;
    const sets = ex && ex.sets ? ex.sets : [];
    for (let i = sets.length - 1; i >= 0; i--) {
      if (excludeIndex != null && i === excludeIndex) continue;
      const m = sets[i].minutes;
      if (m != null && m !== '' && !Number.isNaN(Number(m))) {
        return Number(m);
      }
    }
    return null;
  }

  function formatSetLine(ex, s, setNum) {
    if (isCardioExercise(ex)) {
      const m = s.minutes != null ? s.minutes : '—';
      const act = s.cardioActivity && String(s.cardioActivity).trim() ? String(s.cardioActivity).trim() : '—';
      return `Set ${setNum}: ${m} min · ${act}`;
    }
    const wLabel = formatWeightLabel(s.weightKg, state.weightUnit);
    const r = s.reps != null ? s.reps : '—';
    return `Set ${setNum}: ${wLabel} × ${r} reps`;
  }

  function weekdayLabelFromPath(path) {
    const [y, m, d] = path.split('/');
    if (!y || !m || !d) return '';
    const date = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return names[date.getDay()] || '';
  }

  function formatProgressListLabel(path) {
    const [y, m, d] = path.split('/');
    const wk = weekdayLabelFromPath(path);
    if (!y || !m || !d) return path;
    return `${wk} · ${m}/${d}/${y}`;
  }

  function renderSetsToday() {
    const ul = $('workout-sets-today');
    if (!ul) return;
    const ex = currentExercise();
    ul.innerHTML = '';
    if (!ex) {
      ul.innerHTML = '<li class="workout-sets-empty">No exercise selected.</li>';
      return;
    }
    const sets = ex.sets || [];
    if (!sets.length) {
      ul.innerHTML = '<li class="workout-sets-empty">No sets logged yet for this exercise.</li>';
      return;
    }
    sets.forEach((s, i) => {
      const li = document.createElement('li');
      const editing = state.editingSetIndex === i;
      li.className = 'workout-set-chip' + (editing ? ' is-editing' : '');
      li.innerHTML = `
        <button type="button" class="workout-set-chip-main" data-set-index="${i}" aria-label="Edit set ${i + 1}">${escapeHtml(formatSetLine(ex, s, i + 1))}</button>
        <button type="button" class="workout-set-chip-delete" data-set-del="${i}" aria-label="Delete set ${i + 1}">×</button>`;
      ul.appendChild(li);
    });
  }

  function syncCardioOtherVisibility() {
    const sel = $('workout-cardio-activity');
    const other = $('workout-cardio-other');
    if (!sel || !other) return;
    const show = sel.value === '__other__';
    other.style.display = show ? '' : 'none';
  }

  function updateStrengthCardioFields(ex) {
    const str = $('workout-strength-fields');
    const car = $('workout-cardio-fields');
    if (!str || !car) return;
    const cardio = ex && isCardioExercise(ex);
    str.style.display = ex && !cardio ? '' : 'none';
    car.style.display = ex && cardio ? '' : 'none';
    if (cardio) syncCardioOtherVisibility();
  }

  function updateSaveNextButtons(ex) {
    const nextBtn = $('workout-next-exercise-btn');
    const prevBtn = $('workout-prev-exercise-btn');
    const cancelEdit = $('workout-cancel-edit-set-btn');
    const banner = $('workout-set-edit-banner');
    document.querySelectorAll('.workout-save-set-btn').forEach((btn) => {
      btn.textContent = state.editingSetIndex != null ? 'Update set' : 'Save set';
    });
    if (cancelEdit) {
      cancelEdit.style.display = state.editingSetIndex != null ? '' : 'none';
    }
    if (banner) {
      if (state.editingSetIndex != null && ex) {
        banner.style.display = '';
        banner.textContent = `Editing set ${state.editingSetIndex + 1} — save to apply or cancel.`;
      } else {
        banner.style.display = 'none';
        banner.textContent = '';
      }
    }
    const n = state.session.exercises.length;
    const idx = state.session.currentIndex;
    const isLast = n > 0 && idx >= n - 1;
    if (nextBtn) {
      nextBtn.textContent = isLast ? 'Done' : 'Next exercise';
      nextBtn.setAttribute('aria-label', isLast ? 'Finish and close workout log' : 'Finish this exercise and go to next');
    }
    if (prevBtn) {
      prevBtn.disabled = idx <= 0;
      prevBtn.style.opacity = idx <= 0 ? '0.45' : '';
    }
  }

  function renderSessionUI(options) {
    const opts = options || {};
    const ex = currentExercise();
    const title = $('workout-session-title');
    const prog = $('workout-session-progress');
    const nameEl = $('workout-current-name');
    const n = state.session.exercises.length;
    const idx = state.session.currentIndex;

    if (title) {
      title.textContent = `Log workout — ${formatDisplayDate(state.session.isoDate)} — Day ${state.session.dayPlan}`;
    }
    if (prog) {
      prog.textContent =
        n === 0
          ? 'No exercises in this plan — add below.'
          : `Exercise ${Math.min(idx + 1, Math.max(n, 1))} of ${n}`;
    }
    if (nameEl) {
      nameEl.textContent = ex ? ex.name : '—';
    }

    renderSetsToday();

    const row = $('workout-log-controls');
    if (row) row.style.display = ex ? 'flex' : 'none';

    const oneoff = $('workout-oneoff-row');
    if (oneoff) oneoff.style.display = 'flex';

    updateStrengthCardioFields(ex);
    updateWeightUnitControls();
    updateSaveNextButtons(ex);

    renderWorkoutOutline();
    if (opts.refreshHistory !== false) {
      void refreshExerciseHistoryPanel(!!opts.forceHistory);
    }
  }

  function renderWorkoutOutline() {
    const wrap = $('workout-day-outline-wrap');
    const list = $('workout-day-outline-list');
    const titleEl = $('workout-day-outline-title');
    if (!wrap || !list || !titleEl) return;

    const { exercises, currentIndex, dayPlan } = state.session;
    titleEl.textContent = `Full list — Day ${dayPlan}`;

    if (!exercises.length) {
      list.innerHTML = '<li class="workout-outline-empty">No exercises in this plan yet.</li>';
      return;
    }

    list.innerHTML = exercises
      .map((ex, i) => {
        const isCurrent = i === currentIndex;
        const hasSets = ex.sets && ex.sets.length > 0;
        const badge = ex.oneOff
          ? ' <span class="workout-outline-badge">extra</span>'
          : '';
        const status = hasSets
          ? `<span class="workout-outline-status">${ex.sets.length} set${ex.sets.length === 1 ? '' : 's'}</span>`
          : '';
        const cls = [
          'workout-outline-item',
          isCurrent ? 'is-current' : '',
          hasSets ? 'has-sets' : ''
        ]
          .filter(Boolean)
          .join(' ');
        return `<li class="workout-outline-li">
          <button type="button" class="${cls}" data-outline-index="${i}" aria-current="${isCurrent ? 'true' : 'false'}">
            <span class="workout-outline-num">${i + 1}.</span>
            <span class="workout-outline-name">${escapeHtml(ex.name)}</span>${badge}${status ? ' ' + status : ''}
          </button>
        </li>`;
      })
      .join('');
  }

  function clearWorkoutInputs() {
    const w = $('workout-weight-input');
    const r = $('workout-reps-input');
    if (w) w.value = '';
    if (r) r.value = '';
    const m = $('workout-cardio-minutes');
    if (m) m.value = '';
    const sel = $('workout-cardio-activity');
    if (sel) sel.value = '';
    const o = $('workout-cardio-other');
    if (o) {
      o.value = '';
      o.style.display = 'none';
    }
    updateWeightConversionHint();
  }

  function beginEditSet(i) {
    const ex = currentExercise();
    if (!ex || !ex.sets || i < 0 || i >= ex.sets.length) return;
    state.editingSetIndex = i;
    const s = ex.sets[i];
    if (isCardioExercise(ex)) {
      const wClear = $('workout-weight-input');
      const rClear = $('workout-reps-input');
      if (wClear) wClear.value = '';
      if (rClear) rClear.value = '';
      const minInp = $('workout-cardio-minutes');
      if (minInp) minInp.value = s.minutes != null ? String(s.minutes) : '';
      const act = (s.cardioActivity || '').trim();
      const sel = $('workout-cardio-activity');
      const other = $('workout-cardio-other');
      if (CARDIO_PRESETS.includes(act)) {
        if (sel) sel.value = act;
        if (other) {
          other.value = '';
          other.style.display = 'none';
        }
      } else if (act) {
        if (sel) sel.value = '__other__';
        if (other) {
          other.value = act;
          other.style.display = '';
        }
      } else {
        if (sel) sel.value = '';
        if (other) {
          other.value = '';
          other.style.display = 'none';
        }
      }
    } else {
      const wi = $('workout-weight-input');
      const ri = $('workout-reps-input');
      const wv = s.weightKg;
      if (wi) {
        wi.value =
          wv != null && wv !== '' && Number(wv) !== 0 && !Number.isNaN(Number(wv))
            ? formatWeightNumber(kgToDisplayWeight(wv, state.weightUnit), state.weightUnit)
            : '';
      }
      if (ri) ri.value = s.reps != null ? String(s.reps) : '';
      const minInp = $('workout-cardio-minutes');
      if (minInp) minInp.value = '';
      const sel = $('workout-cardio-activity');
      if (sel) sel.value = '';
      const other = $('workout-cardio-other');
      if (other) {
        other.value = '';
        other.style.display = 'none';
      }
    }
    renderSessionUI();
    if (isCardioExercise(ex)) {
      const minInp = $('workout-cardio-minutes');
      if (minInp) minInp.focus();
    } else {
      const wi = $('workout-weight-input');
      if (wi) wi.focus();
    }
  }

  async function deleteSetAtIndex(i) {
    const ex = currentExercise();
    if (!ex || !ex.sets || i < 0 || i >= ex.sets.length) return;
    if (!confirm('Delete this set?')) return;
    ex.sets.splice(i, 1);
    if (state.editingSetIndex === i) state.editingSetIndex = null;
    else if (state.editingSetIndex != null && state.editingSetIndex > i) state.editingSetIndex--;
    clearWorkoutInputs();
    renderSessionUI({ refreshHistory: false });
    await persistSession();
  }

  function cancelEditSet() {
    state.editingSetIndex = null;
    clearWorkoutInputs();
    renderSessionUI({ refreshHistory: false });
  }

  async function openSessionOverlay(isoDate, dayPlan) {
    await mergeSessionForContinue(isoDate, dayPlan);
    closeLogWorkoutModal();
    state.editingSetIndex = null;
    state.historyListForPanel = [];
    state.historyActiveKey = null;
    state.historyRequestToken++;
    openModal($('workout-session-overlay'));
    clearWorkoutInputs();
    state.historyCollapsed = false;
    state.historyShowAll = false;
    closeChangeDatePanel();
    // Start the first exercise's history request immediately; the background
    // preload below still warms the remaining exercises for fast navigation.
    renderSessionUI();
    void primeSessionHistoryCache();
  }

  function closeSessionOverlay() {
    closeModal($('workout-session-overlay'));
    persistSession();
  }

  function closeChangeDatePanel() {
    const p = $('workout-change-date-panel');
    const b = $('workout-change-date-btn');
    if (p) p.style.display = 'none';
    if (b) b.setAttribute('aria-expanded', 'false');
  }

  function openChangeDatePanel() {
    const p = $('workout-change-date-panel');
    const b = $('workout-change-date-btn');
    const inp = $('workout-change-date-input');
    if (inp && state.session.isoDate) inp.value = state.session.isoDate;
    if (p) p.style.display = '';
    if (b) b.setAttribute('aria-expanded', 'true');
    if (inp) setTimeout(() => inp.focus(), 0);
  }

  async function applyWorkoutSessionDateChange() {
    const input = $('workout-change-date-input');
    const newIso = input && input.value;
    if (!newIso) {
      alert('Choose a date.');
      return;
    }
    const oldIso = state.session.isoDate;
    if (!oldIso || newIso === oldIso) {
      closeChangeDatePanel();
      return;
    }
    const ws = window.workoutStore;
    if (!ws) return;
    const target = await ws.getSession(newIso);
    if (target && ws.sessionRecordHasWork(target)) {
      alert('That date already has a logged workout. Choose a different date.');
      return;
    }
    const payload = buildSessionPayload();
    if (!ws._sessionPayloadHasWork(payload)) {
      alert('Log at least one set with reps before moving the session to another date.');
      return;
    }
    await ws.saveSession(newIso, payload);
    await ws.deleteSession(oldIso);
    state.session.isoDate = newIso;
    closeChangeDatePanel();
    renderSessionUI({ forceHistory: true });
  }

  async function onSaveSet() {
    const ex = currentExercise();
    if (!ex) return;
    const excl = state.editingSetIndex;

    if (isCardioExercise(ex)) {
      const minInp = $('workout-cardio-minutes');
      const sel = $('workout-cardio-activity');
      const otherInp = $('workout-cardio-other');
      const minStr = minInp && String(minInp.value).trim() !== '' ? String(minInp.value).trim() : '';
      let minutesVal = minStr !== '' ? parseFloat(minStr) : NaN;
      let usedPrevMin = false;
      if (Number.isNaN(minutesVal) || minutesVal < 0) {
        const prevM = getLastLoggedMinutes(ex, excl);
        if (prevM != null && !Number.isNaN(prevM)) {
          minutesVal = prevM;
          usedPrevMin = true;
        } else {
          alert('Enter duration in minutes for this set.');
          return;
        }
      }

      const selVal = sel && sel.value;
      let activity = '';
      if (selVal === '__other__') {
        activity = otherInp ? otherInp.value.trim() : '';
        if (!activity) {
          alert('Type a name for the activity, or pick a preset.');
          return;
        }
      } else if (selVal) {
        activity = selVal;
      } else {
        alert('Choose an activity type.');
        return;
      }

      if (!ex.sets) ex.sets = [];
      const entry = { minutes: minutesVal, cardioActivity: activity };
      if (excl != null) {
        ex.sets[excl] = entry;
        state.editingSetIndex = null;
      } else {
        ex.sets.push(entry);
      }

      clearWorkoutInputs();

      if (usedPrevMin) {
        const hint = $('workout-session-hint');
        if (hint) {
          hint.textContent = `Saved using ${minutesVal} min from your previous set.`;
          setTimeout(() => {
            if (hint && hint.textContent.indexOf('Saved using') === 0) hint.textContent = '';
          }, 2800);
        }
      }

      renderSessionUI({ refreshHistory: false });
      await persistSession();
      return;
    }

    const w = $('workout-weight-input');
    const r = $('workout-reps-input');
    const wStr = w && String(w.value).trim() !== '' ? String(w.value).trim() : '';
    const rStr = r && String(r.value).trim() !== '' ? String(r.value).trim() : '';
    const repsVal = rStr !== '' ? parseInt(rStr, 10) : NaN;

    if (Number.isNaN(repsVal) || repsVal < 0) {
      alert('Enter a valid number of reps for this set.');
      return;
    }

    const rawW = wStr !== '' ? parseFloat(wStr) : NaN;
    const enteredWeightKg = !Number.isNaN(rawW) && rawW > 0 ? displayWeightToKg(rawW, state.weightUnit) : NaN;
    const hasPositiveWeight = !Number.isNaN(enteredWeightKg) && enteredWeightKg > 0;
    let weightVal;
    let usedCarryover = false;
    let carryoverBw = false;

    if (hasPositiveWeight) {
      weightVal = roundStoredWeightKg(enteredWeightKg);
    } else {
      const prev = getLastStrengthCarryover(ex, excl);
      if (prev == null) {
        weightVal = null;
      } else if (prev.kind === 'bw') {
        weightVal = null;
        usedCarryover = true;
        carryoverBw = true;
      } else {
        weightVal = prev.val;
        usedCarryover = true;
      }
    }

    if (!ex.sets) ex.sets = [];
    const entry = { weightKg: weightVal, reps: repsVal };
    if (excl != null) {
      ex.sets[excl] = entry;
      state.editingSetIndex = null;
    } else {
      ex.sets.push(entry);
    }

    clearWorkoutInputs();

    if (usedCarryover) {
      const hint = $('workout-session-hint');
      if (hint) {
        hint.textContent = carryoverBw
          ? 'Saved as bodyweight (matching your previous set).'
          : `Saved using ${formatWeightLabel(weightVal, state.weightUnit)} from your previous set.`;
        setTimeout(() => {
          if (hint && hint.textContent.indexOf('Saved') === 0) hint.textContent = '';
        }, 2800);
      }
    }

    renderSessionUI({ refreshHistory: false });
    await persistSession();
  }

  async function onNextExercise() {
    const n = state.session.exercises.length;
    if (state.session.currentIndex < n - 1) {
      state.session.currentIndex++;
      state.editingSetIndex = null;
      clearWorkoutInputs();
      renderSessionUI();
      await persistSession();
    } else {
      state.editingSetIndex = null;
      clearWorkoutInputs();
      closeSessionOverlay();
    }
  }

  async function onPrevExercise() {
    if (state.session.currentIndex <= 0) return;
    state.session.currentIndex--;
    state.editingSetIndex = null;
    clearWorkoutInputs();
    renderSessionUI();
    await persistSession();
  }

  async function onAddOneOff() {
    const inp = $('workout-oneoff-name');
    const name = inp && inp.value.trim();
    if (!name) {
      alert('Type a name for the extra exercise.');
      return;
    }
    state.session.exercises.push({
      templateId: null,
      oneOff: true,
      name,
      sets: []
    });
    state.session.currentIndex = state.session.exercises.length - 1;
    state.editingSetIndex = null;
    if (inp) inp.value = '';
    clearWorkoutInputs();
    renderSessionUI();
    await persistSession();
  }

  function buildHistoryStateKey(ex, excludePath) {
    if (!ex) return '';
    return JSON.stringify({
      templateId: ex.templateId || null,
      name: (ex.name || '').trim().toLowerCase(),
      excludePath: excludePath || ''
    });
  }

  function formatHistoryDate(path) {
    return formatProgressListLabel(path) || path;
  }

  function buildHistorySetChipText(entry, set, index) {
    if (entry.kind === 'cardio') {
      const minutes = set.minutes != null ? set.minutes : '—';
      const activity = set.cardioActivity && String(set.cardioActivity).trim() ? String(set.cardioActivity).trim() : '—';
      return `Set ${index + 1}: ${minutes} min · ${activity}`;
    }
    const weight = formatWeightLabel(set.weightKg, state.weightUnit);
    const reps = set.reps != null ? set.reps : '—';
    return `Set ${index + 1}: ${weight} × ${reps}`;
  }

  function renderHistoryPanelBody() {
    const body = $('workout-history-body');
    const content = $('workout-history-content');
    const moreBtn = $('workout-history-more');
    const hist = state.historyListForPanel || [];
    if (!content || !body || !moreBtn) return;

    const limit = !hist.length
      ? 0
      : state.historyShowAll
        ? hist.length
        : Math.min(3, hist.length);

    if (!hist.length) {
      content.innerHTML =
        '<p class="workout-history-empty">No previous logs for this exercise.</p>';
    } else {
      const rows = hist.slice(0, limit);
      content.innerHTML = rows
        .map((h) => {
          const setCount = Array.isArray(h.sets) ? h.sets.length : 0;
          const meta =
            h.kind === 'cardio'
              ? `${setCount} set${setCount === 1 ? '' : 's'}${h.detail && h.detail !== '—' ? ` · ${h.detail}` : ''}`
              : `${setCount} set${setCount === 1 ? '' : 's'} · reps ${h.repsDisplay}${h.hasWeightChanges ? ' · varied weight' : ''}`;
          const chips = (h.sets || [])
            .map(
              (set, index) =>
                `<span class="workout-history-set-chip">${escapeHtml(buildHistorySetChipText(h, set, index))}</span>`
            )
            .join('');
          return `<article class="workout-history-entry"><div class="workout-history-top"><span class="workout-history-date">${escapeHtml(formatHistoryDate(h.datePath))}</span><span class="workout-history-meta">${escapeHtml(meta)}</span></div><div class="workout-history-set-list">${chips}</div></article>`;
        })
        .join('');
    }

    // Keep a session's set chips together on one row only when every chip fits.
    // Otherwise a vertical list is easier to scan and avoids an uneven final row.
    updateHistorySetLayouts();

    if (state.historyCollapsed) {
      body.style.display = 'none';
      body.setAttribute('aria-hidden', 'true');
      moreBtn.style.display = hist.length > 0 ? '' : 'none';
      moreBtn.textContent = 'More';
      return;
    }

    body.style.display = '';
    body.removeAttribute('aria-hidden');

    if (!hist.length) {
      moreBtn.style.display = 'none';
      return;
    }

    if (state.historyShowAll) {
      moreBtn.style.display = '';
      moreBtn.textContent = 'Less';
    } else if (hist.length > 3) {
      moreBtn.style.display = '';
      moreBtn.textContent = 'More';
    } else {
      moreBtn.style.display = 'none';
    }
  }

  async function refreshExerciseHistoryPanel(force) {
    const ex = currentExercise();
    if (!ex) {
      state.historyListForPanel = [];
      state.historyActiveKey = null;
      renderHistoryPanelBody();
      return;
    }
    const ws = window.workoutStore;
    if (!ws) {
      state.historyListForPanel = [];
      state.historyActiveKey = null;
      renderHistoryPanelBody();
      return;
    }
    const { path } = ws.splitDatePath(state.session.isoDate);
    const key = buildHistoryStateKey(ex, path);
    if (!force && key === state.historyActiveKey && Array.isArray(state.historyListForPanel)) {
      renderHistoryPanelBody();
      return;
    }
    state.historyActiveKey = key;
    const requestToken = ++state.historyRequestToken;
    if (!force) {
      const cached =
        typeof ws.getCachedExerciseHistory === 'function'
          ? ws.getCachedExerciseHistory(ex.templateId, ex.name, path, HISTORY_LIMIT)
          : null;
      if (cached) {
        state.historyListForPanel = cached;
        renderHistoryPanelBody();
        return;
      }
    }
    const content = $('workout-history-content');
    const moreBtn = $('workout-history-more');
    const body = $('workout-history-body');
    if (content) {
      content.innerHTML = '<p class="workout-history-empty">Loading previous logs…</p>';
    }
    if (body) {
      body.style.display = '';
      body.removeAttribute('aria-hidden');
    }
    if (moreBtn) moreBtn.style.display = 'none';
    let hist;
    try {
      hist = await ws.getExerciseHistory(ex.templateId, ex.name, path, HISTORY_LIMIT);
    } catch (e) {
      console.error('refreshExerciseHistoryPanel', e);
      if (requestToken !== state.historyRequestToken || state.historyActiveKey !== key) return;
      state.historyListForPanel = null;
      if (content) {
        content.innerHTML = '<p class="workout-history-empty">Could not load previous logs.</p>';
      }
      return;
    }
    if (requestToken !== state.historyRequestToken || state.historyActiveKey !== key) return;
    state.historyListForPanel = hist;
    renderHistoryPanelBody();
  }

  async function primeSessionHistoryCache() {
    const ws = window.workoutStore;
    if (!ws || !state.session.isoDate) return;
    try {
      await ws.preloadRecentSessions(RECENT_HISTORY_PRELOAD_LIMIT);
      const { path } = ws.splitDatePath(state.session.isoDate);
      const seen = new Set();
      await Promise.all(
        (state.session.exercises || []).map((ex) => {
          const cacheKey = buildHistoryStateKey(ex, path);
          if (!cacheKey || seen.has(cacheKey)) return Promise.resolve();
          seen.add(cacheKey);
          return ws.getExerciseHistory(ex.templateId, ex.name, path, HISTORY_LIMIT);
        })
      );
      if (state.historyActiveKey && state.historyActiveKey === buildHistoryStateKey(currentExercise(), path)) {
        renderHistoryPanelBody();
      }
    } catch (e) {
      console.warn('primeSessionHistoryCache', e);
    }
  }

  function updateHistorySetLayouts() {
    document.querySelectorAll('.workout-history-set-list').forEach((list) => {
      const chips = Array.from(list.querySelectorAll('.workout-history-set-chip'));
      list.classList.remove('is-stacked');
      if (chips.length < 2) return;

      const styles = window.getComputedStyle(list);
      const gap = parseFloat(styles.columnGap || styles.gap) || 0;
      const requiredWidth = chips.reduce((total, chip) => total + chip.offsetWidth, 0) + gap * (chips.length - 1);
      list.classList.toggle('is-stacked', requiredWidth > list.clientWidth + 1);
    });
  }

  function closeHistory() {
    state.historyCollapsed = true;
    state.historyShowAll = false;
    renderHistoryPanelBody();
  }

  /* ---- Edit workout days A/B/C ---- */
  async function openEditModal() {
    const ws = window.workoutStore;
    state.templatesCache = await ws.getTemplates();
    if (!state.templatesCache.weekdayByPlan) {
      state.templatesCache.weekdayByPlan = { A: [], B: [], C: [] };
    }
    state.editDay = 'A';
    state.editRows = (state.templatesCache.A || []).map((t) => ({ id: t.id, name: t.name }));
    openModal($('edit-workout-day-modal'));
    renderEditTabs();
    renderEditList();
    renderEditWeekdayButtons();
  }

  function closeEditModal() {
    closeModal($('edit-workout-day-modal'));
  }

  function renderEditTabs() {
    document.querySelectorAll('[data-edit-day]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-edit-day') === state.editDay);
    });
  }

  function renderEditList() {
    const ul = $('edit-workout-list');
    if (!ul) return;
    ul.innerHTML = '';
    state.editRows.forEach((row, i) => {
      const li = document.createElement('li');
      li.className = 'edit-workout-item';
      li.innerHTML = `
        <input type="text" class="edit-workout-name-input" data-edit-index="${i}" value="${escapeHtml(row.name)}" placeholder="Exercise name" aria-label="Exercise name">
        <div class="edit-workout-item-actions">
          <button type="button" class="edit-workout-move" data-edit-up="${i}" aria-label="Move up">↑</button>
          <button type="button" class="edit-workout-move" data-edit-down="${i}" aria-label="Move down">↓</button>
          <button type="button" class="edit-workout-delete" data-edit-del="${i}" aria-label="Delete">×</button>
        </div>`;
      ul.appendChild(li);
    });
  }

  function syncWeekdaySelectionToCache() {
    if (!state.templatesCache.weekdayByPlan) {
      state.templatesCache.weekdayByPlan = { A: [], B: [], C: [] };
    }
    const selected = [...document.querySelectorAll('.edit-wd-btn.is-on')]
      .map((b) => parseInt(b.getAttribute('data-wd'), 10))
      .filter((n) => !Number.isNaN(n));
    state.templatesCache.weekdayByPlan[state.editDay] = [...new Set(selected)].sort((a, b) => a - b);
  }

  function renderEditWeekdayButtons() {
    if (!state.templatesCache.weekdayByPlan) {
      state.templatesCache.weekdayByPlan = { A: [], B: [], C: [] };
    }
    const sel = state.templatesCache.weekdayByPlan[state.editDay] || [];
    document.querySelectorAll('.edit-wd-btn').forEach((btn) => {
      const i = parseInt(btn.getAttribute('data-wd'), 10);
      const on = sel.includes(i);
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function switchEditDay(day) {
    if (day === state.editDay) return;
    const names = readEditRowsFromDom();
    state.templatesCache[state.editDay] = names
      .filter((r) => r.name.length)
      .map((r) => ({ id: r.id, name: r.name }));
    syncWeekdaySelectionToCache();
    state.editDay = day;
    state.editRows = (state.templatesCache[day] || []).map((t) => ({ id: t.id, name: t.name }));
    renderEditTabs();
    renderEditList();
    renderEditWeekdayButtons();
  }

  function readEditRowsFromDom() {
    const inputs = [...document.querySelectorAll('.edit-workout-name-input')];
    return inputs.map((inp, i) => ({
      id: state.editRows[i] ? state.editRows[i].id : uid(),
      name: inp.value.trim()
    }));
  }

  async function saveEditModal() {
    syncWeekdaySelectionToCache();
    const names = readEditRowsFromDom();
    state.templatesCache[state.editDay] = names
      .filter((r) => r.name.length)
      .map((r) => ({ id: r.id, name: r.name }));
    await window.workoutStore.saveTemplates({ ...state.templatesCache });
    closeEditModal();
  }

  function onEditListClick(e) {
    const t = e.target.closest('[data-edit-up], [data-edit-down], [data-edit-del]');
    if (!t) return;
    const up = t.getAttribute('data-edit-up');
    const down = t.getAttribute('data-edit-down');
    const del = t.getAttribute('data-edit-del');
    const idx = up != null ? +up : down != null ? +down : del != null ? +del : -1;
    if (idx < 0) return;
    state.editRows = readEditRowsFromDom();
    if (up != null && idx > 0) {
      const t = state.editRows[idx - 1];
      state.editRows[idx - 1] = state.editRows[idx];
      state.editRows[idx] = t;
    } else if (down != null && idx < state.editRows.length - 1) {
      const t = state.editRows[idx + 1];
      state.editRows[idx + 1] = state.editRows[idx];
      state.editRows[idx] = t;
    } else if (del != null) {
      state.editRows.splice(idx, 1);
    }
    renderEditList();
  }

  function pathToSortTime(path) {
    const parts = (path || '').split('/');
    const y = parseInt(parts[0], 10);
    const mo = parseInt(parts[1], 10);
    const da = parseInt(parts[2], 10);
    if (Number.isNaN(y) || Number.isNaN(mo) || Number.isNaN(da)) return 0;
    return new Date(y, mo - 1, da).getTime();
  }

  function buildProgressDetailInnerHtml(session) {
    if (!session || !Array.isArray(session.exercises) || !session.exercises.length) {
      return '<p class="workout-progress-detail-empty">No exercises recorded for this day.</p>';
    }
    const withSets = session.exercises.filter((ex) => Array.isArray(ex.sets) && ex.sets.length > 0);
    if (!withSets.length) {
      return '<p class="workout-progress-detail-empty">No sets logged for this day.</p>';
    }
    return withSets
      .map((ex) => {
        const sets = ex.sets || [];
        const name = ex.name || 'Exercise';
        const stub = { name };
        const lines = sets
          .map((s, i) => `<li>${escapeHtml(formatSetLine(stub, s, i + 1))}</li>`)
          .join('');
        return `<div class="workout-progress-ex"><strong>${escapeHtml(name)}</strong><ul class="workout-progress-ex-sets">${lines}</ul></div>`;
      })
      .join('');
  }

  async function toggleProgressRow(path, liEl) {
    const detail = liEl.querySelector('.workout-progress-inline-detail');
    const btn = liEl.querySelector('.workout-progress-item');
    if (!detail || !btn) return;

    const isOpen = state.progressSelectedPath === path && detail.classList.contains('is-open');
    if (isOpen) {
      state.progressSelectedPath = null;
      detail.classList.remove('is-open');
      detail.style.display = 'none';
      detail.innerHTML = '';
      btn.classList.remove('is-selected');
      btn.setAttribute('aria-expanded', 'false');
      return;
    }

    document.querySelectorAll('.workout-progress-inline-detail.is-open').forEach((el) => {
      el.classList.remove('is-open');
      el.style.display = 'none';
      el.innerHTML = '';
    });
    document.querySelectorAll('.workout-progress-item').forEach((b) => {
      b.classList.remove('is-selected');
      b.setAttribute('aria-expanded', 'false');
    });

    state.progressSelectedPath = path;
    btn.classList.add('is-selected');
    btn.setAttribute('aria-expanded', 'true');

    const ws = window.workoutStore;
    const session = await ws.loadSessionByPath(path);
    detail.innerHTML = buildProgressDetailInnerHtml(session);
    detail.classList.add('is-open');
    detail.style.display = 'block';
  }

  /* ---- View progress ---- */
  function renderProgressList() {
    const list = $('view-progress-list');
    const more = $('view-progress-more');
    const count = $('view-progress-count');
    if (!list) return;
    const total = state.progressPaths.length;
    const visible = state.progressPaths.slice(0, state.progressVisibleCount);
    if (!total) {
      list.innerHTML = '<li class="workout-progress-empty">No logged sessions yet.</li>';
    } else {
      list.innerHTML = visible
        .map(
          (p) =>
            `<li class="workout-progress-li" data-session-path="${escapeHtml(p)}"><button type="button" class="workout-progress-item" data-session-path="${escapeHtml(p)}" aria-expanded="false">${escapeHtml(formatProgressListLabel(p))}</button><div class="workout-progress-inline-detail" style="display:none" aria-live="polite"></div></li>`
        )
        .join('');
    }
    if (count) {
      count.hidden = total === 0;
      count.textContent =
        total === 0
          ? ''
          : visible.length < total
            ? `Showing ${visible.length} of ${total} sessions`
            : `Showing all ${total} session${total === 1 ? '' : 's'}`;
    }
    if (more) {
      const remaining = total - visible.length;
      more.hidden = remaining <= 0;
      more.textContent = remaining > 0 ? `Load more (${remaining} remaining)` : 'Load more';
    }
  }

  async function loadProgressList() {
    const ws = window.workoutStore;
    const list = $('view-progress-list');
    if (!ws || !list) return;
    try {
      const rawPaths = await ws.collectAllSessionPaths();
      const withWork = [];
      for (const p of rawPaths) {
        const sess = await ws.loadSessionByPath(p);
        if (ws.sessionRecordHasWork(sess)) withWork.push(p);
      }
      withWork.sort((a, b) => pathToSortTime(b) - pathToSortTime(a));
      state.progressPaths = withWork;
      state.progressFromServer = !!(window.storage && window.storage._firebaseReady);
      renderProgressList();
    } catch (e) {
      console.error('openProgressModal', e);
      state.progressFromServer = false;
      state.progressPaths = [];
      list.innerHTML = '<li class="workout-progress-empty">Could not load sessions.</li>';
      const more = $('view-progress-more');
      if (more) more.hidden = true;
      const count = $('view-progress-count');
      if (count) count.hidden = true;
    }
  }

  async function openProgressModal() {
    state.progressSelectedPath = null;
    state.progressPaths = [];
    state.progressVisibleCount = PROGRESS_PAGE_SIZE;
    state.progressFromServer = false;
    const list = $('view-progress-list');
    const more = $('view-progress-more');
    if (list) list.innerHTML = '<li class="workout-progress-empty">Loading sessions…</li>';
    if (more) more.hidden = true;
    openModal($('view-progress-modal'));
    await loadProgressList();
  }

  function loadMoreProgress() {
    if (state.progressVisibleCount >= state.progressPaths.length) return;
    state.progressVisibleCount += PROGRESS_PAGE_SIZE;
    state.progressSelectedPath = null;
    renderProgressList();
  }

  function onProgressListClick(e) {
    const btn = e.target.closest('.workout-progress-item[data-session-path]');
    if (!btn) return;
    const path = btn.getAttribute('data-session-path');
    const li = btn.closest('.workout-progress-li');
    if (!li) return;
    void toggleProgressRow(path, li);
  }

  function closeProgressModal() {
    state.progressSelectedPath = null;
    closeModal($('view-progress-modal'));
  }

  async function exportAllWorkoutSessions() {
    const ws = window.workoutStore;
    if (!ws || typeof ws.exportAllWorkoutSessionsJson !== 'function') {
      alert('Export is not available.');
      return;
    }
    const btn = $('view-progress-export-btn');
    const prevText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Exporting…';
    }
    try {
      const data = await ws.exportAllWorkoutSessionsJson();
      const json = JSON.stringify(data, null, 2);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `workout-sessions-export-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      alert('Export failed. Try again after signing in, or check the browser console.');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevText || 'Export all sessions';
      }
    }
  }

  function bindNavToggle() {
    const header = document.querySelector('.header');
    const btn = $('nav-toggle');
    const nav = document.querySelector('.app-nav');
    const root = document.documentElement;
    if (!btn || !header) return;

    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', () => {
      const openLocal = header.classList.toggle('nav-open');
      const openGlobal = root.classList.toggle('nav-open');
      btn.setAttribute('aria-expanded', String(openLocal || openGlobal));
    });

    nav &&
      nav.addEventListener('click', (e) => {
        if (e.target.tagName === 'A') {
          header.classList.remove('nav-open');
          root.classList.remove('nav-open');
          btn.setAttribute('aria-expanded', 'false');
        }
      });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if ($('log-workout-modal') && $('log-workout-modal').style.display === 'flex') {
          if (typeof window.closeLogWorkoutModal === 'function') window.closeLogWorkoutModal();
          return;
        }
        if ($('workout-session-overlay') && $('workout-session-overlay').style.display === 'flex') {
          closeSessionOverlay();
          return;
        }
        if ($('edit-workout-day-modal') && $('edit-workout-day-modal').style.display === 'flex') {
          closeEditModal();
          return;
        }
        if ($('view-progress-modal') && $('view-progress-modal').style.display === 'flex') {
          closeProgressModal();
          return;
        }
        header.classList.remove('nav-open');
        root.classList.remove('nav-open');
        btn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  function initWorkoutTrackerPage() {
    bindNavToggle();
    void loadWeightUnitPreference();
    window.addEventListener('resize', () => requestAnimationFrame(updateHistorySetLayouts));

    $('log-workout-btn') && $('log-workout-btn').addEventListener('click', () => void openLogWorkoutModal());
    $('log-workout-date') &&
      $('log-workout-date').addEventListener('change', () => {
        applySuggestedDayPlanForIso($('log-workout-date').value);
      });
    $('log-workout-modal-close') &&
      $('log-workout-modal-close').addEventListener('click', closeLogWorkoutModal);
    $('log-workout-cancel') && $('log-workout-cancel').addEventListener('click', closeLogWorkoutModal);
    $('log-workout-modal-backdrop') &&
      $('log-workout-modal-backdrop').addEventListener('click', closeLogWorkoutModal);

    $('log-workout-continue') &&
      $('log-workout-continue').addEventListener('click', async () => {
        const dateInput = $('log-workout-date');
        const iso = dateInput && dateInput.value;
        if (!iso) {
          alert('Choose a workout date.');
          return;
        }
        const dayPlan = document.querySelector('input[name="workout-day"]:checked');
        const raw = dayPlan && dayPlan.value;
        const plan = raw === 'B' || raw === 'C' ? raw : 'A';
        await openSessionOverlay(iso, plan);
      });

    $('workout-session-close') &&
      $('workout-session-close').addEventListener('click', () => closeSessionOverlay());
    $('workout-session-backdrop') &&
      $('workout-session-backdrop').addEventListener('click', () => closeSessionOverlay());

    const setForm = $('workout-set-form');
    setForm &&
      setForm.addEventListener('submit', (e) => {
        e.preventDefault();
        onSaveSet();
      });
    $('workout-save-set-cardio-btn') &&
      $('workout-save-set-cardio-btn').addEventListener('click', () => onSaveSet());
    $('workout-cancel-edit-set-btn') &&
      $('workout-cancel-edit-set-btn').addEventListener('click', () => cancelEditSet());
    $('workout-next-exercise-btn') &&
      $('workout-next-exercise-btn').addEventListener('click', () => onNextExercise());
    $('workout-prev-exercise-btn') &&
      $('workout-prev-exercise-btn').addEventListener('click', () => onPrevExercise());

    $('workout-change-date-btn') &&
      $('workout-change-date-btn').addEventListener('click', () => {
        const p = $('workout-change-date-panel');
        if (p && p.style.display !== 'none') closeChangeDatePanel();
        else openChangeDatePanel();
      });
    $('workout-change-date-apply') &&
      $('workout-change-date-apply').addEventListener('click', () => applyWorkoutSessionDateChange());
    $('workout-change-date-cancel') &&
      $('workout-change-date-cancel').addEventListener('click', () => closeChangeDatePanel());

    const weightInput = $('workout-weight-input');
    const repsInput = $('workout-reps-input');
    if (weightInput) {
      weightInput.addEventListener('input', () => updateWeightConversionHint());
      weightInput.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (repsInput) repsInput.focus();
      });
    }

    $('workout-weight-unit-kg') &&
      $('workout-weight-unit-kg').addEventListener('click', () => {
        void applyWeightUnit('kg');
      });
    $('workout-weight-unit-lbs') &&
      $('workout-weight-unit-lbs').addEventListener('click', () => {
        void applyWeightUnit('lbs');
      });
    if (repsInput) {
      repsInput.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        onSaveSet();
      });
    }

    const cardioMin = $('workout-cardio-minutes');
    const cardioSel = $('workout-cardio-activity');
    const cardioOther = $('workout-cardio-other');
    if (cardioMin) {
      cardioMin.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (cardioSel) cardioSel.focus();
      });
    }
    if (cardioSel) {
      cardioSel.addEventListener('change', () => syncCardioOtherVisibility());
      cardioSel.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (cardioSel.value === '__other__') {
          if (cardioOther) cardioOther.focus();
        } else {
          onSaveSet();
        }
      });
    }
    if (cardioOther) {
      cardioOther.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        onSaveSet();
      });
    }

    const setsUl = $('workout-sets-today');
    setsUl &&
      setsUl.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-set-del]');
        if (delBtn) {
          e.preventDefault();
          deleteSetAtIndex(+delBtn.getAttribute('data-set-del'));
          return;
        }
        const editBtn = e.target.closest('[data-set-index]');
        if (editBtn) {
          beginEditSet(+editBtn.getAttribute('data-set-index'));
        }
      });

    const outlineList = $('workout-day-outline-list');
    outlineList &&
      outlineList.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-outline-index]');
        if (!btn) return;
        const i = +btn.getAttribute('data-outline-index');
        if (Number.isNaN(i) || i < 0 || i >= state.session.exercises.length) return;
        if (i === state.session.currentIndex) return;
        state.session.currentIndex = i;
        state.editingSetIndex = null;
        clearWorkoutInputs();
        renderSessionUI();
        persistSession();
      });

    $('view-progress-list') &&
      $('view-progress-list').addEventListener('click', onProgressListClick);
    $('workout-history-more') &&
      $('workout-history-more').addEventListener('click', () => {
        const hist = state.historyListForPanel || [];
        if (state.historyCollapsed) {
          state.historyCollapsed = false;
          state.historyShowAll = false;
        } else if (state.historyShowAll) {
          state.historyShowAll = false;
        } else if (hist.length > 3) {
          state.historyShowAll = true;
        }
        renderHistoryPanelBody();
      });
    $('workout-history-close') && $('workout-history-close').addEventListener('click', closeHistory);
    $('workout-add-oneoff-btn') &&
      $('workout-add-oneoff-btn').addEventListener('click', () => onAddOneOff());

    $('edit-workout-day-btn') &&
      $('edit-workout-day-btn').addEventListener('click', () => {
        openEditModal();
      });
    $('edit-workout-day-close') &&
      $('edit-workout-day-close').addEventListener('click', () => closeEditModal());
    $('edit-workout-day-backdrop') &&
      $('edit-workout-day-backdrop').addEventListener('click', () => closeEditModal());
    $('edit-workout-cancel') &&
      $('edit-workout-cancel').addEventListener('click', () => closeEditModal());
    $('edit-workout-save') && $('edit-workout-save').addEventListener('click', () => saveEditModal());
    $('edit-workout-add') &&
      $('edit-workout-add').addEventListener('click', () => {
        state.editRows = readEditRowsFromDom();
        state.editRows.push({ id: uid(), name: '' });
        renderEditList();
      });

    document.querySelectorAll('[data-edit-day]').forEach((btn) => {
      btn.addEventListener('click', () => switchEditDay(btn.getAttribute('data-edit-day')));
    });

    const editList = $('edit-workout-list');
    editList && editList.addEventListener('click', onEditListClick);

    $('edit-workout-weekday-row') &&
      $('edit-workout-weekday-row').addEventListener('click', (e) => {
        const b = e.target.closest('.edit-wd-btn');
        if (!b) return;
        b.classList.toggle('is-on');
        b.setAttribute('aria-pressed', b.classList.contains('is-on') ? 'true' : 'false');
      });

    $('view-progress-btn') &&
      $('view-progress-btn').addEventListener('click', () => openProgressModal());
    $('view-progress-more') &&
      $('view-progress-more').addEventListener('click', () => loadMoreProgress());
    $('view-progress-close') &&
      $('view-progress-close').addEventListener('click', () => closeProgressModal());
    $('view-progress-backdrop') &&
      $('view-progress-backdrop').addEventListener('click', () => closeProgressModal());
    $('view-progress-export-btn') &&
      $('view-progress-export-btn').addEventListener('click', () => exportAllWorkoutSessions());

    window.addEventListener('workout-firebase-ready', async () => {
      if (window.workoutStore) {
        state.templatesCache = await window.workoutStore.getTemplates();
      }
      await loadWeightUnitPreference();
      const progress = $('view-progress-modal');
      if (progress && progress.style.display === 'flex' && !state.progressFromServer) {
        await loadProgressList();
      }
      const ws = window.workoutStore;
      if (!state.historySyncedAfterAuth && ws) {
        if (ws._exerciseHistoryCache) ws._exerciseHistoryCache.clear();
        state.historySyncedAfterAuth = true;
        const overlay = $('workout-session-overlay');
        if (overlay && overlay.style.display === 'flex' && state.session.isoDate) {
          void refreshExerciseHistoryPanel(true);
        }
      }
    });

    setTimeout(() => {
      if (window.storage && window.storage._firebaseReady && window.workoutStore) {
        window.dispatchEvent(new CustomEvent('workout-firebase-ready'));
      }
    }, 1200);
  }

  document.addEventListener('DOMContentLoaded', initWorkoutTrackerPage);
})();
