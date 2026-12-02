/* ---------- Từ vựng: flashcard tự thêm (từ hay sai khi làm đề), lặp lại ngắt quãng theo srs.js ----------
   - Từ mới thêm đến hạn ngay hôm nay; thêm lại một từ đã học = vừa sai lại → ôn lại từ đầu.
   - Ôn đến hạn: chấm Quên / Khó / Nhớ / Dễ như "Xem sau" (1 → 3 → 7 → 14 → 30 → 60 ngày).
     Thẻ quên quay lại sau vài thẻ trong cùng phiên đến khi nhớ; lịch chỉ ghi theo lần chấm đầu tiên.
   - Luyện thêm (hay quên / ngẫu nhiên / đang lọc): không đổi lịch, trừ thẻ bị quên → hẹn ôn ngày mai.
   - Chế độ gõ cách đọc trước khi lật (luyện 問題1: trường âm, âm đục, っ).
*/
import { $, $$, esc, pct, relDay, shuffle, debounce, normJa, toast, confirmDialog, modal, hasKanji, isKana, startOfDay, DAY } from '../util.js';
import * as store from '../store.js';
import { loadRefs } from '../data.js';
import { boxLabel, review as previewReview } from '../srs.js';
import { navigate } from '../app.js';

export async function render(app, route) {
  if (route.segs[0] === 'study') return studyPage(app);
  return homePage(app, route.params);
}

/* ---------- trạng thái ---------- */
const NEW = 'new', LEARNING = 'learning', KNOWN = 'known';
const statusOf = (v) => (!v.reps ? NEW : v.box >= 4 ? KNOWN : LEARNING);
const STATUS_LABEL = { [NEW]: 'Chưa ôn', [LEARNING]: 'Đang học', [KNOWN]: 'Gần thuộc' };
const STATUS_CLASS = { [NEW]: '', [LEARNING]: 'warn', [KNOWN]: 'good' };
const statusPill = (v) => `<span class="pill ${STATUS_CLASS[statusOf(v)]}">${STATUS_LABEL[statusOf(v)]}</span>`;
const isDue = (v) => v.due <= Date.now();
const isWeak = (v) => (v.lapses || 0) > 0 && v.box < 4;
const changed = () => document.dispatchEvent(new CustomEvent('vocab-changed'));

function counts() {
  const all = store.allVocab();
  const c = { all: all.length, due: 0, weak: 0, [NEW]: 0, [LEARNING]: 0, [KNOWN]: 0 };
  for (const v of all) { c[statusOf(v)]++; if (isDue(v)) c.due++; if (isWeak(v)) c.weak++; }
  return c;
}

/* ---------- so khớp cách đọc ---------- */
const hira = (s) => (s || '').replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
const normAns = (s) => hira(normJa(s)).toLowerCase();
/** "かいぜん・かいせん" / "a, b" → các cách đọc đã chuẩn hoá (tách trước khi normJa xoá dấu ・、). */
const readingsOf = (r) => (r || '').split(/[・、,，/／;；|]|\s+/).map(normAns).filter(Boolean);

/* ---------- từ điển N3 để gợi ý cách đọc / nghĩa ---------- */
let dict = null;
async function getDict() {
  if (dict) return dict;
  const { vocab } = await loadRefs();
  const byWord = new Map(), byReading = new Map();
  const add = (m, k, x) => { if (!k) return; if (!m.has(k)) m.set(k, []); m.get(k).push(x); };
  for (const x of vocab) { add(byWord, normJa(x.word), x); add(byReading, normAns(x.reading), x); }
  dict = { byWord, byReading };
  return dict;
}
/** {exact: khớp mặt chữ, list: các gợi ý (tối đa 6)} */
function lookup(w) {
  if (!dict || !w.trim()) return { exact: [], list: [] };
  const exact = dict.byWord.get(normJa(w)) || [];
  const byR = isKana(w) ? (dict.byReading.get(normAns(w)) || []) : [];
  const seen = new Set(), list = [];
  for (const x of [...exact, ...byR]) {
    const k = x.word + '|' + x.reading;
    if (!seen.has(k)) { seen.add(k); list.push(x); }
  }
  return { exact, list: list.slice(0, 6) };
}
const dictMeaning = (x) => x.meaning_vi || x.meaning_en || '';

/* ---------- nhập nhiều dòng ---------- */
/** Mỗi dòng một từ: "từ<TAB>đọc<TAB>nghĩa", "từ | đọc | nghĩa | ví dụ | ghi chú", "từ（đọc）nghĩa" hoặc "từ, đọc, nghĩa". */
function parseBulk(text) {
  const out = [];
  for (const line of text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    let w = '', r = '', m = '', ex = '', note = '';
    let mm;
    if (/[\t|]/.test(line)) {
      [w = '', r = '', m = '', ex = '', note = ''] = line.split(/\s*[\t|]\s*/);
    } else if ((mm = line.match(/^([^\s（(,，:：]+)\s*[（(]([^）)]+)[）)]\s*[:：\-–—,，]?\s*(.*)$/))) {
      [, w, r, m] = mm;
    } else {
      const parts = line.split(/\s*[,，:：]\s*/);
      w = parts[0];
      if (parts[1] && isKana(parts[1])) { r = parts[1]; m = parts.slice(2).join(', '); } else m = parts.slice(1).join(', ');
    }
    // cột 2 không phải kana và không có cột nghĩa → đó là nghĩa
    if (r && !m && !isKana(r)) { m = r; r = ''; }
    if (!w) continue;
    const hit = lookup(w).exact[0];
    if (hit) { r = r || hit.reading || ''; m = m || dictMeaning(hit); }
    out.push({ w, r, m, ex, note });
  }
  return out;
}

/* ---------- form một thẻ ---------- */
const formHTML = (v = {}) => `
  <label class="field"><span>Từ (chữ Hán hoặc kana) <b style="color:var(--bad)">*</b></span>
    <input class="input ja vc-in-w" name="w" value="${esc(v.w || '')}" autocomplete="off" spellcheck="false" lang="ja" placeholder="vd: 改善"></label>
  <div class="vc-sugg small" data-sugg></div>
  <div class="vc-row2">
    <label class="field"><span>Cách đọc</span><input class="input ja" name="r" value="${esc(v.r || '')}" autocomplete="off" spellcheck="false" lang="ja" placeholder="かいぜん"></label>
    <label class="field"><span>Nghĩa <b style="color:var(--bad)">*</b></span><input class="input" name="m" value="${esc(v.m || '')}" autocomplete="off" placeholder="cải thiện"></label>
  </div>
  <label class="field"><span>Ví dụ / câu gặp trong đề <span class="muted small">(không bắt buộc)</span></span>
    <textarea class="input ja" name="ex" rows="2" placeholder="サービスの質を改善する。">${esc(v.ex || '')}</textarea></label>
  <label class="field"><span>Ghi chú <span class="muted small">(không bắt buộc)</span></span>
    <input class="input" name="note" value="${esc(v.note || '')}" autocomplete="off" placeholder="vd: hay nhầm với 改正 (sửa luật)"></label>`;
const readForm = (el) => Object.fromEntries(['w', 'r', 'm', 'ex', 'note'].map(k => [k, $(`[name="${k}"]`, el).value.trim()]));

/** Gợi ý từ điển + cảnh báo từ đã có, cho một form. selfId: thẻ đang sửa (không tự cảnh báo trùng). */
function wireForm(el, { selfId = null, autofill = true } = {}) {
  const w = $('[name="w"]', el), r = $('[name="r"]', el), m = $('[name="m"]', el), sugg = $('[data-sugg]', el);
  const edited = { r: !!r.value, m: !!m.value };
  r.addEventListener('input', () => { edited.r = !!r.value; });
  m.addEventListener('input', () => { edited.m = !!m.value; });
  const fill = (x) => { w.value = x.word; r.value = x.reading || ''; m.value = dictMeaning(x); edited.r = edited.m = false; paint(); };
  const paint = () => {
    const word = w.value.trim();
    const have = word ? store.findVocab(word) : null;
    const { exact, list } = lookup(word);
    if (autofill && exact.length === 1) {
      if (!edited.r) r.value = exact[0].reading || '';
      if (!edited.m) m.value = dictMeaning(exact[0]);
    }
    const dup = have && have.id !== selfId
      ? `<div class="vc-dup">Đã có trong thẻ: <b class="ja">${esc(have.w)}</b> ${have.r ? `<span class="ja">（${esc(have.r)}）</span>` : ''} · ${statusPill(have)}${have.lapses ? ` · quên ${have.lapses} lần` : ''}${!selfId && have.reps ? ' — thêm lại sẽ <b>ôn lại từ đầu</b>, ngay hôm nay.' : ''}</div>` : '';
    const opts = list.filter(x => !(exact.length === 1 && x === exact[0]));
    sugg.innerHTML = dup + (opts.length ? `<span class="muted">Từ điển N3:</span> ${opts.map((x, i) => `<button type="button" class="btn btn-sm" data-pick="${i}"><span class="ja">${esc(x.word)}（${esc(x.reading || '')}）</span> ${esc(trunc(dictMeaning(x), 30))}</button>`).join(' ')}` : '')
      + (exact.length === 1 && autofill ? `<span class="muted">✓ Đã điền cách đọc &amp; nghĩa theo từ điển N3, sửa lại nếu cần.</span>` : '');
    $$('[data-pick]', sugg).forEach(b => b.onclick = () => fill(opts[+b.dataset.pick]));
  };
  w.addEventListener('input', debounce(paint, 180));
  getDict().then(() => { if (w.value.trim()) paint(); }).catch(() => { /* không có từ điển vẫn dùng được */ });
  return { reset: () => { edited.r = edited.m = false; sugg.innerHTML = ''; }, paint };
}
const trunc = (s, n) => { const t = (s || '').replace(/\s+/g, ' '); return t.length > n ? t.slice(0, n) + '…' : t; };

/** Modal sửa thẻ; gọi onDone() sau khi lưu / xoá. */
function editModal(id, onDone) {
  const v = store.vocabOf(id);
  if (!v) return;
  const { el, close } = modal(`
    <h3 style="margin-top:0">Sửa thẻ</h3>
    <form id="vc-edit">${formHTML(v)}
      <p class="small muted">${v.reps ? `${esc(boxLabel(v.box))} · ôn ${esc(relDay(v.due))}${v.lapses ? ` · quên ${v.lapses} lần` : ''}` : 'Chưa ôn lần nào'}</p>
      <div class="row between">
        <div class="row"><button type="button" class="btn btn-ghost btn-sm" id="vc-del" style="color:var(--bad)">Xoá thẻ</button>
          ${v.reps ? '<button type="button" class="btn btn-ghost btn-sm" id="vc-reset" title="Coi như thẻ mới, đến hạn hôm nay">Học lại từ đầu</button>' : ''}</div>
        <div class="row"><button type="button" class="btn" data-close>Huỷ</button><button class="btn btn-primary">Lưu</button></div>
      </div>
    </form>`);
  wireForm(el, { selfId: id, autofill: false });
  $('#vc-edit', el).onsubmit = (e) => {
    e.preventDefault();
    const f = readForm(el);
    if (!f.w) { toast('Chưa có từ'); return; }
    store.updateVocab(id, f); changed(); close(); onDone?.();
  };
  $('#vc-del', el).onclick = async () => {
    close();
    if (await confirmDialog({ title: `Xoá thẻ「${v.w}」?`, body: 'Lịch ôn của thẻ này cũng bị xoá.', ok: 'Xoá', danger: true })) {
      store.deleteVocab(id); changed(); toast('Đã xoá thẻ');
    }
    onDone?.();
  };
  $('#vc-reset', el)?.addEventListener('click', () => {
    const f = readForm(el);
    if (f.w) store.updateVocab(id, f);
    store.restartVocab(id); changed(); close(); toast('Thẻ sẽ được ôn lại ngay hôm nay'); onDone?.();
  });
  $('[name="w"]', el).focus();
}

/* ---------- tuỳ chọn ôn (riêng từng máy) ---------- */
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const ssSet = (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } };

/* ---------- trang chính ---------- */
function homePage(app, params) {
  let query = params.q || '';
  let filter = params.f || '';
  let limit = 80;
  let front = lsGet('vc-front', 'word');
  let typing = lsGet('vc-typing', '1') === '1';

  app.innerHTML = `
    <h1 style="margin-bottom:.1em">Từ vựng</h1>
    <p class="muted" style="margin-top:0">Làm đề sai từ nào thì thêm từ đó vào đây. Từ mới thêm được ôn <b>ngay hôm nay</b>, rồi giãn dần 1 → 3 → 7 → 14 → 30 → 60 ngày theo mức bạn nhớ (giống "Xem sau").</p>
    <div class="grid-tiles mt" id="vc-tiles"></div>
    <div class="grid-2 mt" style="align-items:start">
      <div class="card">
        <h3 style="margin-top:0">＋ Thêm từ</h3>
        <form id="vc-add">${formHTML()}
          <div class="row"><button class="btn btn-primary">Thêm thẻ</button><span class="small muted">Enter để thêm · Ctrl+Enter trong ô ví dụ</span></div>
        </form>
        <details class="mt"><summary><b>Thêm nhiều từ một lúc</b> <span class="small muted">(dán từ Excel / ghi chú)</span></summary>
          <p class="small muted">Mỗi dòng một từ. Các kiểu viết được: <span class="ja">改善, かいぜん, cải thiện</span> · <span class="ja">改善（かいぜん）cải thiện</span> · cột cách nhau bằng Tab hoặc <code>|</code>: từ | cách đọc | nghĩa | ví dụ | ghi chú. Chỉ ghi từ thì cách đọc &amp; nghĩa lấy theo từ điển N3 (nếu có).</p>
          <textarea class="input ja" id="vc-bulk" rows="6" placeholder="改善, かいぜん, cải thiện&#10;延期（えんき）hoãn lại&#10;手間"></textarea>
          <div class="row mt"><button class="btn" id="vc-bulk-go">Thêm các từ này</button><span class="small muted" id="vc-bulk-info"></span></div>
        </details>
      </div>
      <div class="card" id="vc-study"></div>
    </div>
    <div class="card mt">
      <div class="row between"><h3 style="margin:0">Thẻ của bạn</h3><button class="btn btn-sm" id="vc-drill-list">Luyện các từ đang hiện</button></div>
      <div class="search-bar mt">
        <input class="input" id="vc-q" type="search" placeholder="Tìm từ, cách đọc, nghĩa, ghi chú" value="${esc(query)}">
        <select class="input" id="vc-f" style="max-width:180px">${[['', 'Mọi trạng thái'], ['due', 'Đến hạn'], [NEW, 'Chưa ôn'], [LEARNING, 'Đang học'], [KNOWN, 'Gần thuộc'], ['weak', 'Hay quên']].map(([v, l]) => `<option value="${v}" ${v === filter ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <span class="small muted" id="vc-cnt" style="align-self:center"></span>
      </div>
      <div class="ref-list" id="vc-list"></div><div id="vc-more"></div>
    </div>`;

  const paintTiles = () => {
    const c = counts();
    $('#vc-tiles', app).innerHTML = `
      <div class="tile"><div class="label">Đến hạn ôn</div><div class="value" style="color:${c.due ? 'var(--bad)' : 'inherit'}">${c.due}</div></div>
      <div class="tile"><div class="label">Chưa ôn lần nào</div><div class="value">${c[NEW]}</div></div>
      <div class="tile"><div class="label">Đang học</div><div class="value">${c[LEARNING]}</div><div class="sub">hay quên: ${c.weak}</div></div>
      <div class="tile"><div class="label">Gần thuộc (≥ 1 tháng)</div><div class="value">${c[KNOWN]}</div><div class="progress-line mt"><i style="width:${pct(c[KNOWN], c.all)}%"></i></div></div>`;
    return c;
  };

  const paintStudy = (c) => {
    const box = $('#vc-study', app);
    box.innerHTML = `
      <h3 style="margin-top:0">Ôn thẻ</h3>
      <div class="row"><span class="small muted">Mặt trước:</span>
        <div class="seg">${[['word', 'Từ → nghĩa'], ['meaning', 'Nghĩa → từ'], ['mix', 'Trộn']].map(([k, l]) => `<button data-front="${k}" class="${front === k ? 'active' : ''}">${l}</button>`).join('')}</div></div>
      <label class="row mt small" style="cursor:pointer"><input type="checkbox" id="vc-typing" ${typing ? 'checked' : ''}> Gõ cách đọc trước khi lật <span class="muted">(luyện 問題1: trường âm, âm đục, っ)</span></label>
      <div class="row mt">
        <button class="btn btn-primary btn-lg" data-deck="due" ${c.due ? '' : 'disabled'}>Ôn đến hạn (${c.due})</button>
      </div>
      <p class="small muted">Chấm <b>Quên / Khó / Nhớ / Dễ</b> sau khi lật (phím 1–4). Thẻ quên quay lại ngay trong phiên đến khi nhớ, và được hẹn ôn lại ngày mai.</p>
      <div class="small muted" style="margin-top:.75rem">Luyện thêm <span class="small">(không đổi lịch ôn, chỉ từ bị quên mới hẹn lại ngày mai)</span>:</div>
      <div class="row" style="margin-top:.4rem">
        <button class="btn" data-deck="weak" ${c.weak ? '' : 'disabled'}>Hay quên (${c.weak})</button>
        <button class="btn" data-deck="random" ${c.all ? '' : 'disabled'}>Ngẫu nhiên 20</button>
        <button class="btn" data-deck="all" ${c.all ? '' : 'disabled'}>Tất cả (${c.all})</button>
      </div>
      ${c.all ? '' : '<p class="empty small">Chưa có thẻ nào. Thêm từ đầu tiên ở khung bên trái.</p>'}`;
    $$('[data-front]', box).forEach(b => b.onclick = () => { front = b.dataset.front; lsSet('vc-front', front); paintStudy(c); });
    $('#vc-typing', box).onchange = (e) => { typing = e.target.checked; lsSet('vc-typing', typing ? '1' : '0'); };
    $$('[data-deck]', box).forEach(b => b.onclick = () => start(b.dataset.deck));
  };

  const start = (mode, ids = null) => {
    const all = store.allVocab();
    let title = '', practice = true;
    if (mode === 'due') { ids = store.dueVocab().map(v => v.id); title = 'Ôn đến hạn'; practice = false; }
    else if (mode === 'weak') { ids = all.filter(isWeak).sort((a, b) => b.lapses - a.lapses).map(v => v.id); title = 'Hay quên'; }
    else if (mode === 'random') { ids = shuffle(all).slice(0, 20).map(v => v.id); title = 'Ngẫu nhiên 20'; }
    else if (mode === 'all') { ids = shuffle(all).map(v => v.id); title = 'Tất cả thẻ'; }
    else title = 'Các từ đang lọc';
    if (!ids || !ids.length) { toast('Bộ thẻ này đang trống'); return; }
    ssSet('vc-deck', JSON.stringify({ ids, title, practice, front, typing }));
    navigate('#/vocab/study');
  };

  const filteredList = () => {
    const raw = query.trim().toLowerCase(), n = normJa(query);
    return store.allVocab()
      .filter(v => {
        if (filter === 'due' ? !isDue(v) : filter === 'weak' ? !isWeak(v) : filter && statusOf(v) !== filter) return false;
        if (!raw) return true;
        return (n && (normJa(v.w).includes(n) || normJa(v.r).includes(n) || normAns(v.r).includes(normAns(query))))
          || (v.m || '').toLowerCase().includes(raw) || (v.note || '').toLowerCase().includes(raw) || (v.ex || '').includes(query.trim());
      })
      .sort((a, b) => (b.added || 0) - (a.added || 0));
  };

  const paintList = () => {
    const list = filteredList();
    $('#vc-cnt', app).textContent = `${list.length} thẻ`;
    $('#vc-list', app).innerHTML = list.slice(0, limit).map(v => `
      <div class="ref-card vc-item">
        <span class="ref-ja">${esc(v.w)}</span>
        <span><span class="ja muted">${esc(v.r || '')}</span> ${esc(v.m || '')} ${statusPill(v)}${isDue(v) ? ' <span class="pill bad">đến hạn</span>' : ''}</span>
        <div class="meta small">
          ${v.ex ? `<div class="ja">${esc(v.ex)}</div>` : ''}${v.note ? `<div>📝 ${esc(v.note)}</div>` : ''}
          <div class="row between"><span class="muted">${v.reps ? `${esc(boxLabel(v.box))} · ôn ${esc(relDay(v.due))}` : 'Chưa ôn'}${v.lapses ? ` · quên ${v.lapses} lần` : ''}</span>
            <button class="btn btn-ghost btn-sm" data-edit="${esc(v.id)}">Sửa</button></div>
        </div>
      </div>`).join('') || `<p class="empty">${store.allVocab().length ? 'Không có thẻ nào khớp.' : 'Chưa có thẻ nào.'}</p>`;
    $('#vc-more', app).innerHTML = list.length > limit ? `<button class="btn mt" id="vc-more-btn">Xem thêm (${list.length - limit})</button>` : '';
    $('#vc-more-btn', app)?.addEventListener('click', () => { limit += 100; paintList(); });
    $$('[data-edit]', app).forEach(b => b.onclick = () => editModal(b.dataset.edit, refresh));
  };

  const refresh = () => { paintStudy(paintTiles()); paintList(); };

  /* thêm một thẻ */
  const form = $('#vc-add', app);
  const wired = wireForm(form);
  const add = () => {
    const f = readForm(form);
    if (!f.w) { toast('Điền từ cần nhớ'); $('[name="w"]', form).focus(); return; }
    if (!f.m && !f.r) { toast('Điền nghĩa (hoặc cách đọc) cho từ này'); $('[name="m"]', form).focus(); return; }
    const before = store.findVocab(f.w, f.r);
    store.addVocab(f); changed();
    toast(!before ? `Đã thêm「${f.w}」· ôn ngay hôm nay` : before.reps ? `「${f.w}」đã có — đặt lại để ôn từ đầu, ngay hôm nay` : `「${f.w}」đã có trong thẻ`);
    form.reset(); wired.reset();
    $('[name="w"]', form).focus();
    refresh();
  };
  form.onsubmit = (e) => { e.preventDefault(); add(); };
  $('[name="ex"]', form).addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); } });

  /* thêm nhiều thẻ */
  const bulk = $('#vc-bulk', app);
  const bulkInfo = () => {
    const rows = parseBulk(bulk.value);
    const noMean = rows.filter(r => !r.m).length;
    $('#vc-bulk-info', app).textContent = rows.length ? `${rows.length} từ${noMean ? ` · ${noMean} từ chưa có nghĩa (thêm xong sửa sau được)` : ''}` : '';
  };
  bulk.addEventListener('input', debounce(bulkInfo, 250));
  getDict().then(bulkInfo).catch(() => {});
  $('#vc-bulk-go', app).onclick = () => {
    const rows = parseBulk(bulk.value);
    if (!rows.length) { toast('Chưa có dòng nào'); return; }
    const res = store.addVocab(rows); changed();
    const fresh = res.filter(r => !r.existed).length;
    toast(`Đã thêm ${fresh} từ mới${res.length - fresh ? ` · ${res.length - fresh} từ đã có (từ đã học sẽ ôn lại từ đầu)` : ''}`, 3500);
    bulk.value = ''; bulkInfo(); refresh();
  };

  $('#vc-q', app).oninput = debounce((e) => { query = e.target.value; limit = 80; paintList(); }, 150);
  $('#vc-f', app).onchange = (e) => { filter = e.target.value; limit = 80; paintList(); };
  $('#vc-drill-list', app).onclick = () => start('list', shuffle(filteredList()).map(v => v.id));

  const onChanged = () => { paintTiles(); };
  document.addEventListener('vocab-changed', onChanged);
  refresh();
  if (!store.allVocab().length) $('[name="w"]', form).focus();
  return () => document.removeEventListener('vocab-changed', onChanged);
}

/* ---------- phiên ôn thẻ ---------- */
const GRADES = [
  { g: 'again', label: 'Quên', cls: 'btn-danger' },
  { g: 'hard', label: 'Khó', cls: '' },
  { g: 'good', label: 'Nhớ', cls: '' },
  { g: 'easy', label: 'Dễ', cls: '' },
];
function gapLabel(card, g) {
  const days = Math.round((previewReview(card, g).due - startOfDay()) / DAY);
  if (days <= 1) return 'ngày mai';
  if (days === 7) return '1 tuần';
  if (days === 14) return '2 tuần';
  if (days === 30) return '1 tháng';
  if (days === 60) return '2 tháng';
  return `${days} ngày`;
}

function studyPage(app) {
  let cfg = null;
  try { cfg = JSON.parse(sessionStorage.getItem('vc-deck') || 'null'); } catch { /* ignore */ }
  const total = (cfg?.ids || []).filter(id => store.vocabOf(id));
  if (!total.length) { navigate('#/vocab'); return; }

  const queue = total.slice();
  const failed = new Set();   // quên ít nhất 1 lần trong phiên
  const settled = new Set();  // đã nhớ xong trong phiên
  const side = {};            // mặt trước của từng thẻ (cố định trong phiên)
  const tally = { again: 0, hard: 0, good: 0, easy: 0 };
  let flipped = false, typed = null, typedOk = null;

  const sideOf = (v) => {
    if (!side[v.id]) side[v.id] = cfg.front === 'mix' ? (Math.random() < 0.5 ? 'word' : 'meaning') : (cfg.front || 'word');
    return side[v.id] === 'meaning' && !v.m ? 'word' : side[v.id];
  };
  const answersOf = (v, s) => (s === 'word' ? readingsOf(v.r) : [normAns(v.w), ...readingsOf(v.r)]);
  const canType = (v, s) => cfg.typing && (s === 'word' ? hasKanji(v.w) && readingsOf(v.r).length > 0 : !!v.w);
  const suggested = () => (typedOk === false ? 'again' : 'good');

  const draw = () => {
    while (queue.length && !store.vocabOf(queue[0])) queue.shift(); // thẻ vừa bị xoá
    if (!queue.length) return summary();
    const v = { id: queue[0], ...store.vocabOf(queue[0]) };
    const s = sideOf(v);
    const typeMode = canType(v, s);
    const again = failed.has(v.id);
    const twoButtons = cfg.practice || again;

    app.innerHTML = `
      <div class="test-bar">
        <div><div class="small muted">Từ vựng · ${esc(cfg.title || '')}${cfg.practice ? ' · luyện thêm' : ''}</div><b>${settled.size} / ${total.length}</b> <span class="small muted">· còn ${queue.length} lượt · quên ${tally.again}</span></div>
        <div class="row"><a class="btn btn-sm" href="#/vocab">Dừng</a></div>
        <div class="progress-line"><i style="width:${pct(settled.size, total.length)}%"></i></div>
      </div>
      <div class="card gr-card vc-card" id="flash" ${flipped ? '' : 'tabindex="0" role="button" aria-label="Lật thẻ"'}>
        ${!flipped ? `
          <div class="small muted" style="text-align:center">${v.reps ? esc(boxLabel(v.box)) : 'Thẻ mới'}${v.lapses ? ` · đã quên ${v.lapses} lần` : ''}${again ? ' · <b style="color:var(--bad)">vừa quên</b>' : ''}</div>
          <div class="gr-front ${s === 'word' ? 'ja vc-big' : ''}">${esc(s === 'word' ? v.w : v.m)}</div>
          ${typeMode ? `
            <form id="vc-type" class="vc-type">
              <input class="input ja" id="vc-ans" autocomplete="off" autocapitalize="off" spellcheck="false" lang="ja" placeholder="${s === 'word' ? 'Gõ cách đọc (hiragana)' : 'Gõ từ (chữ Hán hoặc cách đọc)'}">
              <button class="btn btn-primary">Kiểm tra</button>
            </form>
            <p class="small muted" style="text-align:center">Enter để kiểm tra · để trống rồi Enter = lật thẻ luôn</p>`
          : `<p class="small muted" style="text-align:center;margin-top:1.5rem">${s === 'word' ? 'Nhớ cách đọc và nghĩa' : 'Nhớ từ và cách đọc'}, rồi bấm để lật (Space)</p>`}`
        : `
          ${typed != null ? `<div class="vc-result ${typedOk ? 'ok' : 'bad'}">${typedOk ? '✓ Đúng' : `✗ Bạn gõ: <span class="ja">${esc(typed)}</span>`}</div>` : ''}
          <div class="vc-word ja">${esc(v.w)}</div>
          ${v.r ? `<div class="vc-reading ja">${esc(v.r)}</div>` : ''}
          <div class="vc-mean">${esc(v.m || '—')}</div>
          ${v.ex ? `<div class="gr-sec"><div class="gr-label">Ví dụ</div><div class="ja">${esc(v.ex)}</div></div>` : ''}
          ${v.note ? `<div class="gr-sec"><div class="gr-label">Ghi chú</div><div>${esc(v.note)}</div></div>` : ''}
          <div class="small muted" style="margin-top:1rem">${v.reps ? `${esc(boxLabel(v.box))} · ôn ${v.reps} lần` : 'Thẻ mới'}${v.lapses ? ` · quên ${v.lapses} lần` : ''} · <button class="linkish" id="vc-edit">Sửa thẻ</button></div>`}
      </div>
      ${flipped ? `
        <div class="row mt vc-grades" style="justify-content:center">
          ${twoButtons
            ? `<button class="btn btn-lg ${suggested() === 'again' ? 'btn-danger' : ''}" data-g="again">✗ ${again ? 'Vẫn quên' : 'Chưa nhớ'} <span class="kbd">1</span></button>
               <button class="btn btn-lg ${suggested() === 'good' ? 'btn-primary' : ''}" data-g="good">✓ Nhớ rồi <span class="kbd">3</span></button>`
            : GRADES.map((x, i) => `<button class="btn btn-lg ${x.g === suggested() ? (x.g === 'again' ? 'btn-danger' : 'btn-primary') : ''}" data-g="${x.g}">${x.label} <span class="small muted">· ${gapLabel(v, x.g)}</span> <span class="kbd">${i + 1}</span></button>`).join('')}
        </div>
        <p class="small muted" style="text-align:center">${again ? 'Thẻ này đã hẹn ôn lại ngày mai; trong phiên sẽ hỏi lại đến khi nhớ.' : cfg.practice ? 'Luyện thêm: không đổi lịch ôn; chưa nhớ thì hẹn ôn lại ngày mai.' : 'Enter = lựa chọn được tô màu.'}</p>`
        : (typeMode ? '' : '<div class="row mt" style="justify-content:center"><button class="btn btn-lg" id="flip">Lật thẻ</button></div>')}`;

    if (!flipped) {
      $('#flash', app).onclick = (e) => { if (!e.target.closest('form')) flip(); };
      $('#flip', app)?.addEventListener('click', flip);
      const tf = $('#vc-type', app);
      if (tf) {
        tf.onsubmit = (e) => {
          e.preventDefault();
          const val = $('#vc-ans', app).value.trim();
          if (val) { typed = val; typedOk = answersOf(v, s).includes(normAns(val)); }
          flip();
        };
        $('#vc-ans', app).focus();
      } else $('#flash', app).focus({ preventScroll: true });
    } else {
      $$('[data-g]', app).forEach(b => b.onclick = () => grade(b.dataset.g));
      $('#vc-edit', app).onclick = () => editModal(v.id, draw);
    }
  };

  const flip = () => { if (!flipped) { flipped = true; draw(); } };

  const grade = (g) => {
    if (!flipped) return;
    const id = queue.shift();
    if (g === 'again') {
      if (!failed.has(id)) { store.gradeVocab(id, 'again'); tally.again++; }
      failed.add(id);
      queue.splice(Math.min(queue.length, 3), 0, id); // quay lại sau vài thẻ
    } else {
      if (!failed.has(id)) { if (!cfg.practice) store.gradeVocab(id, g); tally[g]++; }
      settled.add(id);
    }
    changed();
    flipped = false; typed = null; typedOk = null;
    draw();
  };

  const summary = () => {
    const weak = [...failed].map(id => store.vocabOf(id) && { id, ...store.vocabOf(id) }).filter(Boolean);
    const left = store.dueVocab().length;
    const ok = total.length - failed.size;
    app.innerHTML = `
      <div class="card" style="max-width:680px;margin:1.5rem auto;text-align:center">
        <h2>Xong bộ thẻ 🎉</h2>
        <p>${total.length} từ · nhớ ngay <b>${ok}</b> (${pct(ok, total.length)}%) · quên <b>${weak.length}</b>${weak.length ? ' (ôn lại ngày mai)' : ''}</p>
        ${weak.length ? `<div class="mt" style="text-align:left"><b>Các từ đã quên:</b>${weak.map(v => `<div style="margin-top:.3rem"><b class="ja">${esc(v.w)}</b> <span class="ja muted">${esc(v.r || '')}</span> <span class="small">${esc(v.m || '')}</span></div>`).join('')}</div>` : ''}
        <div class="row mt" style="justify-content:center">
          ${weak.length ? '<button class="btn btn-primary" id="vc-redo">Luyện lại các từ đã quên</button>' : ''}
          ${left ? `<button class="btn ${weak.length ? '' : 'btn-primary'}" id="vc-due">Ôn tiếp đến hạn (${left})</button>` : ''}
          <a class="btn" href="#/vocab">Quay lại</a></div>
      </div>`;
    $('#vc-redo', app)?.addEventListener('click', () => {
      ssSet('vc-deck', JSON.stringify({ ...cfg, ids: weak.map(v => v.id), title: 'Từ vừa quên', practice: true }));
      studyPageRestart();
    });
    $('#vc-due', app)?.addEventListener('click', () => {
      ssSet('vc-deck', JSON.stringify({ ...cfg, ids: store.dueVocab().map(v => v.id), title: 'Ôn đến hạn', practice: false }));
      studyPageRestart();
    });
  };
  const studyPageRestart = () => { document.removeEventListener('keydown', onKey); cleanup = studyPage(app); };

  const onKey = (e) => {
    if (e.isComposing || $('#modal-root').children.length) return;
    if (e.target.matches('input,textarea,select')) return;
    if (!queue.length) return;
    if (!flipped) {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!$('#vc-ans', app)) flip(); else $('#vc-ans', app).focus(); }
      return;
    }
    const btns = $$('[data-g]', app);
    if (e.key === 'Enter') { e.preventDefault(); grade(suggested()); }
    else if (/^[1-4]$/.test(e.key)) {
      const g = GRADES[+e.key - 1].g;
      if (btns.some(b => b.dataset.g === g)) grade(g);
      else if (btns.length === 2) grade(+e.key <= 2 ? 'again' : 'good');
    }
  };
  let cleanup = () => document.removeEventListener('keydown', onKey);
  document.addEventListener('keydown', onKey);
  draw();
  return () => cleanup && cleanup();
}
