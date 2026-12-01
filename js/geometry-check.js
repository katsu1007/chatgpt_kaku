import { buildPlanarGraph } from '../original/planar-geometry.js';

function inside(x, y, points) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

function shortWallJoins(lines) {
  const endpoints = new Map();
  for (const {x1,y1,x2,y2} of lines) {
    const len = Math.hypot(x2-x1,y2-y1);
    if (len < 0.15) continue;
    for (const edge of [[x1,y1,(x1-x2)/len,(y1-y2)/len],[x2,y2,(x2-x1)/len,(y2-y1)/len]]) {
      const key = edge.slice(0,2).map(v => Math.round(v*1000)).join(',');
      if (!endpoints.has(key)) endpoints.set(key, []);
      endpoints.get(key).push(edge);
    }
  }
  const free = [...endpoints.values()].filter(group => group.length === 1).map(group => group[0])
    .sort((a,b) => a[0]-b[0]);
  const matches = free.map(() => []);
  for (let i = 0; i < free.length; i++) {
    const [x,y,ux,uy] = free[i];
    for (let j = i+1; j < free.length && free[j][0]-x <= 0.03; j++) {
      const [a,b,vx,vy] = free[j], dx = a-x, dy = b-y, d = Math.hypot(dx,dy);
      if (d < 0.006 || d > 0.03 || (ux*dx+uy*dy)/d < 0.97 || (vx*dx+vy*dy)/d > -0.97) continue;
      matches[i].push(j); matches[j].push(i);
    }
  }
  return free.flatMap(([x1,y1], i) => {
    const [j] = matches[i];
    return matches[i].length === 1 && j > i && matches[j].length === 1
      ? [{ x1, y1, x2: free[j][0], y2: free[j][1], sourceId: 'wall-join:'+i }] : [];
  });
}

export function graphRoomAt(segs, x, y, sheet = null) {
  const radius = 10;
  const box = sheet || [x - radius, y - radius, x + radius, y + radius];
  const lines = [];
  let rejected = 0;
  for (const segment of segs) {
    const [x1, y1, x2, y2] = segment;
    if (![x1, y1, x2, y2].every(Number.isFinite) || Math.hypot(x2 - x1, y2 - y1) < 0.015) {
      rejected++;
      continue;
    }
    if (Math.max(x1, x2) < Math.max(box[0], x - radius) || Math.min(x1, x2) > Math.min(box[2], x + radius) ||
        Math.max(y1, y2) < Math.max(box[1], y - radius) || Math.min(y1, y2) > Math.min(box[3], y + radius)) continue;
    lines.push({ x1, y1, x2, y2 });
  }
  const counts = { input: segs.length, local: lines.length, rejected, inputLines: lines };
  if (lines.length > 1800) return { ...counts, limited: true, candidate: null };
  const build = input => buildPlanarGraph(input, { snapTolerance: 0.01 });
  let graph = build(lines);
  const pick = faces => faces.filter(face => face.area >= 0.6 && face.area <= 160 &&
    face.edgeIds.length === face.points.length &&
    face.points.every(p => p.x >= box[0] - 0.03 && p.x <= box[2] + 0.03 &&
      p.y >= box[1] - 0.03 && p.y <= box[3] + 0.03 &&
      Math.abs(p.x - x) < radius && Math.abs(p.y - y) < radius) && inside(x, y, face.points))
    .sort((a, b) => a.area - b.area)[0];
  let candidate = pick(graph.faces);
  let joins = [];
  if (!candidate) {
    const possible = shortWallJoins(lines);
    if (possible.length) {
      const repaired = build([...lines, ...possible]), next = pick(repaired.faces);
      if (next) {
        const sources = new Set(next.sourceRecords.map(record => record.sourceId));
        joins = possible.filter(line => sources.has(line.sourceId));
        if (joins.length) { graph = repaired; candidate = next; }
      }
    }
  }
  return { ...counts, faces: graph.faces.length, joins, candidate: candidate
    ? { area: candidate.area, points: candidate.points.map(p => [p.x, p.y]) } : null };
}

export function addRoomOutlines(geometry, faces, rooms) {
  const byId = new Map(faces.map(face => [face.i, face]));
  const emitted = new Set();
  let count = 0;
  for (const room of rooms) {
    for (const id of room.faces || []) {
      if (emitted.has(id)) continue;
      const poly = byId.get(id)?.poly;
      if (!poly || poly.length < 3 || !poly.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) continue;
      emitted.add(id);
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        if (a[0] === b[0] && a[1] === b[1]) continue;
        geometry.lines.push([a[0], a[1], b[0], b[1], 3]);
        count++;
      }
    }
  }
  return count;
}

export function checkDxfLines(bytes, expected) {
  const rows = new TextDecoder('shift_jis').decode(bytes).split(/\r?\n/);
  const layers = ['WALL', 'DIM', 'ROOM', 'ROOM_BOUNDARY'];
  let fields = null, index = 0, maxError = 0, layerMismatch = 0;
  function finish() {
    if (!fields) return;
    const line = expected[index++];
    if (line) {
      if (fields.get(8) !== layers[line[4] || 0]) layerMismatch++;
      for (const [i, code] of [10, 20, 11, 21].entries()) {
        const actual = fields.get(code);
        maxError = Math.max(maxError, actual ? Math.abs(Number(actual) / 1000 - line[i]) : Infinity);
      }
    }
    fields = null;
  }
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const code = Number(rows[i].trim()), value = rows[i + 1].trim();
    if (code === 0) {
      finish();
      if (value === 'LINE') fields = new Map();
    } else if (fields) fields.set(code, value);
  }
  finish();
  return { count: index, maxError, ok: index === expected.length && !layerMismatch && maxError <= 0.000001 };
}

export function linesInSheet(lines, box) {
  if (!box) return lines;
  const within = (x, y) => x >= box[0] - 0.001 && x <= box[2] + 0.001 &&
    y >= box[1] - 0.001 && y <= box[3] + 0.001;
  return lines.filter(([x1, y1, x2, y2]) => within(x1, y1) && within(x2, y2));
}
