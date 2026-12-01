/* 新しい読み取りのまとめ役（画面に触らない）。段階1（図枠・表・表題欄）と段階2（文字）を順に回して、結果を1つにする。
 * 今の読み取りの結果（区画・器具）は書き換えない。返すのは「印」と「提案」だけ：
 *   regions・marks・stats：段階1（frame.js）
 *   names { 区画の i: 名前 }：名前の無い区画の中に、部屋らしい文字が直にあれば、その名前の提案（つないだ文字も使う）
 *   fxOut [{ k: 器具の番号, why }]：表題欄・表の中にある「器具」（会社のマークや表の線の見間違い）
 *   equip [{ name, model }]：表の中の、器具の名前と品番の組
 *   title { project, sheet, scale, date }：表題欄から読めた工事の名前・図面の名前・縮尺・日付
 *   text { total, joined, parts, kinds }：文字の数、つないだ数、種類ごとの数 */
import { analyze as analyzeFrame } from './frame.js';
import { joinTexts, classify, equipment, titleInfo, sheetTitles, labelBoxes } from './text.js';

export const VER = 7;   // 5：表題欄の枠が無い図面でも、見出しのかたまりから工事名称などを読む（現場トイレ）。   // 4：左右の縦線が無い図枠（上下の横線だけ。0530）も図枠と見る。3：図の分け方（sheets）・工事名称のつなぎ方を足した。古い解析は開いた時に作り直す

/* 1つの図枠の中に、今の図と改修の案が段になって並ぶ図面（三井屋：左の縦の文字「現況図」「プラン③」「プラン⑤」）を段ごとの図に分ける。
 *   見出し：図枠の中（表・表題欄の外）の短い文字で、現況図・既存図・改修前／後・計画図・プラン○・○案 の形の物
 *   見出しは図枠の左の端（幅の1割以内）にある物だけ（仕上表の中の「改修後」などを見出しにしない）
 *   見出しが縦に2つ以上並ぶ（x が 1m 以内でそろい、y が 1m 以上離れる）時だけ分ける
 *   段の境目：上と下の見出しの間で、図の幅の6割以上ある横の長い線のうち一番上（段の見出しの帯の上の線）。無ければまん中
 *   出力：[{ box, title, kind, alt }]（alt：プラン③・A案のように、同じ所の案がいくつもある物） */
const BAND_LABEL = /^(現況図?|既存図?|改修前図?|改修後図?|計画図?|改修図|プラン\s*[①-⑳0-9０-９A-Za-zＡ-Ｚ]*|[A-ZＡ-Ｚ]案|案\s*[①-⑳0-9０-９A-Za-zＡ-Ｚ]+)$/;
// 寸法値が近く、両端にほぼ直交する補助線がある横寸法だけを使う。
export function dimensionBands(segs, texts) {
  const numbers = texts.filter(t => /^(?:\d{2,5}|\d{1,2},\d{3})(?:mm)?$/i.test(String(t.t).normalize('NFKC').trim()));
  if (!numbers.length) return [];
  const byY = new Map();
  for (const t of numbers) {
    if (!Number.isFinite(t.y) || !Number.isFinite(t.x)) continue;
    const key = Math.floor(t.y / 0.3);
    if (!byY.has(key)) byY.set(key, []);
    byY.get(key).push(t);
  }
  const vertical = new Map();
  const cell = x => Math.floor(x / 0.1);
  for (const [x1, y1, x2, y2] of segs) {
    const len = Math.abs(y1 - y2);
    if (Math.abs(x1 - x2) > 0.03 || len < 0.08 || len > 2.5) continue;
    const key = cell((x1 + x2) / 2);
    if (!vertical.has(key)) vertical.set(key, []);
    vertical.get(key).push([Math.min(y1, y2), Math.max(y1, y2), (x1 + x2) / 2]);
  }
  const out = [];
  for (const [x1, y, x2, y2] of segs) {
    const left = Math.min(x1, x2), right = Math.max(x1, x2);
    if (Math.abs(y - y2) > 0.03 || right - left < 0.3 || right - left > 35) continue;
    const near = [-1, 0, 1].flatMap(k => byY.get(Math.floor(y / 0.3) + k) || []);
    const labels = near.filter(t => Math.abs(t.x - (left + right) / 2) <= (right - left) * 0.25 + 0.1 && Math.abs(t.y - y) <= 0.3);
    if (!labels.length) continue;
    const ends = [left, right].map(x => [-1, 0, 1].flatMap(k => vertical.get(cell(x) + k) || [])
      .filter(([lo, hi, at]) => Math.abs(at - x) <= 0.08 && y >= lo - 0.06 && y <= hi + 0.06));
    if (ends.every(end => end.length)) {
      const tips = ends.flatMap(end => end.flatMap(([lo, hi]) => [lo, hi]));
      const matches = labels.some(label => {
        const mm = Number(String(label.t).normalize('NFKC').trim().replace(/,|mm$/gi, ''));
        return Math.abs(mm / 1000 - (right - left)) <= 0.03;
      });
      out.push({ lo: Math.min(y, ...tips), hi: Math.max(y, ...tips), line: matches ? [x1, y, x2, y2] : null });
    }
  }
  return out;
}

export function splitBands(fb, texts = [], segs = [], skip = [], faces = []) {
  const inBox = (x, y, b) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  const L = texts.map(t => ({ ...t, s: String(t.t).replace(/[\s\u3000]+/g, '') }))
    .filter(t => inBox(t.x, t.y, fb) && t.x <= fb[0] + (fb[2] - fb[0]) * 0.1 && !skip.some(b => inBox(t.x, t.y, b)) && BAND_LABEL.test(t.s));
  if (L.length < 2) return null;
  /* いちばん多くそろう縦の列 */
  let col = [];
  L.forEach(a => { const c = L.filter(b => Math.abs(b.x - a.x) <= 1); if (c.length > col.length) col = c; });
  col = col.sort((p, q) => q.y - p.y).filter((t, k, A) => !k || A[k - 1].y - t.y >= 1);
  if (col.length < 2) return null;
  const w = fb[2] - fb[0];
  const longH = segs.filter(s => Math.abs(s[1] - s[3]) < 0.01 && Math.abs(s[0] - s[2]) >= w * 0.36 && Math.min(s[0], s[2]) <= col[0].x + 2);
  const spans = faces.filter(f => !f.hand && f.poly?.length >= 3).map(f => {
    const ys = f.poly.map(point => point[1]);
    return { lo: Math.min(...ys), hi: Math.max(...ys), area: f.area };
  }).filter(f => f.area >= 0.6);
  const dims = dimensionBands(segs, texts);
  const cuts = [];
  for (let k = 0; k + 1 < col.length; k++) {
    const hi = col[k].y, lo = col[k + 1].y;
    const candidates = longH.filter(line => line[1] < hi - 0.05 && line[1] > lo + 0.05);
    const score = line => {
      const y = line[1], length = Math.abs(line[2] - line[0]);
      const crossed = spans.filter(f => f.lo < y - 0.15 && f.hi > y + 0.15 && f.hi - f.lo < hi - lo).length;
      const throughDimensions = dims.some(d => d.lo + 0.05 < y && d.hi - 0.05 > y);
      return length / w - Math.min(crossed, 4) * 0.3 - (throughDimensions ? 0.6 : 0);
    };
    candidates.sort((a, b) => score(b) - score(a) || b[1] - a[1]);
    cuts.push(candidates.length ? candidates[0][1] : (hi + lo) / 2);
  }
  const kindOf = (t) => /現況|既存|改修前/.test(t) ? 'now' : 'plan';
  return col.map((t, k) => ({ box: [fb[0], k + 1 < col.length ? cuts[k] : fb[1], fb[2], k ? cuts[k - 1] : fb[3]], title: t.s, kind: kindOf(t.s), alt: /プラン\s*\S|案/.test(t.s) }));
}
const pip = (x, y, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };

/* 探し直した区画（段階3）だけに使う印：外壁の外をぐるっと回る輪と、細い帯。どちらも決めきれない物として「保留」にする（部屋にもできる）
 *   輪：ほかの区画2つ以上をすっぽり囲み、囲まれた区画のまとまりが、どの辺からも 25cm 以上内側にある（便所とブースのように壁に付いている物は輪ではない）
 *   帯：細い方が 35cm 以下で、長さがその4倍以上 */
export function shapeMarks(faces, marks = {}) {
  const B = faces.filter(f => f && f.poly && f.poly.length >= 3).map(f => { const xs = f.poly.map(q => q[0]), ys = f.poly.map(q => q[1]); return { f, b: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
  const out = {};
  B.forEach(a => {
    if (marks[a.f.i]) return;
    const w = a.b[2] - a.b[0], h = a.b[3] - a.b[1], lo = Math.min(w, h), hi = Math.max(w, h);
    if (lo <= 0.35 && hi >= lo * 4) { out[a.f.i] = { s: 'hold', type: 'strip', why: '細い帯です（見出しの帯や壁の厚みかもしれません）' }; return; }
    const kids = B.filter(c => c !== a && c.b[0] >= a.b[0] - 0.02 && c.b[1] >= a.b[1] - 0.02 && c.b[2] <= a.b[2] + 0.02 && c.b[3] <= a.b[3] + 0.02 && (c.b[2] - c.b[0]) * (c.b[3] - c.b[1]) < w * h * 0.9);
    if (kids.length < 2) return;
    const u = [Math.min(...kids.map(c => c.b[0])), Math.min(...kids.map(c => c.b[1])), Math.max(...kids.map(c => c.b[2])), Math.max(...kids.map(c => c.b[3]))];
    const inset = Math.min(u[0] - a.b[0], u[1] - a.b[1], a.b[2] - u[2], a.b[3] - u[3]);
    if (inset >= 0.25 && (u[2] - u[0]) * (u[3] - u[1]) >= w * h * 0.4) out[a.f.i] = { s: 'hold', type: 'ring', why: 'ほかの区画をぐるっと囲んでいます（建物の外まわりかもしれません）' };
  });
  return out;
}

export function analyzeAll({ segs = [], faces = [], texts = [], fixtures = [], doors = [], shapes = false } = {}) {
  const J = joinTexts(texts);
  const A = analyzeFrame({ segs, faces, texts: J.texts, fixtures, doors });
  if (shapes) { const M = shapeMarks(faces, A.marks); Object.assign(A.marks, M); A.stats.hold += Object.keys(M).length; A.stats.shapes = Object.keys(M).length; }
  const kinds = {}; J.texts.forEach(t => { const k = classify(t.t); kinds[k] = (kinds[k] || 0) + 1; });
  /* 名前の提案：印の無い・名前の無い区画に、部屋らしい文字が直に（中の小さい区画に入らずに）1〜2種類あれば */
  const names = {}, rooms = J.texts.filter(t => classify(t.t) === 'room');
  const F = faces.filter(f => f && f.poly && f.poly.length >= 3);
  F.forEach(f => {
    if (f.name || A.marks[f.i]) return;
    const kids = F.filter(g => g !== f && g.area < f.area * 0.9 && pip(g.poly.reduce((s, q) => s + q[0], 0) / g.poly.length, g.poly.reduce((s, q) => s + q[1], 0) / g.poly.length, f.poly));
    const inside = [...new Set(rooms.filter(t => pip(t.x, t.y, f.poly) && !kids.some(k => pip(t.x, t.y, k.poly))).map(t => t.t))];
    if (inside.length >= 1 && inside.length <= 2) names[f.i] = inside.join('・');
  });
  /* 表題欄・表の中の「器具」は器具ではない（会社のマークを洗面台と拾っていた） */
  const boxes = A.regions.filter(r => r.type === 'title' || r.type === 'table');
  const fxOut = [];
  fixtures.forEach((x, k) => {
    if (!x || !x.b || x.t === 'other') return;
    const cx = (x.b[0] + x.b[2]) / 2, cy = (x.b[1] + x.b[3]) / 2, r = boxes.find(q => cx >= q.box[0] && cx <= q.box[2] && cy >= q.box[1] && cy <= q.box[3]);
    if (r) fxOut.push({ k, t: x.t, why: r.type === 'title' ? '表題欄の中にあります（会社のマークなどの見間違い）' : '表の中にあります（表の線や文字の見間違い）' });
  });
  const equip = equipment(J.texts, A.regions.filter(r => r.type === 'table').map(r => r.box)).slice(0, 40);
  const tbx = A.regions.filter(r => r.type === 'title').map(r => r.box);
  const title = titleInfo(J.texts, tbx.length ? tbx : labelBoxes(J.texts));   // 表題欄の枠が見つからない時は、見出しのかたまりで
  const sheets0 = sheetTitles(J.texts, A.regions.filter(r => r.type === 'frame').map(r => r.box), A.regions.filter(r => r.type === 'title').map(r => r.box));
  const skipB = A.regions.filter(r => r.type === 'title' || r.type === 'table').map(r => r.box);
  const sheets = sheets0.flatMap(x => (x.kind !== 'table' && splitBands(x.box, J.texts, segs, skipB, faces)) || [x]);
  /* 図面の名前は、図枠ごとに読んだ物（sheetTitles）の方が確か（表題欄の見出しの右だけ見ると会社名などを拾う） */
  const st = [...new Set(sheets.map(x => x.title).filter(Boolean))];
  if (sheets.length >= 2 && st.length) title.sheet = st;
  /* 工事名称の見出しが無い表題欄：帯の中の「〜工事」の文字（0530 は「大天工業株式会社様 本社改修工事」が各図の帯にある）。図の名前は使わない */
  if (!(title.project || []).length) {
    const TB = A.regions.filter(r => r.type === 'title').map(r => r.box);
    const P = [...new Set(J.texts.filter(t => TB.some(b => t.x >= b[0] && t.x <= b[2] && t.y >= b[1] && t.y <= b[3])).map(t => String(t.t).replace(/[\s\u3000]+/g, ' ').trim())
      .filter(v => v.length >= 4 && v.length <= 40 && /工事$/.test(v.replace(/\s/g, '')) && !st.includes(v)))];
    if (P.length) title.project = P.slice(0, 1);
  }
  return { ...A, ver: VER, names, fxOut, equip, title, sheets, text: { total: texts.length, after: J.texts.length, joined: J.joined, parts: J.parts, kinds } };
}
