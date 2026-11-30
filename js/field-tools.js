import { esc, fmt, modal, yen } from './ui.js';
import { pdfImage } from './sketchui.js';

export const WALL_SET = [
  { label: '既存クロス撤去', item: 'w-dW-cloth', kind: 'labor' },
  { label: '下地処理', kind: 'labor', optional: true },
  { label: 'クロス材料', item: 'wl-cloth', kind: 'mat' },
  { label: 'クロス施工', item: 'w-fCloth', kind: 'labor' }
];

export function rollLayouts(width, depth, roll, allowance) {
  if (![width, depth, roll].every(value => Number.isFinite(value) && value > 0) ||
      !Number.isFinite(allowance) || allowance < 0) return [];
  return [[width, depth], [depth, width]].map(([across, along]) => {
    const strips = Math.max(1, Math.ceil(across / roll - 1e-9));
    const cut = along + 2 * allowance;
    return { strips, seams: strips - 1, cut, total: strips * cut };
  });
}

export function openRollLayout(room) {
  const m = modal({
    title: 'ロール床材の割付',
    body: `<div class="field-inputs">
      <label class="f">部屋の幅 (m)<input class="in" type="number" min="0.001" step="0.001" name="width" value="${esc(room?.w || '')}"></label>
      <label class="f">部屋の奥行 (m)<input class="in" type="number" min="0.001" step="0.001" name="depth" value="${esc(room?.d || '')}"></label>
      <label class="f">材料の幅 (m)<input class="in" type="number" min="0.001" step="0.001" name="roll" value="1.82"></label>
      <label class="f">端部の余裕・片側 (mm)<input class="in" type="number" min="0" step="1" name="margin" value="50"></label>
    </div><p class="small muted">矩形1室の概算。柄合わせと端材の再利用は含みません。</p><div data-roll-result aria-live="polite"></div>`,
    foot: '<button class="btn" data-close>閉じる</button>'
  });
  const value = name => m.el.querySelector(`[name="${name}"]`).valueAsNumber;
  const draw = () => {
    const rows = rollLayouts(value('width'), value('depth'), value('roll'), value('margin') / 1000);
    m.el.querySelector('[data-roll-result]').innerHTML = rows.length
      ? `<table class="sum"><tbody>${rows.map((r, i) => `<tr><td>${i ? '幅方向に貼る' : '奥行方向に貼る'}<br><small>${r.strips}列 × ${fmt(r.cut, 3)}m ・ 継ぎ目 ${r.seams}本</small></td><td><b>${fmt(r.total, 3)} m</b></td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">部屋と材料の寸法を入力すると、必要な発注長さが出ます。</p>';
  };
  m.el.addEventListener('input', draw);
  draw();
}

export function openWallSet(project, items, { makeLine, quantity, apply }) {
  const choices = WALL_SET.map((row, index) => {
    const options = items.filter(item => item.unit === '㎡' && item.kind === row.kind);
    return `<label class="f">${row.label}<select class="in" data-set-item="${index}">
      <option value="">${row.optional ? '追加しない' : '品目を選ぶ'}</option>
      ${options.map(item => `<option value="${esc(item.id)}" ${item.id === row.item ? 'selected' : ''}>${esc(item.name)} · ${yen(item.price)}/㎡</option>`).join('')}
    </select></label>`;
  });
  const m = modal({
    title: '工事セット · 壁クロス貼替', wide: true,
    body: `<fieldset class="field-room-list"><legend>対象の部屋</legend>${project.rooms.map(room =>
      `<label><input type="checkbox" data-set-room value="${esc(room.id)}" ${project.rooms.length === 1 ? 'checked' : ''}> ${esc(room.name || '部屋')}</label>`).join('') || '<p>先に部屋を登録してください。</p>'}</fieldset>
      <div class="field-inputs">${choices.join('')}</div><div data-set-result aria-live="polite"></div>`,
    foot: '<button class="btn" data-close>閉じる</button><button class="btn primary" data-set-add disabled>明細を追加</button>'
  });
  const button = m.el.querySelector('[data-set-add]');
  const result = m.el.querySelector('[data-set-result]');
  const build = () => {
    const rooms = [...m.el.querySelectorAll('[data-set-room]:checked')].map(input => input.value);
    const selects = [...m.el.querySelectorAll('[data-set-item]')];
    const selected = selects.map(input => items.find(item => item.id === input.value));
    const missing = selected.some((item, i) => !item && !WALL_SET[i].optional);
    const rows = selected.filter(Boolean).map(item => makeLine(item, rooms));
    const codes = rows.map(row => row.itemId);
    const duplicate = new Set(codes).size !== codes.length || project.lines.some(row => codes.includes(row.itemId) &&
      row.basis?.measure === 'wall' && (row.basis.rooms === 'all' || (Array.isArray(row.basis.rooms) ? row.basis.rooms.some(id => rooms.includes(id)) : true)));
    button.disabled = !rooms.length || missing || duplicate;
    if (duplicate) result.textContent = '対象の部屋に同じ品目が含まれています。部屋か品目を変更してください。';
    else if (!rooms.length || missing) result.textContent = '部屋と必須品目を選んでください。';
    else result.innerHTML = `<table class="sum"><tbody>${rows.map(row =>
      `<tr><td>${esc(row.name)}</td><td>${fmt(quantity(row), 3)} ㎡</td></tr>`).join('')}</tbody></table>`;
    return rows;
  };
  m.el.addEventListener('change', build);
  button.onclick = () => {
    const rows = build();
    if (button.disabled) return;
    apply(rows);
    m.close();
  };
  build();
}

export function alignPoints(source, target) {
  const [a, b] = source, [c, d] = target;
  const x = b[0] - a[0], y = b[1] - a[1];
  const u = d[0] - c[0], v = d[1] - c[1];
  const norm = x * x + y * y;
  if (norm < 1 || u * u + v * v < 1) return null;
  const real = (u * x + v * y) / norm, imag = (v * x - u * y) / norm;
  return [real, imag, -imag, real, c[0] - real * a[0] + imag * a[1], c[1] - imag * a[0] - real * a[1]];
}

export function openPdfCompare() {
  const m = modal({
    title: '改訂図の比較', wide: true,
    body: `<p class="small muted">2つのPDFを選び、各図面で同じ2点を同じ順でタップすると、位置・傾き・縮尺が合います。</p>
      <div class="field-inputs">${['旧図', '改訂図'].map((label, i) => `<section>
        <label class="f">${label}<input class="in" type="file" accept="application/pdf,.pdf" data-pdf="${i}"></label>
        <label class="f">ページ<input class="in" type="number" min="1" value="1" data-page="${i}" disabled></label>
        <canvas class="pdf-sheet" hidden data-sheet="${i}" aria-label="${label}の基準点を選択"></canvas>
      </section>`).join('')}</div>
      <div class="row"><button class="btn sm" data-pdf-reset>基準点を消す</button>
      <label class="row small">改訂図の濃さ<input type="range" min="0" max="1" step=".05" value=".55" data-pdf-opacity></label></div>
      <p class="small" data-pdf-status aria-live="polite"></p><canvas class="pdf-sheet" data-pdf-output hidden aria-label="旧図と改訂図の重ね合わせ"></canvas>`,
    foot: '<button class="btn" data-close>閉じる</button>'
  });
  const find = selector => m.el.querySelector(selector);
  const files = [0, 1].map(i => find(`[data-pdf="${i}"]`));
  const pages = [0, 1].map(i => find(`[data-page="${i}"]`));
  const sheets = [0, 1].map(i => find(`[data-sheet="${i}"]`));
  const images = [null, null], anchors = [[], []], jobs = [0, 0];
  const output = find('[data-pdf-output]'), status = find('[data-pdf-status]');
  function draw() {
    sheets.forEach((sheet, i) => {
      const img = images[i];
      sheet.hidden = !img;
      if (!img) return;
      sheet.width = img.naturalWidth;
      sheet.height = img.naturalHeight;
      const cx = sheet.getContext('2d');
      cx.drawImage(img, 0, 0);
      anchors[i].forEach(([x, y], index) => {
        cx.fillStyle = '#006859';
        cx.beginPath(); cx.arc(x, y, 14, 0, Math.PI * 2); cx.fill();
        cx.font = '18px sans-serif'; cx.fillStyle = '#fff'; cx.fillText(String(index + 1), x - 5, y + 6);
      });
    });
    const [old, revised] = images;
    output.hidden = !(old && revised);
    if (!old || !revised) { status.textContent = '比較する2つのPDFを選択してください。'; return; }
    const aligned = anchors.every(points => points.length === 2);
    const matrix = aligned ? alignPoints(anchors[1], anchors[0]) : null;
    status.textContent = matrix ? '基準点2組で位置合わせ済み。濃さを変えると変更箇所を見比べられます。'
      : aligned ? '基準点どうしが近すぎます。点を消して選び直してください。'
      : `仮の重ね合わせ · 基準点 旧図 ${anchors[0].length}/2、改訂図 ${anchors[1].length}/2`;
    output.width = old.naturalWidth;
    output.height = old.naturalHeight;
    const cx = output.getContext('2d');
    cx.drawImage(old, 0, 0);
    cx.globalAlpha = Number(find('[data-pdf-opacity]').value);
    cx.globalCompositeOperation = 'multiply';
    cx.setTransform(...(matrix || [old.naturalWidth / revised.naturalWidth, 0, 0, old.naturalWidth / revised.naturalWidth, 0, 0]));
    cx.drawImage(revised, 0, 0);
  }
  async function load(i) {
    const job = ++jobs[i];
    const file = files[i].files[0];
    images[i] = null;
    anchors[i] = [];
    draw();
    if (!file) { pages[i].disabled = true; return; }
    status.textContent = 'PDFを読み込んでいます…';
    try {
      const page = await pdfImage(file, Math.max(1, Math.trunc(pages[i].valueAsNumber) || 1));
      const image = new Image();
      image.src = page.src;
      await image.decode();
      if (jobs[i] !== job || !m.el.isConnected) return;
      pages[i].max = page.pages;
      pages[i].value = Math.min(page.pages, Math.max(1, Math.trunc(pages[i].valueAsNumber) || 1));
      pages[i].disabled = false;
      images[i] = image;
      draw();
    } catch (error) {
      if (jobs[i] === job) status.textContent = `PDFを読み込めませんでした。 ${error.message}`;
    }
  }
  files.forEach((input, i) => {
    input.onchange = () => { pages[i].value = 1; load(i); };
    pages[i].onchange = () => load(i);
    sheets[i].onclick = event => {
      const box = sheets[i].getBoundingClientRect();
      if (anchors[i].length === 2) anchors[i] = [];
      anchors[i].push([(event.clientX - box.left) * sheets[i].width / box.width,
        (event.clientY - box.top) * sheets[i].height / box.height]);
      draw();
    };
  });
  find('[data-pdf-reset]').onclick = () => { anchors[0] = []; anchors[1] = []; draw(); };
  find('[data-pdf-opacity]').oninput = draw;
  draw();
}
