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
