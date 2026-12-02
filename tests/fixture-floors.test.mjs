import test from 'node:test';
import assert from 'node:assert/strict';
import { addFixtureFloorZones } from '../js/reader2/fixture-floors.js';
import { groupGeom } from '../js/drawing.js';
import { roomGeom, zoneSurfaceRows } from '../js/calc.js';

const ring = ([x, y, a, b]) => [[x,y],[a,y],[a,b],[x,b]];
const outline = poly => poly.map((p,i) => [...p,...poly[(i+1)%poly.length]]);
const floor = { i: 1, no: 1, area: 8, peri: 12, poly: ring([0,0,4,2]) };
const wash = { t: 'counter', b: [1,2,2,2.55] };
const slop = { t: 'slop', b: [2.5,2,3,2.4] };
const washLines = outline(ring(wash.b));
const bowl = outline(ring([1.08,2.08,1.48,2.4]));
const framed = { i: 5, no: 5, area: 36, peri: 24, poly: ring([-1,-1,5,5]) };
const sheet = { box: [-1,-1,5,5], kind: 'plan' };

test('verified equipment under-floor zones stay in a single plan and do not cover existing floor', () => {
  const analysis = { sheets: [sheet], marks: { 5: { s: 'hold', type: 'frame' } } };
  const plan = { faces: [floor, framed], segs: [...outline(floor.poly), ...washLines, ...bowl, ...outline(ring(slop.b))] };
  const result = addFixtureFloorZones(plan, analysis, [wash, slop], [{ i: 40 }]);
  assert.deepEqual(result.faces.slice(2).map(f => [f.i, f.name, f.area, f.peri, f.floorOnly]),
    [[41, '洗面台下', 0.55, 0, true], [42, 'SK下', 0.2, 0, true]]);
  assert.equal(addFixtureFloorZones(result, analysis, [wash, slop]), result);
  const alreadyCovered = { ...plan, faces: [{ ...floor, poly: ring([0,0,4,3]) }] };
  assert.equal(addFixtureFloorZones(alreadyCovered, analysis, [wash, slop]), alreadyCovered);
  assert.equal(addFixtureFloorZones(plan, { ...analysis, sheets: [sheet, { ...sheet }] }, [wash, slop]), plan);
  const noBowl = { ...plan, segs: [...outline(floor.poly), ...washLines] };
  assert.equal(addFixtureFloorZones(noBowl, analysis, [wash]), noBowl);
  const furniture = { ...wash, t: 'desk' };
  assert.equal(addFixtureFloorZones(plan, analysis, [furniture]), plan);
});

test('equipment adds floor area to the estimate without consuming exposed wall or counting extra ceiling', () => {
  const equipment = { i: 3, no: 3, area: 0.55, peri: 0, poly: ring(wash.b), floorOnly: true };
  assert.deepEqual(groupGeom([floor, equipment]), { area: 8.55, perim: 12, walls: [12, 0] });
  const room = { shape: 'free', area: 8.55, perim: 12, takeoffZones: [{ ...floor, perim: floor.peri }, { ...equipment, perim: equipment.peri }] };
  const qty = roomGeom(room);
  assert.deepEqual([qty.floor, qty.wall, qty.ceil], [8.55, 28.8, 8]);
  assert.deepEqual(zoneSurfaceRows(room).map(({ floor, wall, ceil }) => [floor, wall, ceil]),
    [[8, 28.8, 8], [0.55, 0, 0]]);
  const standalone = roomGeom({ shape: 'free', area: 0.55, perim: 0, takeoffZones: [equipment] });
  assert.deepEqual([standalone.floor, standalone.wall, standalone.ceil], [0.55, 0, 0]);
});
