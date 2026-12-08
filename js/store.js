/* ---------- Persistent state (localStorage) ----------
   Mọi thay đổi đi qua các hàm ở đây: chúng ghi mốc thời gian (u / updatedAt / meta.*) và đánh dấu mục đã xoá
   (meta.del) để merge.js gộp được khi đồng bộ nhiều thiết bị, rồi báo cho sync.js qua onChange().
*/
import { todayKey, startOfDay, uid, normJa } from './util.js';
import * as srs from './srs.js';
import { normMeta, totals, mergeStates } from './merge.js';

const KEY = 'jlpt-n3-state-v2';
const LEGACY_KEY = 'jlpt-n3-progress';
const DEVICE_KEY = 'jlpt-n3-device';

const DEFAULTS = () => ({
  version: 2,
  settings: {
    theme: 'system',          // system | light | dark (riêng từng máy, không đồng bộ)
    examDate: '2026-12-07',
    autoSrsWrong: true,       // câu sai tự vào "Xem sau"
    showSourceExplain: true,
    dailyGoal: 20,            // số câu / ngày
    shuffleOptions: false,
  },
  stats: {},     // qid -> {n, c, last, w, u?} (compact per-question stats)
  history: [],   // finished sessions
  srs: {},       // qid -> card (+ u: lúc sửa cuối)
  gcards: {},    // mã mẫu ngữ pháp -> thẻ SRS (như srs, thêm u)
  wcards: {},    // từ láy (cách đọc) -> thẻ SRS, dùng chung cho N3 và N2
  vocab: {},     // flashcard từ vựng tự thêm: id -> {w, r, m, ex, note, + trường thẻ SRS, u}
  notes: {},     // qid -> text
  inProgress: {},// sessionId -> session
  study: {},     // học N2: activityId -> {done, c, n, best, at, wrong, u}
  daily: {},     // 'YYYY-MM-DD' -> {answered, correct, secs, by: {deviceId: {a, c, s}}}
  meta: normMeta(), // epoch, del ('coll/id' -> lúc xoá), noteAt (qid -> lúc sửa), settingsAt
});

/** Id cố định của trình duyệt này (tách khỏi state để không bị đồng bộ / nhập file ghi đè). */
export const deviceId = (() => {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) { id = 'd' + uid(); localStorage.setItem(DEVICE_KEY, id); }
    return id;
  } catch { return 'd' + uid(); }
})();

function normalize(s) {
  const d = DEFAULTS();
  return { ...d, ...s, settings: { ...d.settings, ...(s.settings || {}) }, meta: normMeta(s.meta) };
}

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch { /* ignore */ }
  try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ }
  return DEFAULTS();
}

let saveTimer;
export function save(immediate = false) {
  const doSave = () => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { console.warn('Không lưu được state', e); }
  };
  if (immediate) { clearTimeout(saveTimer); doSave(); return; }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doSave, 150);
}

/* ----- change notification (cho đồng bộ) ----- */
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** Lưu một thay đổi của người dùng và báo cho các listener. */
function commit(immediate = false) {
  save(immediate);
  for (const fn of listeners) { try { fn(); } catch (e) { console.warn(e); } }
}
const tomb = (coll, id) => { state.meta.del[`${coll}/${id}`] = Date.now(); };
const putCard = (qid, card) => { card.u = Date.now(); state.srs[qid] = card; };

export const get = () => state;
export const settings = () => state.settings;
export function setSetting(k, v) {
  state.settings[k] = v;
  if (k === 'theme') { save(); return; }
  state.meta.settingsAt = Date.now();
  commit();
}

/** Thay toàn bộ state bằng bản đã gộp từ máy chủ (không tính là thay đổi mới của người dùng). */
export function replaceState(next) { state = normalize(next); save(true); }

/* ----- per-question attempt recording ----- */
export function recordAnswer(qid, correct, { mode = 'drill', secs = 0 } = {}) {
  const now = Date.now();
  const s = state.stats[qid] || (state.stats[qid] = { n: 0, c: 0, last: 0, w: 0 });
  s.n++; if (correct) s.c++; else s.w++;
  s.last = now;

  const day = todayKey();
  const d = state.daily[day] || { answered: 0, correct: 0, secs: 0 };
  const by = d.by || { [deviceId]: { a: d.answered || 0, c: d.correct || 0, s: d.secs || 0 } };
  const me = by[deviceId] || (by[deviceId] = { a: 0, c: 0, s: 0 });
  me.a++; if (correct) me.c++; me.s += Math.round(secs);
  state.daily[day] = totals(by);

  if (!correct && state.settings.autoSrsWrong && mode !== 'srs') {
    if (!state.srs[qid]) putCard(qid, srs.newCard(now, 'wrong'));
    else if (state.srs[qid].box > 0) putCard(qid, srs.review(state.srs[qid], 'again', now));
  }
  commit();
}

export const statOf = (qid) => state.stats[qid] || null;

/* ----- SRS ----- */
export function toggleFlag(qid) {
  const now = Date.now();
  const card = state.srs[qid];
  if (card && card.flagged) {
    // bỏ cờ: nếu thẻ chỉ tồn tại vì cờ (chưa ôn lần nào) thì xoá hẳn, không thì chỉ hạ cờ
    if (card.reps === 0 && card.reason === 'flag') { delete state.srs[qid]; tomb('srs', qid); }
    else { card.flagged = false; card.u = now; }
  } else if (card) {
    card.flagged = true; card.u = now;
  } else {
    putCard(qid, srs.newCard(now, 'flag'));
  }
  commit();
  return !!(state.srs[qid] && state.srs[qid].flagged);
}
export const isFlagged = (qid) => !!(state.srs[qid] && state.srs[qid].flagged);
export const inSrs = (qid) => !!state.srs[qid];
export function removeFromSrs(qid) { delete state.srs[qid]; tomb('srs', qid); commit(); }
export function gradeSrs(qid, grade) {
  const card = state.srs[qid] || srs.newCard();
  putCard(qid, srs.review(card, grade));
  commit();
  return state.srs[qid];
}
export function dueCards(now = Date.now()) {
  return Object.entries(state.srs).filter(([, c]) => srs.isDue(c, now)).map(([qid, c]) => ({ qid, ...c }))
    .sort((a, b) => a.due - b.due);
}
export function allCards() {
  return Object.entries(state.srs).map(([qid, c]) => ({ qid, ...c })).sort((a, b) => a.due - b.due);
}

/* ----- thẻ ngữ pháp (Học thẻ): cùng lịch lặp với srs.js ----- */
export const gcardOf = (pid) => state.gcards[pid] || null;
export function gradeGrammar(pid, grade) {
  const card = state.gcards[pid] || srs.newCard(Date.now(), 'grammar');
  const next = srs.review(card, grade);
  next.u = Date.now();
  state.gcards[pid] = next;
  commit();
  return next;
}
export function resetGrammar(pid) { delete state.gcards[pid]; tomb('gcards', pid); commit(); }
export const allGrammarCards = () => Object.entries(state.gcards).map(([pid, c]) => ({ pid, ...c }));
export function dueGrammar(now = Date.now()) {
  return allGrammarCards().filter(c => srs.isDue(c, now)).sort((a, b) => a.due - b.due);
}

/* ----- thẻ từ láy: cùng lịch lặp, khoá là cách đọc của từ (N3 và N2 dùng chung một thẻ) ----- */
export const wcardOf = (wid) => state.wcards[wid] || null;
export function gradeWord(wid, grade) {
  const card = state.wcards[wid] || srs.newCard(Date.now(), 'redup');
  const next = srs.review(card, grade);
  next.u = Date.now();
  state.wcards[wid] = next;
  commit();
  return next;
}
export function resetWord(wid) { delete state.wcards[wid]; tomb('wcards', wid); commit(); }
export function dueWords(now = Date.now()) {
  return Object.entries(state.wcards).filter(([, c]) => srs.isDue(c, now)).map(([wid, c]) => ({ wid, ...c })).sort((a, b) => a.due - b.due);
}

/* ----- flashcard từ vựng (người dùng tự thêm): cùng lịch lặp với srs.js ----- */
const VFIELDS = ['w', 'r', 'm', 'ex', 'note'];
const cleanVocab = (f) => Object.fromEntries(VFIELDS.map(k => [k, String(f[k] ?? '').trim()]));
const sameWord = (a, b) => normJa(a) === normJa(b);
export const vocabOf = (id) => state.vocab[id] || null;
export const allVocab = () => Object.entries(state.vocab).map(([id, v]) => ({ id, ...v }));
/** Từ đã có (cùng mặt chữ, và cùng cách đọc nếu cả hai đều có). */
export function findVocab(w, r = '') {
  return allVocab().find(v => sameWord(v.w, w) && (!r || !v.r || sameWord(v.r, r))) || null;
}
function putVocab(fields, now) {
  const f = cleanVocab(fields);
  if (!f.w) return null;
  const hit = findVocab(f.w, f.r);
  if (hit) {
    const v = state.vocab[hit.id];
    for (const k of VFIELDS) if (f[k] && !v[k]) v[k] = f[k];
    // thêm lại một từ đã có = vừa làm sai lại → ôn lại từ đầu, ngay hôm nay
    if (v.reps > 0) { v.box = 0; v.lapses = (v.lapses || 0) + 1; v.due = startOfDay(now); }
    v.u = now;
    return { id: hit.id, existed: true };
  }
  const id = 'v' + uid();
  const { reason, flagged, ...card } = srs.newCard(now, 'vocab'); // eslint-disable-line no-unused-vars
  state.vocab[id] = { ...f, ...card, u: now };
  return { id, existed: false };
}
/** Thêm một hoặc nhiều từ; trả về [{id, existed}] (bỏ qua dòng không có từ). */
export function addVocab(list) {
  const now = Date.now();
  const out = (Array.isArray(list) ? list : [list]).map(f => putVocab(f, now)).filter(Boolean);
  if (out.length) commit();
  return out;
}
export function updateVocab(id, fields) {
  const v = state.vocab[id];
  if (!v) return;
  Object.assign(v, cleanVocab({ ...v, ...fields }), { u: Date.now() });
  commit();
}
/** Coi như thẻ mới: về hộp 0, đến hạn ngay hôm nay (giữ số lần quên). */
export function restartVocab(id) {
  const v = state.vocab[id];
  if (!v) return;
  Object.assign(v, { box: 0, due: startOfDay(), u: Date.now() });
  commit();
}
export function deleteVocab(id) { delete state.vocab[id]; tomb('vocab', id); commit(); }
export function gradeVocab(id, grade) {
  const v = state.vocab[id];
  if (!v) return null;
  const next = srs.review(v, grade);
  next.u = Date.now();
  state.vocab[id] = next;
  commit();
  return next;
}
export function dueVocab(now = Date.now()) {
  return allVocab().filter(v => srs.isDue(v, now)).sort((a, b) => a.due - b.due || (b.lapses || 0) - (a.lapses || 0));
}

/* ----- notes ----- */
export const noteOf = (qid) => state.notes[qid] || '';
export function setNote(qid, text) {
  if (text && text.trim()) {
    state.notes[qid] = text.trim(); state.meta.noteAt[qid] = Date.now();
  } else if (qid in state.notes) {
    delete state.notes[qid]; delete state.meta.noteAt[qid]; tomb('notes', qid);
  } else return;
  commit();
}

/* ----- sessions ----- */
export function saveSession(session) { session.updatedAt = Date.now(); state.inProgress[session.id] = session; commit(); }
export function getSession(id) { return state.inProgress[id] || null; }
export function deleteSession(id) { delete state.inProgress[id]; tomb('inProgress', id); commit(); }
/** Mock-test sessions only (drill keeps its own single slot in inProgress). */
export function listSessions() { return Object.values(state.inProgress).filter(s => Array.isArray(s.papers)).sort((a, b) => b.updatedAt - a.updatedAt); }

export function addHistory(entry) {
  state.history.unshift(entry);
  if (state.history.length > 300) state.history.length = 300;
  commit(true);
}
export function getHistory(id) { return state.history.find(h => h.id === id) || null; }
export function deleteHistory(id) { state.history = state.history.filter(h => h.id !== id); tomb('history', id); commit(); }

/* ----- học N2 (lộ trình 新完全マスター) ----- */
export const studyOf = (id) => state.study[id] || null;
export const studyAll = () => state.study;
/** Ghi kết quả một buổi học / luyện / kiểm tra. result: {c, n, wrong} (bỏ trống = chỉ đánh dấu đã học). */
export function setStudy(id, result = {}) {
  const now = Date.now();
  const prev = state.study[id] || {};
  const next = { ...prev, done: 1, at: now, u: now };
  if (result.n) {
    next.c = result.c; next.n = result.n; next.wrong = result.wrong || [];
    const p = result.c / result.n;
    if (!prev.best || p >= prev.best) next.best = Math.round(p * 1000) / 1000;
    next.tries = (prev.tries || 0) + 1;
  }
  state.study[id] = next;
  commit();
  return next;
}
export function clearStudy(id) { delete state.study[id]; tomb('study', id); commit(); }

/* ----- aggregates ----- */
export function streak() {
  let n = 0; let day = startOfDay();
  const has = (ts) => { const k = todayKey(new Date(ts)); return (state.daily[k]?.answered || 0) > 0; };
  if (!has(day)) day -= 86400000; // hôm nay chưa học thì tính từ hôm qua
  while (has(day)) { n++; day -= 86400000; }
  return n;
}
export function todayStats() { return state.daily[todayKey()] || { answered: 0, correct: 0, secs: 0 }; }

/* ----- migrate progress keyed by question ids that were merged into another id ----- */
export function migrateAliases(aliases, exists) {
  let moved = 0;
  const now = Date.now();
  for (const [oldId, newId] of Object.entries(aliases || {})) {
    if (exists(oldId) || !exists(newId)) continue;
    const st = state.stats[oldId];
    if (st) {
      const t = state.stats[newId] || (state.stats[newId] = { n: 0, c: 0, last: 0, w: 0 });
      t.n += st.n; t.c += st.c; t.w = (t.w || 0) + (st.w || 0); t.last = Math.max(t.last || 0, st.last || 0); t.u = now;
      delete state.stats[oldId]; tomb('stats', oldId); moved++;
    }
    if (state.srs[oldId]) {
      if (!state.srs[newId] || state.srs[oldId].due < state.srs[newId].due) putCard(newId, { ...state.srs[oldId] });
      delete state.srs[oldId]; tomb('srs', oldId); moved++;
    }
    if (state.notes[oldId]) {
      state.notes[newId] = [state.notes[newId], state.notes[oldId]].filter(Boolean).join(' / ');
      state.meta.noteAt[newId] = now;
      delete state.notes[oldId]; delete state.meta.noteAt[oldId]; tomb('notes', oldId); moved++;
    }
  }
  if (moved) commit(true);
  return moved;
}

/* ----- import / export (chuyển tiến độ giữa các máy bằng file JSON) ----- */
const LAST_EXPORT_KEY = 'jlpt-n3-last-export';
const FILE_ONLY = ['app', 'exportedAt', 'exportedFrom'];

/** Toàn bộ tiến độ (thống kê, "Xem sau" + lịch ôn, ghi chú, lịch sử, bài đang làm, số câu mỗi ngày, cài đặt). */
export function exportState() {
  const out = { app: 'jlpt-n3', exportedAt: Date.now(), exportedFrom: deviceId, ...JSON.parse(JSON.stringify(state)) };
  try { localStorage.setItem(LAST_EXPORT_KEY, String(out.exportedAt)); } catch { /* ignore */ }
  return out;
}
export function lastExportAt() {
  try { return Number(localStorage.getItem(LAST_EXPORT_KEY)) || 0; } catch { return 0; }
}

/** Kiểm tra & làm sạch nội dung file; trả về state (không còn các trường chỉ có trong file). */
export function checkFile(obj) {
  if (!obj || typeof obj !== 'object' || !obj.version || typeof obj.stats !== 'object') throw new Error('File không đúng định dạng tiến độ JLPT N3');
  const s = { ...obj };
  for (const k of FILE_ONLY) delete s[k];
  return s;
}

/** Tóm tắt nội dung một file / state để hiện trước khi nhập. */
export function summarize(obj) {
  const n = (o) => Object.keys(o || {}).length;
  return {
    answered: n(obj.stats),
    srs: n(obj.srs),
    gcards: n(obj.gcards),
    wcards: n(obj.wcards),
    vocab: n(obj.vocab),
    notes: n(obj.notes),
    tests: (obj.history || []).length,
    study: n(obj.study),
    days: Object.values(obj.daily || {}).filter(d => d && d.answered > 0).length,
    exportedAt: obj.exportedAt || 0,
  };
}

/** Nhập file kiểu GỘP: giữ tiến độ trên máy này, thêm / cập nhật theo file (mục nào sửa sau thì thắng). */
export function mergeImport(obj) {
  const incoming = checkFile(obj);
  // cùng epoch với máy này để không bị cắt bớt dữ liệu cũ: đây là gộp, không phải thay thế
  incoming.meta = { ...normMeta(incoming.meta), epoch: state.meta.epoch };
  state = normalize(mergeStates(state, incoming, { device: deviceId }));
  commit(true);
}

/** Nhập file kiểu THAY THẾ toàn bộ, kể cả trên các máy đang đồng bộ (epoch mới). */
export function importState(obj) {
  const theme = state.settings.theme;
  state = normalize(checkFile(obj));
  state.settings.theme = theme;
  state.meta.epoch = { id: uid(), at: Date.now() };
  commit(true);
}
export function resetAll() {
  state = DEFAULTS();
  state.meta.epoch = { id: uid(), at: Date.now() };
  commit(true);
}
