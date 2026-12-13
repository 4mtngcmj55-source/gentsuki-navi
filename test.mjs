// node test.mjs で判定を確認（通信なし）
import assert from 'node:assert';
import { createRequire } from 'node:module';
const G = createRequire(import.meta.url)('./logic.js');
const e = (end, lane_count, sig, len = .05, int = false) => ({ end_shape_index: end, lane_count, traffic_signal: sig, length: len, internal_intersection: int, end_node: {} });
const k = (type, edges, i = 2, prev = 0) => G.judge(type, edges, i, prev)?.kind;
assert.equal(k(10, [e(1, 3, false), e(2, 3, true)]), 'two');
assert.equal(k(10, [e(1, 3, true, .02), e(2, 1, false, .012, true)]), 'two', '広い交差点の中を通っても手前の信号と車線を見る');
assert.equal(k(10, [e(1, 2, true), e(2, 2, true)]), 'check');
assert.equal(k(10, [e(1, 1, true), e(2, 1, true)]), 'small');
assert.equal(k(10, [e(1, 2, false), e(2, 2, false)]), 'small');
assert.equal(k(10, [e(1, 3, false), e(2, 3, false)]), 'check');
assert.equal(k(9, [e(1, 3, false), e(2, 3, true)]), 'check');
assert.equal(k(10, [e(1, 4, true), e(2, 1, false, .01)], 2, 1), 'small', '前の曲がり角より手前の道は見ない');
assert.equal(k(10, null), 'check');
assert.equal(k(15, null), undefined);
assert.equal(k(12, null), 'uturn');
const t = { at: [35, 135], heading: 90, kind: 'check' }, f = { at: [35.0001, 135], heading: 80, kind: 'small' };
assert.equal(G.applyFix(t, [f]).kind, 'small');
assert.equal(G.applyFix({ ...t, heading: 270 }, [f]).kind, 'check', '反対向きには使わない');
const r = { shape: [[35, 135], [35, 135.01], [35.01, 135.01]], cum: [0] };
for (let i = 1; i < 3; i++) r.cum.push(r.cum[i - 1] + G.dist(r.shape[i - 1], r.shape[i]));
const h = G.locate(r, [35.0001, 135.005], null);
assert(Math.abs(h.pos - r.cum[1] / 2) < 2 && h.off < 12);
const a = { sec: 100, turns: [{ kind: 'two' }] }, b = { sec: 120, turns: [] }, c = { sec: 200, turns: [] };
assert.deepEqual(G.rank([c, a, b], true), [b, a, c]);
assert.deepEqual(G.rank([c, b, a], false), [a, b, c]);
assert.equal(G.turnAngle({ heading: 350, out: 80 }), 90, '右に直角');
assert.equal(G.turnAngle({ heading: 10, out: 280 }), -90, '左に直角');
const S = createRequire(import.meta.url)('./scene.js');
for (const o of [null, { angle: 90, kind: 'two', dist: 200 }, { angle: 90, kind: 'small', dist: 0 }, { angle: -90, kind: null, dist: 50 },
  { angle: 150, kind: 'check', dist: 10 }, { angle: -170, kind: null, dist: 0 }, { angle: 180, kind: 'uturn', dist: 30 }, { angle: 10, kind: null, dist: 500 }])
  assert(/^<svg[^]*<\/svg>$/.test(S.draw(o)) && !/NaN|Infinity/.test(S.draw(o)), JSON.stringify(o));
const u = { sec: 100, turns: [{ kind: 'uturn' }] }, v = { sec: 110, turns: [] };
assert.deepEqual(G.rank([u, v], false), [v, u], 'Uターンのある道は後ろ');
assert.deepEqual(G.rank([u, c], false), [u, c], 'ただし遅すぎる道よりは前');
console.log('全部OK');
