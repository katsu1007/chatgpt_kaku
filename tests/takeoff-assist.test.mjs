import test from 'node:test';
import assert from 'node:assert/strict';
import { roomGeom } from '../js/calc.js';
import { fixtureLabelAt, openingReview, roomAtUnpickedPoint } from '../js/takeoff-assist.js';

test('room rescue accepts connected sides and leaves gaps and wall taps unresolved', () => {
  const sides = [[0, 0, 2, 0], [2.02, 0, 4, 0], [4, 0, 4, 3], [4, 3, 0, 3], [0, 3, 0, 0]];
  assert.deepEqual(roomAtUnpickedPoint(sides, 2, 1), [[0, 0], [4, 0], [4, 3], [0, 3]]);
  assert.equal(roomAtUnpickedPoint(sides.slice(1), 2, 1), null);
  assert.equal(roomAtUnpickedPoint(sides, 0, 1), null);
});

test('fixture hints require one explicit nearby annotation without an existing fixture', () => {
  const labels = [{ t: '小便器', x: 1, y: 2 }, { t: 'トイレ', x: 1, y: 2 }];
  assert.deepEqual(fixtureLabelAt(labels, [], 1, 2), { type: 'urinal', name: '小便器' });
  assert.equal(fixtureLabelAt(labels, [{ b: [0.9, 1.9, 1.1, 2.1] }], 1, 2), null);
  assert.equal(fixtureLabelAt([...labels, { t: '手洗器', x: 1.2, y: 2 }], [], 1, 2), null);
});

test('opening review preserves existing estimates and confirmed doors on opt-out', () => {
  const room = { shape: 'free', area: 20, perim: 20, h: 3, qty: 1, doors: 2,
    openRuns: [{ ty: 'd', len: 1 }, { ty: 'g', len: 6 }] };
  assert.deepEqual(openingReview(room), { count: 1, width: 6, suspicious: true });
  assert.equal(roomGeom(room).wall, 40);
  assert.equal(roomGeom({ ...room, doorlessOpenOff: true }).wall, 58);
  const gapsOnly = { ...room, openRuns: [room.openRuns[1]], doorlessOpenOff: true };
  assert.equal(roomGeom(gapsOnly).wall, 60);
  assert.equal(roomGeom(gapsOnly).openAuto, null);
});
