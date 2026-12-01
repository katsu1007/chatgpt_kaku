import { pip as pointInFace } from './lighting.js';
import { dimensionBands } from './reader2/index.js';
const axisTolerance = 0.025;
const searchDistance = 15;

function axisLines(segments, point, horizontal) {
  const along = horizontal ? 0 : 1;
  const across = 1 - along;
  return segments.flatMap(segment => {
    if (!segment || segment.length < 4 || segment.slice(0, 4).some(value => !Number.isFinite(value))) return [];
    const position = (segment[across] + segment[across + 2]) / 2;
    const start = Math.min(segment[along], segment[along + 2]);
    const end = Math.max(segment[along], segment[along + 2]);
    if (Math.abs(segment[across] - segment[across + 2]) > axisTolerance ||
        Math.abs(position - point[across]) > searchDistance || end - start < 0.15) return [];
    return [{ position, start, end }];
  });
}

function nearestSides(lines, along, across) {
  let low = -Infinity, high = Infinity;
  for (const { position, start, end } of lines) {
    if (along < start || along > end) continue;
    if (Math.abs(position - across) <= axisTolerance) return null;
    if (position < across) low = Math.max(low, position);
    else high = Math.min(high, position);
  }
  return Number.isFinite(low) && Number.isFinite(high) ? [low, high] : null;
}

function sideCovered(lines, position, start, end) {
  const intervals = lines.filter(line => Math.abs(line.position - position) <= axisTolerance)
    .sort((a, b) => a.start - b.start);
  let covered = start;
  for (const line of intervals) {
    if (line.start > covered + 0.04) break;
    covered = Math.max(covered, line.end);
    if (covered >= end - 0.04) return true;
  }
  return false;
}

export function roomAtUnpickedPoint(segments, x, y) {
  const horizontal = axisLines(segments, [x, y], true);
  const vertical = axisLines(segments, [x, y], false);
  const sidesX = nearestSides(vertical, y, x);
  const sidesY = nearestSides(horizontal, x, y);
  if (!sidesX || !sidesY) return null;
  const [left, right] = sidesX;
  const [bottom, top] = sidesY;
  const width = right - left, height = top - bottom;
  if (width < 0.65 || height < 0.65 || width * height < 0.8) return null;
  if (!sidesX.every(side => sideCovered(vertical, side, bottom, top)) ||
      !sidesY.every(side => sideCovered(horizontal, side, left, right))) return null;
  return [[left, bottom], [right, bottom], [right, top], [left, top]];
}

const fixtureLabels = [
  ['urinal', /^(?:小便器|壁掛小便器)$/],
  ['toilet', /^(?:大便器|洋便器|洋式便器|和式便器)$/],
  ['sink', /^(?:手洗器|手洗い器|手洗鉢)$/],
  ['counter', /^(?:洗面器|洗面台|洗面化粧台)$/],
  ['slop', /^(?:掃除流し|掃除用流し)$/],
];

export function fixtureLabelAt(texts, fixtures, x, y) {
  const candidates = [];
  for (const label of texts) {
    const name = String(label.t ?? '').normalize('NFKC').replace(/\s+/g, '');
    const type = fixtureLabels.find(([, pattern]) => pattern.test(name))?.[0];
    if (!type || !(Math.hypot(label.x - x, label.y - y) <= 0.6)) continue;
    if (fixtures.some(fixture => fixture.b &&
        label.x >= fixture.b[0] - 0.2 && label.x <= fixture.b[2] + 0.2 &&
        label.y >= fixture.b[1] - 0.2 && label.y <= fixture.b[3] + 0.2)) continue;
    candidates.push({ type, name });
  }
  return candidates.length === 1 ? candidates[0] : null;
}

export function openingReview(room) {
  const gaps = (room.openRuns || []).filter(run => run.ty !== 'd' && run.len > 0);
  const width = gaps.reduce((total, run) => total + Number(run.len), 0);
  return { count: gaps.length, width, suspicious: room.perim > 0 && width >= room.perim * 0.3 };
}

function containsBox(outer, inner, tolerance = 0) {
  return outer[0] - tolerance <= inner[0] && outer[1] - tolerance <= inner[1] &&
    outer[2] + tolerance >= inner[2] && outer[3] + tolerance >= inner[3];
}

function overlapBoxArea(a, b) {
  return Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
}

export function multiSheetFaceMarks(faces, sheets) {
  const valid = sheets.filter(sheet => sheet.box?.length === 4 && sheet.box.every(Number.isFinite));
  const plans = valid.filter(sheet => sheet.kind !== 'table');
  if (valid.length < 2) return {};
  const separated = plans.some(({ box: a }, i) => plans.slice(i + 1).some(({ box: b }) =>
    overlapBoxArea(a, b) < 0.35 * Math.min(overlapBoxArea(a, a), overlapBoxArea(b, b))));

  const marks = {};
  for (const face of faces) {
    if (!face.poly || face.poly.length < 3) continue;
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of face.poly) {
      bounds[0] = Math.min(bounds[0], x);
      bounds[1] = Math.min(bounds[1], y);
      bounds[2] = Math.max(bounds[2], x);
      bounds[3] = Math.max(bounds[3], y);
    }
    if (!bounds.every(Number.isFinite)) continue;
    const matches = plans.filter(sheet => containsBox(sheet.box, bounds, 0.15));
    const wholeSheets = plans.filter(sheet => containsBox(bounds, sheet.box, 0.15));
    const active = matches.some(sheet => sheet.use !== false);
    const centerPlans = plans.filter(sheet => face.cx >= sheet.box[0] && face.cx <= sheet.box[2] &&
      face.cy >= sheet.box[1] && face.cy <= sheet.box[3]);
    if (!face.hand && separated && !matches.length && !wholeSheets.length &&
        centerPlans.length === 1 && centerPlans[0].use !== false &&
        overlapBoxArea(centerPlans[0].box, bounds) >= overlapBoxArea(bounds, bounds) * 0.5) {
      marks[face.i] = { s: 'hold', type: 'sheet-overlap', why: '推定した図の境界が区画を横切っています。実際の壁を確認してください' };
      continue;
    }
    if (!face.hand && separated && (!matches.length || wholeSheets.length)) {
      marks[face.i] = { s: 'out', type: 'sheet-boundary', hide: true,
        why: wholeSheets.length ? '図全体を囲む外枠です' : '図の外側、または複数の図にまたがる範囲です' };
      continue;
    }
    if (active) continue;
    const off = valid.find(sheet => sheet.use === false &&
      (containsBox(sheet.box, bounds, 0.15) ||
        (face.cx >= sheet.box[0] && face.cx <= sheet.box[2] && face.cy >= sheet.box[1] && face.cy <= sheet.box[3])));
    if (!off) continue;
    if (plans.some(sheet => sheet.use !== false && overlapBoxArea(sheet.box, bounds) > 0)) {
      marks[face.i] = { s: 'hold', type: 'sheet-overlap', why: '使用する図と使わない図にまたがっています。壁の内側を確認してください' };
    } else {
      marks[face.i] = { s: 'out', type: 'sheet', why: '使わない図（' + (off.title || '図 ' + (off.k + 1)) + '）の中です' };
    }
  }
  return marks;
}

export function dimensionFaceMarks(faces, texts = [], fixtures = [], doors = [], segments = []) {
  const vertical = dimensionBands(segments.map(([x, y, a, b]) => [y, x, b, a]),
    texts.map(label => ({ ...label, x: label.y, y: label.x }))).flatMap(band => band.line ? [band.line] : []);
  const labels = texts.filter(label => Number.isFinite(label.x) && Number.isFinite(label.y))
    .map(label => ({ ...label, t: String(label.t || '').normalize('NFKC').trim() }));
  const marks = {};
  for (const face of faces) {
    if (face.hand || face.recoveredOpen || face.name || !face.poly || face.poly.length < 3 || !(face.area > 0 && face.area <= 1.8)) continue;
    const xs = face.poly.map(point => point[0]), ys = face.poly.map(point => point[1]);
    const left = Math.min(...xs), right = Math.max(...xs), bottom = Math.min(...ys), top = Math.max(...ys);
    const short = Math.min(right - left, top - bottom), long = Math.max(right - left, top - bottom);
    if (!(short > 0 && short <= 1 && long >= short * 2)) continue;
    const near = (x, y, margin = 0) => x >= left - margin && x <= right + margin &&
      y >= bottom - margin && y <= top + margin;
    if (!labels.some(label => /^(?:\d{2,5}|\d{1,2},\d{3})$/.test(label.t) && near(label.x, label.y, 0.35))) continue;
    if (labels.some(label => /[\p{L}]/u.test(label.t) && near(label.x, label.y)) ||
        fixtures.some(fixture => fixture.b?.length === 4 && fixture.t !== 'other' &&
          near((fixture.b[0] + fixture.b[2]) / 2, (fixture.b[1] + fixture.b[3]) / 2, 0.1)) ||
        doors.some(door => door.c?.length >= 2 && pointInFace(...door.c, face.poly))) continue;
    const dimension = vertical.some(([y, x, b, a]) => near(x, y, 0.08) && near(a, b, 0.08) &&
      [-0.1, 0, 0.1].some(dx => pointInFace((x + a) / 2 + dx, (y + b) / 2, face.poly)) && Math.abs(y - b) >= long * 0.25);
    if (dimension) marks[face.i] = { s: 'out', hide: true, type: 'dimension-line', why: '寸法値と両端の補助線が一致するため、拾いから外しました' };
    else if (short <= 0.65 && long >= short * 2.5 && !doors.some(door => door.c?.length >= 2 && near(door.c[0], door.c[1], 0.2))) marks[face.i] = { s: 'hold', type: 'dimension', why: '寸法の数字が近い細長い区画です。部屋か確認してください' };
  }
  return marks;
}

export function furnitureComparisonAt(current, alternate, x, y, box) {
  const scoped = f => f.poly?.length >= 3 && (!box || f.poly.every(([px, py]) =>
    px >= box[0] && px <= box[2] && py >= box[1] && py <= box[3]));
  const here = f => pointInFace(x, y, f.poly);
  const byArea = (a, b) => a.area - b.area;
  const candidate = (alternate?.faces || []).filter(f => scoped(f) && here(f) &&
    f.area >= 0.6 && alternate.analysis?.marks?.[f.i]?.s !== 'out').sort(byArea)[0];
  if (!candidate) return null;
  const from = current.filter(scoped);
  const original = from.filter(here).sort(byArea)[0];
  const fragments = from.filter(f => f.area < candidate.area && f.poly.some(([a,b]) =>
    pointInFace(a, b, candidate.poly)));
  const covered = fragments.filter(f => f.poly.every(([a,b]) => pointInFace(a, b, candidate.poly)));
  const crossing = fragments.filter(f => !covered.includes(f));
  return { candidate, original, covered, crossing };
}
