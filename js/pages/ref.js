/* ---------- Tra cứu kanji N3 ---------- */
import { $, esc, debounce } from '../util.js';
import { loadRef } from '../data.js';

export async function render(app, route) {
  const kanji = await loadRef('kanji');
  let limit = 60;

  app.innerHTML = `
    <h1>Tra cứu Kanji N3</h1>
    <div class="search-bar">
      <input class="input" id="q" type="search" aria-label="Tìm kanji" placeholder="Tìm kanji, âm Hán Việt, nghĩa" value="${esc(route.params.q || '')}" autofocus>
      <span class="small muted" id="ref-count" aria-live="polite"></span>
    </div>
    <div class="ref-list" id="list"></div>
    <button class="btn mt" id="more" hidden>Xem thêm</button>`;

  const input = $('#q', app);
  const list = $('#list', app);
  const count = $('#ref-count', app);
  const more = $('#more', app);
  const draw = () => {
    const matches = filtered(kanji, input.value.trim());
    list.innerHTML = matches.slice(0, limit).map(card).join('');
    count.textContent = `${matches.length.toLocaleString('vi')} kết quả`;
    more.hidden = matches.length <= limit;
    if (!more.hidden) more.textContent = `Xem thêm (${matches.length - limit})`;
  };
  input.oninput = debounce(() => { limit = 60; draw(); }, 150);
  more.onclick = () => { limit += 100; draw(); };
  draw();
}

function filtered(list, q) {
  if (!q) return list;
  const raw = q.toLowerCase();
  return list.filter(x => {
    return x.kanji === q || [x.hanviet, x.meaning_vi, x.meaning_en].some(value => value?.toLowerCase().includes(raw))
      || [...(x.on || []), ...(x.kun || [])].some(r => r.includes(q));
  });
}

function card(x) {
  return `<div class="ref-card">
    <span class="ref-ja kanji">${esc(x.kanji)}</span><span>${x.hanviet ? `<b>${esc(x.hanviet)}</b> · ` : ''}${esc(x.meaning_vi || x.meaning_en || '')}${x.strokes ? ` <span class="pill">${x.strokes} nét</span>` : ''}</span>
    <div class="meta"><span class="ja">音 ${esc((x.on || []).join('・') || '—')}　訓 ${esc((x.kun || []).join('・') || '—')}</span>
      ${(x.examples || []).length ? `<div class="ja small">${x.examples.slice(0, 4).map(e => `${esc(e.word)}（${esc(e.reading || '')}）${e.meaning_vi ? ' ' + esc(e.meaning_vi) : ''}`).join('　')}</div>` : ''}</div></div>`;
}
