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
  assert(/^<svg[^]*<\/svg>(<div class="(lanebar|laneinfo)">[^]*<\/div>)*$/.test(S.draw(o)) && !/NaN|Infinity/.test(S.draw(o)), JSON.stringify(o));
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

// 入力中の候補・各サービスの答えのそろえ方・同じ場所のまとめ
assert.deepEqual(G.suggestCats('じ'), ['ジム'], '1文字でも種類の候補');
assert.deepEqual(G.suggestCats(''), []);
const ph = G.fromPhoton({ features: [{ properties: { name: 'エニタイムフィットネス 渋谷店', countrycode: 'JP', city: '渋谷区', street: '道玄坂' }, geometry: { coordinates: [139.7, 35.66] } }, { properties: { name: 'Gym', countrycode: 'KR' }, geometry: { coordinates: [127, 37] } }] });
assert.equal(ph.length, 1, '日本以外は外す'); assert.deepEqual(ph[0].at, [35.66, 139.7]); assert.equal(ph[0].addr, '渋谷区道玄坂');
const yh = G.fromYahoo({ Feature: [{ Name: 'ゴールドジム', Geometry: { Coordinates: '139.70,35.69' }, Property: { Address: '東京都新宿区', Genre: [{ Name: 'フィットネスクラブ' }] } }, { Name: 'x', Geometry: { Coordinates: '' } }] });
assert.equal(yh.length, 1); assert.deepEqual(yh[0].at, [35.69, 139.7]); assert.equal(yh[0].kind, 'フィットネスクラブ');
const gg = G.fromGoogle({ places: [{ displayName: { text: 'ゴールドジム 新宿店' }, location: { latitude: 35.6902, longitude: 139.7001 }, formattedAddress: '日本、〒160-0022 東京都新宿区新宿3丁目', primaryTypeDisplayName: { text: 'ジム' }, currentOpeningHours: { openNow: true }, rating: 4.24, userRatingCount: 88 }] });
assert.equal(gg[0].addr, '東京都新宿区新宿3丁目', '国名と郵便番号は外す'); assert.equal(gg[0].extra, '営業中 ★4.2(88)');
assert.ok(G.fromGoogle({}).length === 0 && G.fromYahoo(null).length === 0 && G.fromPhoton(undefined).length === 0, '空の答えでも落ちない');
assert.ok(G.sameSpot(gg[0], yh[0]), '「店」の有無やスペースが違っても同じ場所');
assert.ok(!G.sameSpot(gg[0], { name: 'ゴールドジム 新宿店', at: [35.75, 139.7] }), '離れていれば別');
assert.ok(!G.sameSpot({ name: 'ジム', at: [35, 139] }, { name: 'ジムキッズ', at: [35, 139] }), '短い名前の部分一致ではまとめない');
let rec = G.remember([], gg[0]); rec = G.remember(rec, yh[0]); rec = G.remember(rec, ph[0]);
assert.equal(rec.length, 2, '同じ場所は1つ'); assert.equal(rec[0].name, 'エニタイムフィットネス 渋谷店', '新しいものが先');
assert.equal(Array.from({ length: 30 }, (_, i) => ({ name: '店' + i + 'ばん', at: [35 + i / 10, 139] })).reduce((l, h) => G.remember(l, h), []).length, 20, '20件まで');

// 出発地と目的地が近い（ぐるっと回る）ルートで、走りはじめにいきなり「着いた」にならない
{
  const shape = [[35, 139], [35, 139.003], [34.997, 139.003], [34.997, 139.0001], [34.9999, 139.0001]], cum = [0];
  for (let i = 1; i < shape.length; i++) cum.push(cum[i - 1] + G.dist(shape[i - 1], shape[i]));
  const r = { shape, cum }, hit = G.locate(r, [34.99995, 139.00003], null);
  assert.ok(hit.pos < 50, '最初はルートのはじめの方に重ねる: ' + hit.pos);
}
// 標識の登録があれば標識で決める
assert.equal(G.decide(10, { lanes: 2, signal: true }, 2, { two: true }).kind, 'two');
assert.equal(G.decide(10, { lanes: 3, signal: true }, 0, { small: true }).kind, 'small');
assert.equal(G.decide(15, { lanes: 3, signal: true }, 0, { two: true }), null, '左折には関係ない');
// ルート沿いの一時停止・標識・信号を交差点に結びつける
{
  const shape = [[35, 139], [35.0072, 139], [35.0072, 139.004]], cum = [0];
  for (let i = 1; i < 3; i++) cum.push(cum[i - 1] + G.dist(shape[i - 1], shape[i]));
  const r = { shape, cum, turns: [{ type: 1, pos: 0 }, { type: 10, pos: cum[1], facts: { lanes: 3, signal: false }, tl: 0, junction: { legs: [], signal: false } }, { type: 4, pos: cum[2] }] };
  assert.match(G.detailQL(r), /around:20,35\.00000,139\.00000/);
  G.applyDetails(r, [
    { lat: 35.0036, lon: 139, tags: { highway: 'stop' } },
    { lat: 35.00705, lon: 139.00008, tags: { traffic_sign: 'JP:327の9' } },
    { lat: 35.0072, lon: 139, tags: { highway: 'traffic_signals' } },
    { lat: 35.0036, lon: 139.01, tags: { highway: 'stop' } }]);   // ルートから遠い
  assert.equal(r.stops.length, 1, '道の上の一時停止だけ'); assert.ok(Math.abs(r.stops[0].pos - 400) < 5);
  assert.equal(r.turns[1].autoKind, 'small', '小回りの標識'); assert.ok(r.turns[1].junction.signal, '信号が見つかった');
  assert.ok(!r.turns[1].stop, '400m手前の一時停止はこの交差点のものではない');
  assert.equal(G.applyDetails({ ...r, turns: r.turns.map(t => ({ ...t })) }, [{ lat: 35.0070, lon: 139, tags: { highway: 'stop' } }]).turns[1].stop, true, '交差点の手前の一時停止');
}
assert.deepEqual(G.laneAt({ lanes: [{ a: 0, b: 100, n: 2, two: true }] }, 50), { a: 0, b: 100, n: 2, two: true });
assert.equal(G.laneAt({ lanes: [] }, 50), null);
assert.match(G.speech({ type: 10, kind: 'small', stop: true }, 300, '一番右の車線'), /一時停止があります。一番右の車線を走ってください/);
// 入る車線の案内
{
  const jn = { legs: [{ angle: 180, in: 3, out: 2, me: true }, { angle: 90, in: 1, out: 1, exit: true }], lanes: G.turnLanes([{ directions: 10 }, { directions: 2 }, { directions: 64 }]) };
  assert.equal(S.advice({ angle: 90, kind: 'small', junction: jn }).text, '一番右の車線');
  assert.equal(S.advice({ angle: 90, kind: 'two', junction: jn }).text, '一番左の車線');
  assert.equal(S.advice({ angle: 0, kind: null, junction: jn }).text, '一番左の車線');
  const svg = S.draw({ angle: 90, kind: 'small', dist: 100, junction: jn, stop: true, signs: { small: true } });
  assert.match(svg, /lanebar/); assert.match(svg, /止まれ/); assert.match(svg, /小回り/);
  assert.match(S.draw({ road: { in: 2, out: 0 }, stopAt: 30, goalAt: 60, goal: 'right' }), /止まれ[\s\S]*着/);
  assert.ok(S.approach(500) > S.approach(100) && S.approach(9999) === S.approach(500), '500mから近づいて見える');
}

// 道のタグから向きごとの車線数
assert.deepEqual(G.dirLanes({ lanes: '4' }), { f: 2, b: 2 });
assert.deepEqual(G.dirLanes({ lanes: '5', 'lanes:forward': '3' }), { f: 3, b: 2 });
assert.deepEqual(G.dirLanes({ lanes: '2', oneway: 'yes' }), { f: 2, b: 0 });
assert.deepEqual(G.dirLanes({ oneway: '-1', lanes: '1' }), { f: 0, b: 1 });
assert.deepEqual(G.dirLanes({ highway: 'residential' }), { f: null, b: null }, 'タグがなければわからない');
// 交差点につながる道の車線数を、地図のタグで確かめて入れる
{
  const at = [35, 139], N = (dlat, dlon) => ({ lat: 35 + dlat, lon: 139 + dlon });
  const t = { at, heading: 0, tl: 3, facts: { lanes: 2, signal: true }, junction: { legs: [{ angle: 180, in: 2, out: 2, me: true }, { angle: 90, in: 1, out: 1, exit: true }, { angle: -90, in: 1, out: 1 }] } };
  G.applyWays(t, [
    { type: 'way', tags: { highway: 'primary', lanes: '5', 'lanes:forward': '3' }, geometry: [N(-.002, 0), N(0, 0)] },          // 来た道（北向き）: 進む向き3、反対2
    { type: 'way', tags: { highway: 'secondary', lanes: '4' }, geometry: [N(0, -.002), N(0, 0), N(0, .002)] },                // 横の道: 片側2
    { type: 'way', tags: { highway: 'residential' }, geometry: [N(0, 0), N(.002, 0)] },                                       // タグなし
    { type: 'way', tags: { highway: 'primary', lanes: '9' }, geometry: [N(0, .01), N(.002, .01)] }]);                          // 通っていない道
  const [me, ex, lf] = t.junction.legs;
  assert.deepEqual([me.in, me.out, me.checked], [3, 2, true]);
  assert.deepEqual([ex.in, ex.out, ex.checked, lf.out, lf.checked], [2, 2, true, 2, true]);
  assert.equal(t.facts.lanes, 3, '二段階右折の判定にも使う');
  const info = S.draw({ angle: 90, kind: 'two', dist: 100, junction: t.junction });
  assert.match(info, /手前<\/span><b>3車線/); assert.match(info, /曲がる先<\/span><b>2車線/); assert.doesNotMatch(info, /推定/);
  assert.match(S.draw({ angle: 90, kind: 'two', dist: 100 }), /車線のデータなし/);
}

// AI（Gemini）で探す
assert.deepEqual(G.aiJson('```json\n{"words":["ジム"],"conditions":["24時間"]}\n```'), { words: ['ジム'], conditions: ['24時間'] }, '囲みがあっても読める');
assert.equal(G.aiJson('ごめんなさい'), null); assert.equal(G.aiJson('{壊れた'), null); assert.equal(G.aiJson(undefined), null);
{
  const pq = G.mergeQuery(G.placeQuery('ジム'), ['コンビニ', 'セブン', 3, '']);
  assert.deepEqual(pq.cats.map(c => c[1]), ['ジム', 'コンビニ']); assert.match(pq.name, /セブン/);
  const list = [{ name: 'A' }, { name: 'B' }, { name: 'C' }];
  assert.deepEqual(G.aiReorder(list, { order: [{ i: 2, why: '24時間営業' }, { i: 9 }, { i: 2 }, { i: 'x' }] }).map(h => h.name + (h.ai || '')), ['C24時間営業', 'A', 'B'], 'まちがった番号は無視');
  assert.equal(G.aiReorder(list, null), list, '答えがなければそのまま');
  assert.match(G.aiAskPrompt('夜遅くまでやってるジム'), /ジム、コンビニ/);
  const rp = G.aiRankPrompt('24時間のジム', ['24時間'], [{ name: 'エニタイム', d: 1234, hours: '24/7', at: [35, 139] }]);
  assert.match(rp, /"hours":"24\/7"/); assert.match(rp, /"km":1.2/); assert.doesNotMatch(rp, /35|139/, '位置は送らない');
}

// Mapbox の車線・信号・一時停止
{
  const shape = [[35, 139], [35.0072, 139], [35.0072, 139.004]], cum = [0];
  for (let i = 1; i < 3; i++) cum.push(cum[i - 1] + G.dist(shape[i - 1], shape[i]));
  const r = { shape, cum, stops: [], turns: [{ type: 1, pos: 0 }, { type: 10, pos: cum[1], at: shape[1], facts: { lanes: 2, signal: false }, tl: 0, signs: {}, junction: { legs: [{ angle: 180, in: 2, out: 2, me: true }, { angle: 90, in: 1, out: 1, exit: true }], lanes: [], signal: false } }, { type: 4, pos: cum[2] }] };
  assert.equal(G.mapboxChunks(r).length, 1, '1.2kmなら1回');
  const ch = G.mapboxChunks(r, 10, 50);
  assert.equal(ch.length, 3, '10mおき・50点ずつなら3回'); assert.deepEqual(ch[1][0], ch[0][49], 'つなぎ目は重ねる');
  const xs = G.mapboxIntersections({ matchings: [{ legs: [{ steps: [{ intersections: [
    { location: [139, 35.0036], stop_sign: true },
    { location: [139.00002, 35.0072], traffic_signal: true, lanes: [{ indications: ['left', 'straight'], valid: true }, { indications: ['straight'], valid: true }, { indications: ['right'], valid: true, active: true }] },
    { location: [139.1, 35.1], traffic_signal: true }] }] }] }] });
  assert.deepEqual(xs[1].lanes, [{ dirs: 10, go: 1 }, { dirs: 2, go: 1 }, { dirs: 64, go: 2 }]);
  G.applyMapbox(r, xs);
  const t = r.turns[1];
  assert.equal(r.stops.length, 1, '途中の一時停止'); assert.equal(t.junction.legs[0].in, 3, '右折レーンを入れて3車線');
  assert.equal(t.autoKind, 'two', '信号あり・右折レーンで3車線 → 二段階右折'); assert.equal(t.junction.legs[0].src, 'Mapbox');
  assert.match(S.draw({ angle: 90, kind: 'two', dist: 100, junction: t.junction }), /<i>Mapbox<\/i>/);
  assert.deepEqual(G.mapboxIntersections(null), []);
}
console.log('全部OK');
