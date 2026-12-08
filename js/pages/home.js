/* ---------- Home: hôm nay làm gì ---------- */
import { esc, pct, daysBetween, fmtDate, fmtDuration } from '../util.js';
import * as store from '../store.js';
import { SECTIONS, PAPERS, bankStats } from '../data.js';
import { loadIndex, trackStatus, TRACK_SHORT } from '../study.js';

export async function render(app) {
  const s = store.get();
  const set = s.settings;
  const examTs = new Date(set.examDate + 'T09:00:00').getTime();
  const daysLeft = daysBetween(Date.now(), examTs);
  const today = store.todayStats();
  const sessions = store.listSessions();
  const stats = bankStats();
  const streak = store.streak();

  const recent = s.history.filter(h => h.kind !== 'drill').slice(0, 3);
  const goal = set.dailyGoal || 20;
  const goalPct = Math.min(100, pct(today.answered, goal));

  let studyCard = '';
  try { studyCard = studyTodayHTML(await loadIndex()); } catch { /* khoá N2 chưa có dữ liệu */ }

  app.innerHTML = `
    <div class="row between mb">
      <div>
        <h1 style="margin-bottom:.1em">Hôm nay, ${fmtDate(Date.now())}</h1>
        <p class="muted" style="margin:0">${daysLeft > 0 ? `Còn <b>${daysLeft} ngày</b> đến kỳ thi JLPT N3 (${fmtDate(examTs)}).` : daysLeft === 0 ? '<b>Hôm nay thi!</b> Chúc may mắn 🍀' : 'Kỳ thi đã qua. Cập nhật ngày thi mới trong Cài đặt.'}</p>
      </div>
      <div class="tile" style="min-width:160px">
        <div class="label">Mục tiêu hôm nay</div>
        <div class="value">${today.answered}<span class="muted" style="font-size:1rem"> / ${goal} câu</span></div>
        <div class="meter ${goalPct >= 100 ? 'good' : ''} mt" style="margin-top:.4rem"><i style="width:${goalPct}%"></i></div>
        <div class="sub">${today.answered ? `${pct(today.correct, today.answered)}% đúng · ${fmtDuration(today.secs)}` : 'Chưa làm câu nào'}${streak > 1 ? ` · 🔥 ${streak} ngày liên tiếp` : ''}</div>
      </div>
    </div>

    ${sessions.length ? `
    <div class="card" style="border-color:var(--primary)">
      <div class="card-title"><h2>Bài đang làm dở</h2></div>
      ${sessions.map(ss => `
        <div class="row between" style="padding:.4rem 0;border-top:1px solid var(--border)">
          <div><b>${esc(ss.title)}</b> <span class="pill">${ss.mode === 'strict' ? 'Có giờ' : 'Không giờ'}</span>
            <div class="small muted">${sessionProgress(ss)} · cập nhật ${fmtDate(ss.updatedAt, true)}</div></div>
          <a class="btn btn-primary btn-sm" href="#/test/run/${esc(ss.id)}">Tiếp tục</a>
        </div>`).join('')}
    </div>` : ''}

    ${studyCard}

    <a class="card mt" href="#/test">
      <h2>📝 Thi thử</h2>
      <p class="muted">Đề đầy đủ có giờ như thi thật, hoặc từng phần không giờ.</p>
    </a>

    <div class="grid-2 mt">
      <div class="card">
        <div class="card-title"><h2>Kết quả gần đây</h2><a class="small" href="#/progress">Xem tiến độ →</a></div>
        ${recent.length ? `<table class="tbl"><tbody>${recent.map(h => `
          <tr><td><a href="#/test/result/${esc(h.id)}">${esc(h.title)}</a><div class="small muted">${fmtDate(h.t, true)} · ${h.mode === 'strict' ? 'có giờ' : 'không giờ'}</div></td>
          <td class="num"><b>${pct(h.score.correct, h.score.total)}%</b><div class="small muted">${h.score.correct}/${h.score.total}</div></td></tr>`).join('')}</tbody></table>`
          : '<p class="empty">Chưa có kết quả nào.</p>'}
      </div>
      <div class="card">
        <div class="card-title"><h2>Ngân hàng câu hỏi</h2><a class="small" href="#/settings">Chi tiết →</a></div>
        <table class="tbl"><tbody>
          ${Object.keys(SECTIONS).map(k => `<tr><td><span class="pill ${k}">${esc(SECTIONS[k].short)}</span> ${esc(SECTIONS[k].label)}</td><td class="num">${(stats.sections[k] || 0).toLocaleString('vi')}</td></tr>`).join('')}
          <tr><th>Tổng</th><th class="num">${stats.total.toLocaleString('vi')}</th></tr>
        </tbody></table>
      </div>
    </div>`;
}

function sessionProgress(ss) {
  let done = 0, total = 0;
  for (const p of ss.papers) { total += p.qids.length; done += Object.keys(p.answers).length; }
  const paper = PAPERS.find(p => p.id === ss.papers[ss.paperIdx]?.id);
  return `${done}/${total} câu · đang ở phần ${esc(paper?.jp || '')}`;
}

/** Thẻ "Học N2 hôm nay": buổi tiếp theo của từng track đã đặt lịch (hoặc đã bắt đầu học). */
function studyTodayHTML(idx) {
  const rows = [];
  for (const t of idx.tracks) {
    const st = trackStatus(t);
    if (!st.start && !st.done) continue;
    const n = st.next;
    const href = n ? (n.type === 'L' ? `#/study/lesson/${t.id}/${n.units[0].id}` : `#/study/do/${encodeURIComponent(n.id)}`) : `#/study?t=${t.id}`;
    rows.push(`<div class="row between">
      <div><b>${esc(TRACK_SHORT[t.id])}</b> · ${n ? `${esc(n.label)} <span class="muted jp">${esc(n.type === 'L' ? n.units[0].title : n.title)}</span>` : 'đã xong toàn bộ 🎉'}
        <div class="small muted">${st.done}/${st.total} buổi${st.behind ? ` · <span class="pill warn">chậm ${st.behind} buổi</span>` : ''}${st.today && st.today !== n ? ` · lịch hôm nay: ${esc(st.today.label)}` : ''}</div></div>
      ${n && n.ready ? `<a class="btn btn-primary btn-sm" href="${href}">${n.type === 'L' ? 'Học' : 'Làm bài'}</a>` : ''}
    </div>`);
  }
  return `<div class="card study-today mt" style="border-color:var(--accent)">
    <div class="card-title"><h2>📚 Học N2 hôm nay</h2><a class="small" href="#/study">Lộ trình →</a></div>
    ${rows.length ? rows.join('') : '<p class="muted" style="margin:0">Lộ trình N2 theo bộ 新完全マスター (ngữ pháp · từ vựng · đọc hiểu): mỗi tuần 4 bài + 2 buổi 練習 + 1 まとめ問題. <a href="#/study">Đặt lịch học →</a></p>'}
  </div>`;
}
