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
// 交差点のかたち
const ed = (o) => ({ end_shape_index: 5, internal_intersection: false, end_node: {}, ...o });
const jn = G.junction([ed({ lane_count: 3, traversability: 'both', end_heading: 0, end_node: { traffic_signal: true, intersecting_edges: [
  { begin_heading: 270, road_class: 'tertiary', driveability: 'both' }, { begin_heading: 2, road_class: 'primary', driveability: 'both', from_edge_name_consistency: true },
  { begin_heading: 120, road_class: 'residential' }] } }), { begin_heading: 90, lane_count: 1, traversability: 'forward', end_shape_index: 9 }], 5);
const leg = a => jn.legs.find(l => Math.abs(l.angle - a) < 5);
assert(jn.signal);
assert.deepEqual([leg(180).in, leg(180).out], [3, 3], '来た道は片側3車線');
assert.deepEqual([leg(90).out, leg(90).in], [1, 0], '曲がる先は一方通行');
assert.equal(leg(2).in, 3, '同じ名前でまっすぐ続く道は同じ車線数');
assert.equal(leg(-90).out, 1);
assert(!leg(120), '車の通れない道は入れない');
const div = G.junction([ed({ lane_count: 2, traversability: 'forward', end_heading: 0, end_node: { intersecting_edges: [{ begin_heading: 181, road_class: 'primary', driveability: 'forward' }] } }), { begin_heading: 270, lane_count: 1, traversability: 'both', end_shape_index: 9 }], 5);
assert.equal(div.legs.find(l => l.me).out, 2, '中央分離帯の反対側も同じ車線数');
assert.equal(G.junction(null, 5), null);
assert(S.draw({ angle: 90, kind: 'two', dist: 50, junction: jn }).includes('url(#a-two)'));
// 車線ごとの矢印（右折レーン）を使った判定
assert.equal(G.judge(10, [e(1, 2, false), e(2, 2, true)], 2, 0, 3).kind, 'two', '右折レーンで3車線になれば二段階');
assert.equal(G.judge(10, [e(1, 2, false), e(2, 2, true)], 2, 0, 2).kind, 'small', '手前も2車線ならふつうの右折');
assert.equal(G.judge(10, [e(1, 2, false), e(2, 2, true)], 2, 0, 0).kind, 'check', '車線の矢印がなければ確認');
const tl = G.turnLanes([{ directions: 10 }, { directions: 64, active: 64 }]);
assert.deepEqual(tl, [{ dirs: 10, go: 0 }, { dirs: 64, go: 2 }]);
assert.deepEqual(G.turnLanes([{ directions: 2 }]), [], '1車線だけなら使わない');
assert.equal(G.limitAt({ limits: [{ a: 0, b: 100, v: 20 }] }, 50), 20);
assert.equal(G.limitAt({ limits: [{ a: 0, b: 100, v: 20 }] }, 150), null);
assert(S.draw({ angle: 90, kind: 'small', dist: 50, name: '<学園>&通り', junction: G.junction([ed({ lane_count: 2, traversability: 'both', end_heading: 0 }), { begin_heading: 90, lane_count: 1, traversability: 'both' }], 5, tl) }).includes('&lt;学園&gt;&amp;通り'), '道の名前は文字として安全に入れる');
// 場所さがし
const pq = G.placeQuery('近くのジム');
assert.deepEqual(pq.cats.map(c => c[1]), ['ジム'], '「近くの」をはずして種類を読む');
assert.equal(G.placeQuery('じむ').cats[0][1], 'ジム', 'ひらがなでもよい');
assert.match('ジムキッズ', new RegExp(G.placeQuery('じむ').name), 'ひらがなで入れてもカタカナの名前に当たる');
assert.equal(G.placeQuery('ファミマ').name, 'ファミリーマート');
assert.equal(G.placeQuery('駐輪場').cats[0][1], 'バイク・自転車の駐輪場');
assert.equal(G.placeQuery('東京駅').cats[0][1], '駅');
assert.equal(G.placeQuery('a"b').name, 'a\\"b', '問い合わせの文字をこわさない');
const ql = G.overpassQL(pq, [35.4, 133, 35.5, 133.1]);
assert(ql.includes('nwr["leisure"="fitness_centre"]["name"](35.40000,133.00000,35.50000,133.10000);') && ql.includes('nwr["name"~"ジム",i]'));
assert.equal(G.overpassQL(G.placeQuery('x'), [0, 0, 1, 1]), '', '1文字で種類もなければ送らない');
assert.equal(G.poiKind({ leisure: 'fitness_centre' }), 'ジム');
assert.equal(G.poiKind({ amenity: 'place_of_worship', religion: 'shinto' }), '神社');
assert.equal(G.poiKind({ cuisine: 'ramen;gyoza', amenity: 'restaurant' }), 'ラーメン');
assert.equal(G.poiKind({ shop: 'toys' }), '');
console.log('全部OK');
