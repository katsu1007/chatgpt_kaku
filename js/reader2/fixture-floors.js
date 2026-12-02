import { buildPlanarGraph } from '../../original/planar-geometry.js';
import { pip } from '../lighting.js';
import { roomRegistrationSheet } from '../takeoff-assist.js';

const equipmentNames = { counter: '洗面台下', sink: '洗面台下', slop: 'SK下' };
const round = n => Math.round(n * 1000) / 1000;
const graphLine = ([x1, y1, x2, y2]) => ({ x1, y1, x2, y2 });

function edgeCoverage(lines, axis, at, start, end, tolerance) {
  const spans = [];
  for (const line of lines) {
    const side = 1 - axis;
    if (Math.abs(line[side] - at) > tolerance || Math.abs(line[2 + side] - at) > tolerance) continue;
    const lo = Math.max(start, Math.min(line[axis], line[2 + axis]));
    const hi = Math.min(end, Math.max(line[axis], line[2 + axis]));
    if (hi > lo) spans.push([lo, hi]);
  }
  let last = start, sum = 0;
  spans.sort((a, b) => a[0] - b[0]);
  for (const [a, b] of spans) {
    sum += Math.max(0, b - Math.max(last, a));
    last = Math.max(last, b);
  }
  return sum / (end - start);
}

function containsBasin(lines, [left, bottom, right, top]) {
  const inside = (x, y) => x > left + 0.018 && x < right - 0.018 && y > bottom + 0.018 && y < top - 0.018;
  const inner = lines.filter(([x, y, a, b]) => inside(x, y) && inside(a, b));
  if (inner.length > 350) return false;
  return buildPlanarGraph(inner.map(graphLine), { snapTolerance: 0.004 }).faces.some(face => {
    if (face.area < 0.065 || face.area > 0.33) return false;
    const xs = face.points.map(p => p.x), ys = face.points.map(p => p.y);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    return Math.min(w, h) >= 0.2 && Math.max(w, h) <= 0.68 && face.area >= w * h * 0.76;
  });
}

export function addFixtureFloorZones(plan, analysis, fixtures, reserved = []) {
  if (!plan.segs?.length) return plan;
  const sheets = analysis?.sheets || [];
  const faces = plan.faces.filter(face => face.poly?.length >= 3 && analysis?.marks?.[face.i]?.s !== 'out' && analysis?.marks?.[face.i]?.type !== 'frame');
  const added = [];
  let id = Math.max(-1, ...[...plan.faces, ...reserved].map(face => face.i));
  let no = Math.max(0, ...plan.faces.map(face => Number(face.no) || 0));
  for (const fixture of fixtures) {
    const name = equipmentNames[fixture.t];
    if (!name || fixture.b?.length !== 4 || !fixture.b.every(Number.isFinite)) continue;
    const [left, bottom, right, top] = fixture.b;
    const w = right - left, h = top - bottom;
    if (Math.min(w, h) < 0.25 || Math.max(w, h) > 2 || w * h < 0.09) continue;
    const poly = [[left, bottom], [right, bottom], [right, top], [left, top]];
    const scope = roomRegistrationSheet({ poly }, sheets);
    if (sheets.length && !scope) continue;
    const cx = (left + right) / 2, cy = (bottom + top) / 2;
    const edge = [[0, bottom, left, right], [0, top, left, right], [1, left, bottom, top], [1, right, bottom, top]];
    const local = plan.segs.filter(([x, y, a, b]) => Math.max(x, a) >= left - 0.05 && Math.min(x, a) <= right + 0.05 &&
      Math.max(y, b) >= bottom - 0.05 && Math.min(y, b) <= top + 0.05);
    if (edge.some(args => edgeCoverage(local, ...args, 0.025) < 0.68) ||
        (fixture.t !== 'slop' && !containsBasin(local, fixture.b))) continue;

    const nearby = [...faces, ...added].filter(face => face.poly.some(([x, y], i) => {
      const [a, b] = face.poly[(i + 1) % face.poly.length];
      return Math.max(x, a) >= left - 0.16 && Math.min(x, a) <= right + 0.16 &&
        Math.max(y, b) >= bottom - 0.16 && Math.min(y, b) <= top + 0.16;
    }) || pip(cx, cy, face.poly));
    // Sample immediately inside each boundary as well as in the center.
    // Equipment that already lies on a selectable floor needs no extra zone.
    const sample = (a, b) => {
      const pad = Math.min(0.004, (b - a) / 10), n = Math.ceil((b - a) / 0.02);
      return Array.from({ length: n + 1 }, (_, i) => a + pad + (b - a - 2 * pad) * i / n);
    };
    const xs = sample(left, right), ys = sample(bottom, top);
    if (nearby.some(face => xs.some(x => ys.some(y => pip(x, y, face.poly))))) continue;

    // A bowl symbol and its cabinet must sit alongside a floor in the same
    // plan. A loose symbol in a legend provides no floor evidence.
    const attached = nearby.some(face => !face.floorOnly && !face.hand && !face.officeFrame && face.area >= 3 &&
      face.area <= 180 && (!scope || roomRegistrationSheet(face, sheets) === scope) && edge.some(([axis, at, start, end]) => {
        const front = face.poly.map((p, i) => [...p, ...face.poly[(i + 1) % face.poly.length]]);
        return edgeCoverage(front, axis, at, start, end, 0.145) >= 0.72;
      }));
    if (!attached) continue;
    added.push({ i: ++id, no: ++no, name, area: round(w * h), peri: 0, ch: 0, cx, cy, poly, floorOnly: true });
  }
  return added.length ? { ...plan, faces: [...plan.faces, ...added] } : plan;
}
