// Prediction Market scorer for Miro (Web SDK v2).
//
// How sections are detected:
//   1. A frame whose TITLE is just a number, e.g. "10", "10 Points", "4 pts", "2 очки".
//   2. Otherwise, an untitled frame with a text label right above/on its top edge
//      that says "10 Points", "4 Points 🌟" etc. (this is how the board is set up now).
// Every sticky note or shape with text inside such a frame = 1 vote for that name.
// The result is written into one shape on the board titled "PREDICTION MARKET SCORES".
// Each run REPLACES the numbers (recount from scratch), it never adds to the old ones.

const MARKER = 'PREDICTION MARKET SCORES';
const COUNTED_TYPES = ['sticky_note', 'shape'];
const POINTS_RE = /^\s*(\d+)\s*(points?|pts?|очк\w*|бал\w*)?\s*[^\d\w]*$/i;

const logEl = document.getElementById('log');
const runBtn = document.getElementById('run');
const autoBox = document.getElementById('auto');
const log = (msg) => { logEl.textContent = msg; };

const strip = (html) =>
  (html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Top-level items: x/y is the center in board coordinates.
const box = (it) => ({
  l: it.x - it.width / 2,
  r: it.x + it.width / 2,
  t: it.y - it.height / 2,
  b: it.y + it.height / 2,
});

function pointsFromText(text) {
  const m = strip(text).match(POINTS_RE);
  return m ? Number(m[1]) : null;
}

async function findSections() {
  const frames = await miro.board.get({ type: 'frame' });
  const texts = (await miro.board.get({ type: 'text' })).filter((t) => !t.parentId);

  const labels = texts
    .map((t) => ({ item: t, pts: pointsFromText(t.content), bb: box(t) }))
    .filter((l) => l.pts !== null);

  const sections = [];
  for (const f of frames) {
    let pts = pointsFromText(f.title);
    if (pts === null) {
      const fb = box(f);
      const cx = (fb.l + fb.r) / 2;
      let best = null;
      for (const l of labels) {
        const lx = (l.bb.l + l.bb.r) / 2;
        const ly = (l.bb.t + l.bb.b) / 2;
        const insideX = lx >= fb.l && lx <= fb.r;
        const nearTop = ly >= fb.t - f.height * 0.4 && ly <= fb.t + f.height * 0.15;
        if (!insideX || !nearTop) continue;
        const dist = Math.abs(ly - fb.t) + Math.abs(lx - cx) * 0.1;
        if (!best || dist < best.dist) best = { pts: l.pts, dist };
      }
      if (best) pts = best.pts;
    }
    if (pts !== null) sections.push({ frame: f, pts });
  }
  return sections;
}

async function count(sections) {
  const scores = new Map(); // key -> { name, total, byPts: {pts: n} }
  for (const { frame, pts } of sections) {
    const children = await frame.getChildren();
    for (const c of children) {
      if (!COUNTED_TYPES.includes(c.type)) continue;
      const name = strip(c.content);
      if (!name || name.toUpperCase().startsWith(MARKER)) continue;
      const key = name.toLowerCase();
      if (!scores.has(key)) scores.set(key, { name, total: 0, byPts: {} });
      const s = scores.get(key);
      s.total += pts;
      s.byPts[pts] = (s.byPts[pts] || 0) + 1;
    }
  }
  return [...scores.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

function render(rows, ptsList) {
  const time = new Date().toLocaleString();
  const lines = rows.map((r, i) => {
    const parts = ptsList.filter((p) => r.byPts[p]).map((p) => `${p}×${r.byPts[p]}`).join(', ');
    return `<p>${i + 1}. <strong>${esc(r.name)}</strong> — ${r.total}  (${parts})</p>`;
  });
  return `<p><strong>${MARKER}</strong></p><p>updated ${esc(time)}</p><p></p>${lines.join('')}`;
}

let busy = false;
let scoreboardId = null;

async function run() {
  if (busy) return;
  busy = true;
  runBtn.disabled = true;
  try {
    const sections = await findSections();
    if (!sections.length) {
      log('Не нашёл секций. Назови фреймы "10 Points", "4 Points", "2 Points" (или поставь такую подпись над фреймом).');
      return;
    }
    const ptsList = [...new Set(sections.map((s) => s.pts))].sort((a, b) => b - a);
    const rows = await count(sections);
    const content = render(rows, ptsList);

    // Size relative to the section frames so it reads at the same zoom.
    const ref = sections[0].frame;
    const fontSize = Math.max(14, Math.min(288, Math.round(ref.height / 22)));
    const height = Math.round((rows.length + 4) * fontSize * 1.7);
    const width = Math.round(Math.max(ref.width * 0.9, fontSize * 18));

    const shapes = await miro.board.get({ type: 'shape' });
    let sb = shapes.find((s) => strip(s.content).toUpperCase().startsWith(MARKER));

    if (sb) {
      const top = sb.y - sb.height / 2;
      sb.content = content;
      sb.height = height;
      sb.y = top + height / 2;
      await sb.sync();
    } else {
      const boxes = sections.map((s) => box(s.frame));
      const right = Math.max(...boxes.map((b) => b.r));
      const top = Math.min(...boxes.map((b) => b.t));
      sb = await miro.board.createShape({
        shape: 'rectangle',
        content,
        x: right + ref.width * 0.25 + width / 2,
        y: top + height / 2,
        width,
        height,
        style: {
          fillColor: '#ffffff',
          borderColor: '#1a1a1a',
          borderWidth: 4,
          color: '#1a1a1a',
          fontSize,
          fontFamily: 'open_sans',
          textAlign: 'left',
          textAlignVertical: 'top',
        },
      });
    }
    scoreboardId = sb.id;

    const summary = sections
      .map((s) => `${s.pts} pts: "${s.frame.title || 'без названия'}"`)
      .join('\n');
    log(`Готово: ${rows.length} игроков.\nСекции:\n${summary}`);
  } catch (e) {
    log('Ошибка: ' + (e && e.message ? e.message : e));
  } finally {
    // Ignore the update events caused by our own write.
    setTimeout(() => { busy = false; runBtn.disabled = false; }, 1500);
  }
}

// Auto mode: recount shortly after stickies are added, removed or moved.
let timer = null;
function schedule(event) {
  if (!autoBox.checked || busy) return;
  const items = (event && event.items) || [];
  if (items.length && items.every((it) => it.id === scoreboardId)) return;
  clearTimeout(timer);
  timer = setTimeout(run, 1500);
}

runBtn.addEventListener('click', run);
miro.board.ui.on('items:create', schedule);
miro.board.ui.on('items:delete', schedule);
try {
  miro.board.ui.on('experimental:items:update', schedule);
} catch (_) {
  /* update events not available: create/delete still trigger a recount */
}
