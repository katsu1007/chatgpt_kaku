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

// Exploded DXF dimensions may contain no numeric TEXT. Use repeated
// extensions and a separate pair of facade lines before excluding a strip.
function exteriorDimensionBands(segments, vertical) {
  const axes = new Map(), ticks = new Map();
  const cell = value => Math.round(value * 100);
  const save = (map, at, value) => (map.get(at) || map.set(at, []).get(at)).push(value);
  for (const line of segments) {
    const [x, y, a, b] = vertical ? [line[1], line[0], line[3], line[2]] : line;
    if (Math.abs(y - b) <= 0.008 && Math.abs(x - a) > 0.08) {
      save(axes, cell((y + b) / 2), [Math.min(x, a), Math.max(x, a)]);
    }
    const length = Math.abs(b - y);
    if (Math.abs(x - a) <= 0.008 && length >= 0.12 && length <= 0.55) {
      const along = (x + a) / 2;
      save(ticks, cell(y), { along, length, direction: Math.sign(b - y) });
      save(ticks, cell(b), { along, length, direction: Math.sign(y - b) });
    }
  }
  const bands = [];
  for (const [at, spans] of axes) {
    const extensions = ticks.get(at);
    if (!extensions || extensions.length < 4) continue;
    const rows = new Map();
    for (const tick of extensions) save(rows, Math.round(tick.length * 50) * tick.direction, tick.along);
    const axis = at / 100;
    const joined = [];
    for (const [lo, hi] of [...spans].sort((a,b) => a[0] - b[0])) {
      const last = joined[joined.length - 1];
      if (last && lo <= last[1] + 0.52) last[1] = Math.max(last[1], hi);
      else joined.push([lo, hi]);
    }
    for (const [size, points] of rows) {
      const direction = Math.sign(size);
      for (const [lo, hi] of joined) {
        if (hi - lo < 8) continue;
        const aligned = points.filter(along => along >= lo - 0.03 && along <= hi + 0.03 &&
          spans.some(([a,b]) => Math.min(Math.abs(a - along), Math.abs(b - along)) <= 0.035));
        const distinct = [...new Set(aligned.map(cell))];
        if (distinct.length >= 4 && (Math.max(...distinct) - Math.min(...distinct)) / 100 >= Math.min(3, (hi - lo) * 0.6)) {
          bands.push({ axis, direction, lo, hi });
        }
      }
    }
  }
  for (const band of bands) {
    band.walls = [...axes].flatMap(([at, spans]) => {
      const distance = (at / 100 - band.axis) * band.direction;
      if (distance < 0.62 || distance > 3.85 || bands.some(other => at === cell(other.axis) && other.lo < band.hi && other.hi > band.lo)) return [];
      const runs = spans.filter(([a,b]) => a < band.hi && b > band.lo && b - a >= 0.25);
      return runs.length ? [{ distance, runs }] : [];
    }).sort((a,b) => a.distance - b.distance);
  }
  return bands;
}

function findExteriorDimensionBand(poly, bands, vertical, roomFaces, adjacent = null) {
  const points = vertical ? poly.map(([x, y]) => [y, x]) : poly;
  const along = points.map(([x]) => x);
  const start = Math.min(...along), end = Math.max(...along);
  for (const band of bands) {
    const { axis, direction, lo, hi, walls } = band;
    if (walls.length < 2 || start < lo - 0.17 || end > hi + 0.17 || end - start < 0.55) continue;
    const depths = points.map(([, y]) => (y - axis) * direction);
    const depth = Math.max(...depths), minDepth = Math.min(...depths);
    if (minDepth < -0.06 || minDepth > 0.55 || depth < 0.95 || depth > 3.5) continue;
    if (minDepth > 0.11 && !adjacent?.get(band)?.some(other =>
        start >= other.start - 0.08 && end <= other.end + 0.08 && Math.abs(depth - other.depth) <= 0.12)) continue;
    const count = Math.ceil((end - start) / 0.23);
    let confirmed = 0, beyondWall = 0, occupied = 0;
    for (let i = 0; i < count; i++) {
      const at = start + (end - start) * (i + 0.5) / count;
      const covers = (wall, margin) => wall.runs.some(([a,b]) => at >= a - margin && at <= b + margin);
      const nearby = walls.filter(wall => covers(wall, 0.035));
      const paired = (outer, margin) => walls.some(inner => {
        const thickness = inner.distance - outer.distance;
        return thickness >= 0.07 && thickness <= 0.39 && covers(inner, margin);
      });
      if ([0.6, 1.2, 2].some(distance => {
        const cross = axis - direction * distance;
        const [x, y] = vertical ? [cross, at] : [at, cross];
        return roomFaces.some(face => pointInFace(x, y, face.poly));
      })) occupied++;
      let wall = nearby.find(outer => paired(outer, 0.035));
      // A corner or window can interrupt one of the two outlines for a short span.
      if (!wall && minDepth <= 0.06) wall = nearby.find(outer =>
        Math.abs(depth - outer.distance) <= 0.12 && paired(outer, 0.7));
      if (!wall) continue;
      if (depth <= wall.distance + 0.075) confirmed++;
      else beyondWall++;
    }
    if (confirmed / count >= 0.72 && beyondWall / count <= 0.15 && occupied / count <= 0.15)
      return { band, start, end, depth };
  }
  return null;
}

export function verifiedDimensionLines(segments, texts) {
  return [
    ...dimensionBands(segments, texts).flatMap(band => band.line ? [band.line] : []),
    ...dimensionBands(segments.map(([x, y, a, b]) => [y, x, b, a]),
      texts.map(label => ({ ...label, x: label.y, y: label.x })))
      .flatMap(({ line }) => line ? [[line[1], line[0], line[3], line[2]]] : [])
  ];
}

export function dimensionFaceMarks(faces, texts = [], fixtures = [], doors = [], segments = []) {
  const horizontalExterior = exteriorDimensionBands(segments, false), verticalExterior = exteriorDimensionBands(segments, true);
  const dimensions = verifiedDimensionLines(segments, texts);
  const labels = texts.filter(label => Number.isFinite(label.x) && Number.isFinite(label.y))
    .map(label => ({ ...label, t: String(label.t || '').normalize('NFKC').trim() }));
  const roomFaces = faces.filter(face => face.area >= 1 && face.area <= 180 && face.poly?.length >= 3);
  const hasDoor = face => doors.some(door => door.c?.length >= 2 && pointInFace(...door.c, face.poly));
  const fixtureCenter = fixtures.filter(fixture => fixture.b?.length === 4 && fixture.t !== 'other')
    .map(({ b }) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]);
  const roomLabels = labels.filter(label => /[\p{L}]/u.test(label.t));
  const eligible = faces.filter(face => !face.hand && !face.recoveredOpen && !face.name &&
    face.poly?.length >= 3 && face.area > 0);
  const exteriorCandidates = eligible.filter(face => face.area <= 50 &&
    !roomLabels.some(label => pointInFace(label.x, label.y, face.poly)) &&
    !fixtureCenter.some(([x, y]) => pointInFace(x, y, face.poly)) && !hasDoor(face));
  const findBand = (face, adjacent) => findExteriorDimensionBand(face.poly, horizontalExterior, false, roomFaces, adjacent) ||
    findExteriorDimensionBand(face.poly, verticalExterior, true, roomFaces, adjacent);
  const exterior = { s: 'out', hide: true, type: 'dimension-line', why: '建物の外壁と寸法線の間にあるため、拾いから外しました' };
  const marks = {}, attached = new Map();
  for (const face of exteriorCandidates) {
    const match = findBand(face);
    if (!match) continue;
    if (!attached.has(match.band)) attached.set(match.band, []);
    attached.get(match.band).push(match);
    marks[face.i] = exterior;
  }
  for (const face of exteriorCandidates) {
    if (!marks[face.i] && findBand(face, attached)) marks[face.i] = exterior;
  }
  for (const face of eligible) {
    if (marks[face.i]) continue;
    const xs = face.poly.map(point => point[0]), ys = face.poly.map(point => point[1]);
    const left = Math.min(...xs), right = Math.max(...xs), bottom = Math.min(...ys), top = Math.max(...ys);
    const short = Math.min(right - left, top - bottom), long = Math.max(right - left, top - bottom);
    if (face.area > 1.8) continue;
    if (!(short > 0 && short <= 1 && long >= short * 2)) continue;
    const near = (x, y, margin = 0) => x >= left - margin && x <= right + margin &&
      y >= bottom - margin && y <= top + margin;
    if (!labels.some(label => /^(?:\d{2,5}|\d{1,2},\d{3})$/.test(label.t) && near(label.x, label.y, 0.35))) continue;
    if (roomLabels.some(label => near(label.x, label.y)) ||
        fixtureCenter.some(([x, y]) => near(x, y, 0.1)) || hasDoor(face)) continue;
    const dimension = dimensions.some(([x, y, a, b]) => {
      if (!near(x, y, 0.08) || !near(a, b, 0.08) || Math.hypot(x - a, y - b) < long * 0.25) return false;
      const mx = (x + a) / 2, my = (y + b) / 2, horizontal = Math.abs(x - a) >= Math.abs(y - b);
      return [-0.1, 0, 0.1].some(delta =>
        pointInFace(mx + (horizontal ? 0 : delta), my + (horizontal ? delta : 0), face.poly));
    });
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
