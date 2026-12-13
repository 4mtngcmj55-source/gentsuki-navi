// 原付ナビの判断部分（画面に関係しない計算だけ）。test.mjs で確認できる。
(function (root) {
  'use strict';
  const RIGHT = [9, 10, 11, 18, 20];   // 右折あつかいの案内番号（Valhalla）
  const UTURN = [12, 13];

  function decode(s) {
    let i = 0, la = 0, lo = 0; const out = [];
    const next = () => { let r = 0, h = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << h; h += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
    while (i < s.length) { la += next(); lo += next(); out.push([la / 1e6, lo / 1e6]); }
    return out;
  }
  const rad = d => d * Math.PI / 180;
  function dist(a, b) {
    const x = rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), y = rad(b[0] - a[0]);
    return Math.hypot(x, y) * 6371000;
  }
  function bearing(a, b) {
    const x = (b[1] - a[1]) * Math.cos(rad(a[0])), y = b[0] - a[0];
    return (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
  }
  const angle = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
  function cumulative(p) { const c = [0]; for (let i = 1; i < p.length; i++) c.push(c[i - 1] + dist(p[i - 1], p[i])); return c; }

  // 道路交通法34条5項: 信号のある交差点 + 進む側の車線が3つ以上 → 二段階右折（標識があれば標識が優先）。
  // kind: two=二段階 / check=標識を確認 / small=ふつうの右折 / uturn / null=右折ではない
  // tl: 交差点の手前の車線の数（右折レーンなども入れた、地図の車線ごとの矢印の数。なければ0）
  // 交差点の手前（60mまで）の車線数と、40m以内の信号
  function facts(edges, idx, prevIdx) {
    if (!edges || !edges.length) return null;
    let back = 0, lanes = 0, signal = false;
    for (let i = edges.length - 1; i >= 0; i--) {
      const e = edges[i];
      if (e.end_shape_index > idx) continue;
      if (e.end_shape_index <= prevIdx || back > 60) break;
      if (back <= 40 && (e.traffic_signal || (e.end_node && e.end_node.traffic_signal))) signal = true;
      if (!e.internal_intersection) lanes = Math.max(lanes, e.lane_count || 0);
      back += (e.length || 0) * 1000;
    }
    return { lanes, signal };
  }
  const judge = (type, edges, idx, prevIdx, tl = 0) => decide(type, facts(edges, idx, prevIdx), tl);
  // signs: 地図に登録された標識（two: 原付の右折方法・二段階、small: 同・小回り）。標識があれば標識が優先
  function decide(type, f, tl = 0, signs = {}) {
    if (UTURN.includes(type)) return { kind: 'uturn', why: 'Uターンできる場所か標識を確認。できなければ先で左折して戻る' };
    if (!RIGHT.includes(type)) return null;
    if (signs.two) return { kind: 'two', why: '「原付の二段階右折」の標識が地図に登録されています' };
    if (signs.small) return { kind: 'small', why: '「原付の小回り右折（二段階禁止）」の標識が地図に登録されています' };
    if (!f) return { kind: 'check', why: '車線と信号の情報が取れませんでした' };
    let { lanes, signal } = f;
    const gentle = type !== 10 && type !== 11, added = tl > lanes;
    lanes = Math.max(lanes, tl);
    if (!lanes) return { kind: 'check', why: '車線の情報がありません' };
    if (added && signal && lanes >= 3 && !gentle) return { kind: 'two', why: `信号あり・右折レーンなどを入れて${lanes}車線` };
    if (signal && lanes >= 3) return gentle
      ? { kind: 'check', why: `信号あり・${lanes}車線。ゆるい右方向なので、右折にあたるか確認` }
      : { kind: 'two', why: `信号あり・進む側が${lanes}車線` };
    if (signal && lanes === 2 && tl === 2) return { kind: 'small', why: '信号あり・交差点の手前も2車線' };
    if (signal && lanes === 2) return { kind: 'check', why: '信号あり・2車線。右折レーンが増えて3車線なら二段階右折' };
    if (!signal && lanes >= 3) return { kind: 'check', why: `${lanes}車線。地図に信号の登録がないので、信号があれば二段階右折` };
    return { kind: 'small', why: signal ? '信号あり・進む側は1車線' : '地図では信号なし・2車線以下' };
  }

  // 自分で直した交差点（40m以内・同じ向きから入るとき）を優先
  function applyFix(t, fixes) {
    const f = fixes.find(f => dist(f.at, t.at) < 40 && angle(f.heading, t.heading) < 45);
    return f ? { ...t, kind: f.kind, why: '自分で確認して直した場所', fixed: true } : { ...t, fixed: false };
  }

  // 交差点のかたち: つながる道の向き（進む向きを0、来た道を180、右が+）と、交差点から出ていく車線数・入ってくる車線数。
  // 自分が通る道の車線数は地図データのとおり。ほかの道は車線数がもらえないので、道の種類から見当をつける。
  const GUESS = { motorway: 3, trunk: 2, primary: 2, secondary: 1, tertiary: 1 };
  const diff = (a, b) => ((a - b) % 360 + 540) % 360 - 180;
  // 交差点の手前の車線ごとの矢印（左から順）。dirs: 行ける向きのビット、go: この案内で使う車線か（2: 一番よい、1: 使える）
  const LANE_BITS = { through: 2, sharp_left: 4, left: 8, slight_left: 16, slight_right: 32, right: 64, sharp_right: 128, reverse: 256 };
  const turnLanes = ls => Array.isArray(ls) && ls.length > 1 ? ls.map(l => ({ dirs: l.directions || 0, go: 'active' in l ? 2 : 'valid' in l ? 1 : 0 })) : [];
  function junction(edges, idx, tl = []) {
    const i = edges ? edges.findIndex(e => e.end_shape_index === idx) : -1;
    if (i < 0) return null;
    let a = i; while (a > 0 && edges[a].internal_intersection) a--;   // 交差点の中の短い道（中央分離帯の切れ目など）はまとめる
    let b = i + 1; while (b < edges.length - 1 && edges[b].internal_intersection) b++;
    const ein = edges[a], eout = edges[b];
    if (!ein || ein.internal_intersection || ein.end_heading == null) return null;
    const lanes = e => Math.max(1, e.lane_count || 1), both = e => e.traversability === 'both';
    const legs = [{ angle: 180, in: lanes(ein), out: both(ein) ? lanes(ein) : 0, known: lanes(ein), me: true, data: !!ein.lane_count }];
    if (eout && eout.begin_heading != null)
      legs.push({ angle: diff(eout.begin_heading, ein.end_heading), out: lanes(eout), in: both(eout) ? lanes(eout) : 0, known: lanes(eout), exit: true, data: !!eout.lane_count });
    const nodes = edges.slice(a, b).map(e => e.end_node).filter(Boolean);
    for (const n of nodes) for (const x of n.intersecting_edges || []) {
      if (!x.driveability || x.begin_heading == null || x.use === 'service_road' && x.road_class === 'service_other') continue;   // 車の通れない道は描かない
      const angle = diff(x.begin_heading, ein.end_heading), g = x.from_edge_name_consistency && Math.abs(angle) < 30 ? lanes(ein) : GUESS[x.road_class] || 1;   // 同じ名前でまっすぐ続く道は同じ車線数
      const out = x.driveability !== 'backward' ? g : 0, inn = x.driveability !== 'forward' ? g : 0;
      const leg = legs.find(l => Math.abs(diff(l.angle, angle)) < 25);
      if (!leg) legs.push({ angle, out, in: inn });
      else if (leg.known) {   // 中央分離帯の反対側の車線
        if (out && !leg.out) { leg.out = leg.known; leg.median = true; }
        if (inn && !leg.in) { leg.in = leg.known; leg.median = true; }
      }
      else { leg.out = Math.max(leg.out, out); leg.in = Math.max(leg.in, inn); }
    }
    const me = legs[0];
    if (tl.length > me.in) me.in = tl.length;   // 交差点の手前で車線が増えている
    return { legs, lanes: tl.length === me.in ? tl : [], signal: nodes.some(n => n.traffic_signal) || edges.slice(a, b + 1).some(e => e.traffic_signal) };
  }

  function buildRoute(trip, edges) {
    const leg = trip.legs[0], shape = decode(leg.shape), cum = cumulative(shape), ms = leg.maneuvers;
    const turns = ms.map((m, i) => {
      const k = m.begin_shape_index, tl = turnLanes(m.lanes), f = facts(edges, k, i ? ms[i - 1].begin_shape_index : -1), j = decide(m.type, f, tl.length);
      let a = k; while (a > 0 && cum[k] - cum[a] < 25) a--;
      let b = k; while (b < shape.length - 1 && cum[b] - cum[k] < 25) b++;
      const names = m.street_names || [], heading = a < k ? bearing(shape[a], shape[k]) : (m.bearing_after || 0);
      return {
        type: m.type, pos: cum[k], at: shape[k], heading, out: b > k ? bearing(shape[k], shape[b]) : (m.bearing_after ?? heading),
        name: names.find(n => /[^\x00-\x7F]/.test(n)) || (names[0] && /^\d+$/.test(names[0]) ? names[0] + '号' : ''),
        kind: j && j.kind, why: j ? j.why : '', autoKind: j && j.kind, autoWhy: j ? j.why : '', junction: i ? junction(edges, k, tl) : null,
        facts: f, tl: tl.length, signs: {}, stop: false
      };
    });
    // 道ごとの制限速度（地図に登録があるところだけ）
    const limits = (edges || []).filter(e => typeof e.speed_limit === 'number' && e.speed_limit > 0)
      .map(e => ({ a: cum[e.begin_shape_index] || 0, b: cum[e.end_shape_index] || 0, v: e.speed_limit }));
    // 道ごとの車線数（進む向き）と、対面通行か
    const lanes = (edges || []).filter(e => !e.internal_intersection && e.lane_count)
      .map(e => ({ a: cum[e.begin_shape_index] || 0, b: cum[e.end_shape_index] || 0, n: e.lane_count, two: e.traversability === 'both' }));
    return { shape, cum, turns, limits, lanes, stops: [], km: trip.summary.length, sec: trip.summary.time, ferry: !!trip.summary.has_ferry, toll: !!trip.summary.has_toll };
  }
  const refix = (r, fixes) => { r.turns = r.turns.map(t => t.autoKind ? applyFix({ ...t, kind: t.autoKind, why: t.autoWhy }, fixes) : t); return r; };
  // 曲がる角度（右が+、左が-、度）。交差点の絵の矢印に使う
  const turnAngle = t => ((t.out - t.heading) % 360 + 540) % 360 - 180;
  const laneAt = (r, pos) => (r.lanes || []).find(x => pos >= x.a && pos < x.b) || null;
  const limitAt = (r, pos) => { const l = (r.limits || []).find(x => pos >= x.a && pos < x.b); return l ? l.v : null; };
  const count = (r, k) => r.turns.filter(t => t.kind === k).length;

  // Uターンのない道を先に。次に二段階右折が少ない順。ただし一番早い道の1.3倍より遅い道は後ろへ。
  function rank(routes, avoidTwo) {
    const best = Math.min(...routes.map(r => r.sec));
    const cost = r => (r.sec > best * 1.3 ? 1000 : 0) + count(r, 'uturn') * 3 + (avoidTwo ? count(r, 'two') + count(r, 'check') * 0.5 : 0);
    return [...routes].sort((a, b) => cost(a) - cost(b) || a.sec - b.sec);
  }

  // 現在地をルートの線に重ねる。last の近くを先に探し、外れていれば全体を探す。
  function locate(r, p, last) {
    const kx = Math.cos(rad(p[0]));
    const scan = (from, to) => {
      let best = { off: Infinity, pos: 0 };
      for (let i = 1; i < r.shape.length; i++) {
        if (r.cum[i] < from || r.cum[i - 1] > to) continue;
        const a = r.shape[i - 1], b = r.shape[i];
        const bx = (b[1] - a[1]) * kx, by = b[0] - a[0], px = (p[1] - a[1]) * kx, py = p[0] - a[0];
        const len = bx * bx + by * by, t = len ? Math.max(0, Math.min(1, (px * bx + py * by) / len)) : 0;
        const q = [a[0] + by * t, a[1] + (b[1] - a[1]) * t], off = dist(p, q);
        if (off < best.off) best = { off, pos: r.cum[i - 1] + (r.cum[i] - r.cum[i - 1]) * t, at: q };
      }
      return best;
    };
    if (last != null) { const near = scan(last - 60, last + 600); if (near.off < 50) return near; }
    else { const start = scan(-1, 400); if (start.off < 50) return start; }   // 走りはじめは、ルートのはじめの方を先に
    return scan(-1, Infinity);
  }
  function pointAt(r, pos) {
    const i = r.cum.findIndex(c => c >= pos);
    if (i < 0) return r.shape[r.shape.length - 1];
    if (i === 0) return r.shape[0];
    const t = (pos - r.cum[i - 1]) / ((r.cum[i] - r.cum[i - 1]) || 1), a = r.shape[i - 1], b = r.shape[i];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  // ---- ルート沿いの標識・一時停止・信号（OpenStreetMap の Overpass で取る） ----
  function detailQL(r) {
    const pts = []; let last = -1e9;
    r.shape.forEach((p, i) => { if (r.cum[i] - last >= 20 || i === r.shape.length - 1) { pts.push(p); last = r.cum[i]; } });
    if (pts.length < 2 || pts.length > 1500) return '';   // 30kmくらいまで
    const ln = pts.map(p => p[0].toFixed(5) + ',' + p[1].toFixed(5)).join(',');
    // 曲がる交差点につながる道（車線数を地図のタグで確かめる）
    const ways = r.turns.filter(t => t.junction && t.at).slice(0, 80)
      .map(t => `way(around:15,${t.at[0].toFixed(5)},${t.at[1].toFixed(5)})["highway"]["highway"!~"^(footway|path|steps|cycleway|pedestrian|track|corridor|platform|bridleway|construction|proposed)$"];`).join('');
    return `[out:json][timeout:25];(node(around:20,${ln})["highway"~"^(traffic_signals|stop)$"];node(around:25,${ln})["traffic_sign"];);out;`
      + (ways ? `(${ways});out tags geom;` : '');
  }
  // 道のタグから、道の向き（f: 描いた向き、b: 逆向き）ごとの車線数。わからなければ null
  function dirLanes(tg) {
    const n = k => { const v = parseInt(tg[k], 10); return v > 0 ? v : null; };
    const all = n('lanes'), both = n('lanes:both_ways') || 0;
    if (tg.oneway === '-1') return { f: 0, b: all || n('lanes:backward') };
    if (['yes', '1', 'true'].includes(tg.oneway) || tg.junction === 'roundabout' || (tg.highway === 'motorway' && tg.oneway !== 'no')) return { f: all || n('lanes:forward'), b: 0 };
    let f = n('lanes:forward'), b = n('lanes:backward');
    if (all && f && !b) b = Math.max(1, all - f - both);
    if (all && b && !f) f = Math.max(1, all - b - both);
    if (all && !f && !b) f = b = Math.max(1, Math.floor((all - both) / 2));
    return { f, b };
  }
  // 交差点から出ていく道の向き（ways の形から）ごとに、出ていく車線・入ってくる車線を数えて、交差点の絵の道（leg）に入れる
  function applyWays(t, ways) {
    const jn = t.junction; if (!jn || !jn.legs || !t.at) return;
    const got = new Map();
    for (const w of ways) {
      const g = (w.geometry || []).map(p => [p.lat, p.lon]); if (g.length < 2) continue;
      let k = 0; g.forEach((p, i) => { if (dist(p, t.at) < dist(g[k], t.at)) k = i; });
      if (dist(g[k], t.at) > 12) continue;   // この交差点を通っていない道
      const { f, b } = dirLanes(w.tags || {});
      const arm = (step, out, inn) => {
        let j = k, d = 0;
        while (j + step >= 0 && j + step < g.length && d < 20) { d += dist(g[j], g[j + step]); j += step; }
        if (j === k) return;
        const ang = diff(bearing(g[k], g[j]), t.heading), leg = jn.legs.reduce((best, l) => Math.abs(diff(l.angle, ang)) < Math.abs(diff(best.angle, ang)) ? l : best, jn.legs[0]);
        if (Math.abs(diff(leg.angle, ang)) > 30) return;
        const x = got.get(leg) || { out: null, in: null, n: 0 };
        if (out != null) x.out = Math.max(x.out ?? 0, out);
        if (inn != null) x.in = Math.max(x.in ?? 0, inn);
        x.n++; got.set(leg, x);
      };
      arm(1, f, b); arm(-1, b, f);
    }
    for (const [leg, x] of got) {
      if (x.out == null || x.in == null) continue;   // 車線数のタグがない道は、今までどおり
      if (leg.me) { leg.road = x.in; t.facts = t.facts && { ...t.facts, lanes: x.in }; }
      leg.out = x.out; leg.in = leg.me ? Math.max(x.in, t.tl || 0) : x.in; leg.checked = true;
    }
  }
  // 日本の標識番号: 330 一時停止、327の8 原付の右折方法（二段階）、327の9 同（小回り）
  const SIGN = { stop: /(^|[^0-9])330([^0-9の_-]|$)/, two: /327\s*(の|-|_)?\s*8([^0-9]|$)/, small: /327\s*(の|-|_)?\s*9([^0-9]|$)/ };
  function applyDetails(r, els) {
    const stops = [];
    for (const t of r.turns) { t.signs = {}; t.stop = false; t.signalSeen = false; }
    const ways = (els || []).filter(e => e.type === 'way');
    for (const t of r.turns) applyWays(t, ways);
    for (const e of els || []) {
      if (e.lat == null) continue;
      const tg = e.tags || {}, ts = String(tg.traffic_sign || ''), hit = locate(r, [e.lat, e.lon]);
      const stop = tg.highway === 'stop' || SIGN.stop.test(ts), two = SIGN.two.test(ts), small = SIGN.small.test(ts), sig = tg.highway === 'traffic_signals';
      if (stop && hit.off < (tg.highway === 'stop' ? 6 : 12)) stops.push({ pos: hit.pos });   // 自分の通る道の上（標識は道の横）
      if (hit.off > 15) continue;
      for (const t of r.turns) {   // 交差点の手前60m〜交差点の中までにあるものを、その交差点のものとする
        const back = t.pos - hit.pos;
        if (!t.type || back < -15 || back > 60) continue;
        if (two) t.signs.two = true;
        if (small) t.signs.small = true;
        if (sig && back <= 40) t.signalSeen = true;
      }
    }
    stops.sort((a, b) => a.pos - b.pos);
    r.stops = stops.filter((x, i) => !i || x.pos - stops[i - 1].pos > 15);
    for (const t of r.turns) {
      t.stop = r.stops.some(x => t.pos - x.pos >= -3 && t.pos - x.pos <= 40);
      if (t.signalSeen && t.facts) t.facts = { ...t.facts, signal: true };
      if (t.signalSeen && t.junction) t.junction.signal = true;
      const j = decide(t.type, t.facts, t.tl, t.signs);
      if (j) { t.autoKind = j.kind; t.autoWhy = j.why; }
    }
    r.details = true;
    return r;
  }

  const WORD = { 9: '右方向', 10: '右折', 11: '鋭く右折', 12: 'Uターン', 13: 'Uターン', 14: '鋭く左折', 15: '左折', 16: '左方向', 17: '直進', 18: '右方向の分かれ道', 19: '左方向の分かれ道', 20: '右の出口', 21: '左の出口', 23: '右側の道', 24: '左側の道', 25: '合流', 26: 'ロータリーに入る', 27: 'ロータリーを出る', 28: 'フェリーに乗る', 29: 'フェリーを降りる', 37: '右に合流', 38: '左に合流' };
  const ARROW = { 9: '↗', 10: '→', 11: '↘', 12: '↩', 13: '↩', 14: '↙', 15: '←', 16: '↖', 17: '↑', 18: '↗', 19: '↖', 20: '↗', 21: '↖', 23: '↗', 24: '↖', 26: '↻', 27: '↻' };
  function label(t) {
    if (t.type >= 4 && t.type <= 6) return '目的地';
    if (t.type <= 3) return '出発';
    if (t.kind === 'two') return '二段階右折';
    if (t.kind === 'check') return '右折（標識を確認）';
    if (t.kind === 'small') return t.type === 10 || t.type === 11 ? 'ふつうの右折' : WORD[t.type];
    return WORD[t.type] || '';
  }
  function speech(t, m, lane = '') {
    const tail = (t.stop ? '一時停止があります。' : '') + (lane && t.kind !== 'two' ? lane + 'を走ってください。' : '');
    return speech1(t, m) + tail;
  }
  function speech1(t, m) {
    const d = m > 60 ? `およそ${m >= 1000 ? (m / 1000).toFixed(1) + 'キロ' : Math.round(m / 50) * 50 + 'メートル'}先、` : 'まもなく、';
    if (t.kind === 'two') return d + '二段階右折です。左端を走って、交差点をまっすぐ渡ってから向きを変えてください。';
    if (t.kind === 'check') return d + '右折です。二段階右折かどうか、標識と車線を確認してください。';
    if (t.kind === 'uturn') return d + 'ユーターンの案内です。できる場所か標識を確認してください。';
    return d + label(t).replace('ふつうの', '') + 'です。';
  }
  // ---- 場所さがし（お店や施設の種類） ----
  // 言葉 → OpenStreetMap のタグ。[言葉の候補, 表示名, タグの条件...]。条件は Overpass の書き方
  const PLACES = [
    [['ジム', 'フィットネス', 'トレーニング', '筋トレ'], 'ジム', '["leisure"="fitness_centre"]', '["leisure"="sports_centre"]', '["sport"="fitness"]'],
    [['コンビニ'], 'コンビニ', '["shop"="convenience"]'],
    [['スーパー', '食料品'], 'スーパー', '["shop"="supermarket"]'],
    [['ガソリン', 'ガソスタ', '給油', 'スタンド'], 'ガソリンスタンド', '["amenity"="fuel"]'],
    [['駐輪', 'バイク置', 'バイク駐車', '原付置', 'バイクパーキング'], 'バイク・自転車の駐輪場', '["amenity"="motorcycle_parking"]', '["amenity"="bicycle_parking"]'],
    [['駐車場', 'パーキング'], '駐車場', '["amenity"="parking"]'],
    [['カフェ', '喫茶', 'コーヒー'], 'カフェ', '["amenity"="cafe"]'],
    [['ラーメン', 'らーめん'], 'ラーメン', '["cuisine"~"ramen"]'],
    [['うどん'], 'うどん', '["cuisine"~"udon"]'],
    [['そば', '蕎麦'], 'そば', '["cuisine"~"soba"]'],
    [['寿司', 'すし', '鮨'], '寿司', '["cuisine"~"sushi"]'],
    [['焼肉', '焼き肉'], '焼肉', '["cuisine"~"bbq|yakiniku"]'],
    [['カレー'], 'カレー', '["cuisine"~"curry"]'],
    [['牛丼', '丼'], '丼もの', '["cuisine"~"beef_bowl|donburi"]'],
    [['ハンバーガー', 'バーガー', 'ファストフード'], 'ファストフード', '["amenity"="fast_food"]'],
    [['居酒屋', '飲み屋', 'バー'], '居酒屋・バー', '["amenity"~"^(pub|bar)$"]', '["cuisine"~"izakaya"]'],
    [['レストラン', 'ご飯', 'ごはん', '食事', '飲食', 'ランチ', 'ディナー', '定食'], '飲食店', '["amenity"~"^(restaurant|fast_food|food_court)$"]'],
    [['病院', 'クリニック', '医院', '内科', '外科'], '病院', '["amenity"~"^(hospital|clinic|doctors)$"]'],
    [['歯医者', '歯科'], '歯医者', '["amenity"="dentist"]'],
    [['薬局', 'ドラッグ', '薬'], '薬局・ドラッグストア', '["amenity"="pharmacy"]', '["shop"="chemist"]'],
    [['トイレ'], 'トイレ', '["amenity"="toilets"]'],
    [['銀行'], '銀行', '["amenity"="bank"]'],
    [['ATM', 'ａｔｍ', 'エーティーエム'], 'ATM', '["amenity"="atm"]', '["atm"="yes"]'],
    [['郵便', 'ポスト'], '郵便局', '["amenity"="post_office"]'],
    [['コインランドリー', 'ランドリー'], 'コインランドリー', '["shop"~"^(laundry|dry_cleaning)$"]'],
    [['本屋', '書店'], '本屋', '["shop"="books"]'],
    [['100均', '百均', '100円'], '100円ショップ', '["shop"="variety_store"]'],
    [['ホームセンター'], 'ホームセンター', '["shop"~"^(doityourself|hardware)$"]'],
    [['家電'], '家電', '["shop"="electronics"]'],
    [['服', '洋服', 'アパレル'], '服', '["shop"="clothes"]'],
    [['美容院', '美容室', '床屋', '理容', 'ヘアサロン'], '美容院・床屋', '["shop"="hairdresser"]'],
    [['温泉', '銭湯', 'スパ', 'サウナ'], '温泉・銭湯', '["amenity"="public_bath"]', '["leisure"="sauna"]'],
    [['公園'], '公園', '["leisure"="park"]'],
    [['図書館'], '図書館', '["amenity"="library"]'],
    [['大学'], '大学', '["amenity"="university"]'],
    [['学校', '小学校', '中学', '高校'], '学校', '["amenity"~"^(school|college)$"]'],
    [['駅'], '駅', '["railway"="station"]'],
    [['ホテル', '宿', '旅館'], 'ホテル・宿', '["tourism"~"^(hotel|guest_house|motel|hostel)$"]'],
    [['カラオケ'], 'カラオケ', '["amenity"="karaoke_box"]'],
    [['映画'], '映画館', '["amenity"="cinema"]'],
    [['バイク屋', 'バイクショップ', 'バイク用品'], 'バイク屋', '["shop"="motorcycle"]'],
    [['自転車屋', 'サイクルショップ'], '自転車屋', '["shop"="bicycle"]'],
    [['洗車'], '洗車場', '["amenity"="car_wash"]'],
    [['役所', '役場', '市役所'], '役所', '["amenity"="townhall"]'],
    [['警察', '交番'], '警察・交番', '["amenity"="police"]'],
    [['神社'], '神社', '["amenity"="place_of_worship"]["religion"="shinto"]'],
    [['寺'], 'お寺', '["amenity"="place_of_worship"]["religion"="buddhist"]'],
    [['ショッピング', 'モール', 'デパート', '百貨店'], 'ショッピング', '["shop"~"^(mall|department_store)$"]']
  ];
  // よく使う呼び方 → 地図に入っている名前
  const NICK = { 'ファミマ': 'ファミリーマート', 'セブン': 'セブン.?イレブン', 'マック': 'マクドナルド', 'マクド': 'マクドナルド', 'スタバ': 'スターバックス', 'ドンキ': 'ドン.?キホーテ', 'ミスド': 'ミスタードーナツ', 'ケンタ': 'ケンタッキー', 'サイゼ': 'サイゼリヤ', 'エニタイム': 'エニタイム', 'ユニクロ': 'ユニクロ', 'コメダ': 'コメダ' };
  const kana = t => t.normalize('NFKC').replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));   // ひらがな→カタカナ
  // 検索の言葉を読み解く。cats: 当てはまる種類、name: 名前で探すときの言葉（正規表現）
  function placeQuery(q) {
    const t = q.normalize('NFKC').replace(/\s+/g, '').replace(/^(近く|近所|周辺|付近|この辺|このあたり)の?/, '').replace(/(の?(近く|周辺|付近)|を探す|どこ|ある)$/, '');
    const k = kana(t), cats = PLACES.filter(([words]) => words.some(w => k.includes(kana(w)) || (k.length >= 2 && kana(w).startsWith(k))));
    const nick = Object.keys(NICK).find(n => k.startsWith(kana(n)));
    const escape = x => x.replace(/[.*+?^${}()|[\]\\"]/g, '\\$&');
    return { text: t, cats, name: nick ? NICK[nick] : t.length >= 2 ? (k === t ? escape(t) : escape(t) + '|' + escape(k)) : '' };   // ひらがなで入れてもカタカナの名前に当たる
  }
  // Overpass に送る問い合わせ。box: [南, 西, 北, 東]
  function overpassQL(pq, box) {
    const b = box.map(v => v.toFixed(5)).join(','), parts = [];
    for (const c of pq.cats) for (const f of c.slice(2)) parts.push(`nwr${f}["name"](${b});`);
    if (pq.name) for (const key of ['name', 'name:ja', 'brand']) parts.push(`nwr["${key}"~"${pq.name}",i](${b});`);
    return parts.length ? `[out:json][timeout:20];(${parts.join('')});out center tags 120;` : '';
  }
  // 見つかった場所の種類を日本語で
  function poiKind(tags) {
    for (const [, label, ...fs] of PLACES)
      if (fs.some(f => [...f.matchAll(/\["([^"]+)"(=|~)"([^"]+)"\]/g)].every(([, k, op, v]) => tags[k] != null && (op === '=' ? tags[k] === v : new RegExp(v).test(tags[k]))))) return label;
    return '';
  }

  // 打っている途中に出す種類の候補（「じ」→ジム など）
  function suggestCats(q) {
    const k = kana(q.normalize('NFKC').replace(/\s+/g, ''));
    if (!k) return [];
    return PLACES.filter(([words]) => words.some(w => kana(w).startsWith(k) || (k.length >= 2 && k.includes(kana(w))))).map(c => c[1]).slice(0, 4);
  }
  // 各サービスの答えを {name, at, kind, addr, extra} にそろえる
  function fromPhoton(j) {
    return ((j && j.features) || []).filter(f => !f.properties.countrycode || f.properties.countrycode === 'JP').map(f => {
      const p = f.properties, c = f.geometry.coordinates;
      return { name: p.name || [p.street, p.housenumber].filter(Boolean).join(' '), at: [c[1], c[0]], kind: '', addr: [p.state, p.city, p.district, p.locality, p.street].filter((v, i, a) => v && v !== p.name && a.indexOf(v) === i).join(''), src: 'photon' };
    }).filter(h => h.name);
  }
  function fromYahoo(j) {
    return ((j && j.Feature) || []).map(f => {
      const [lon, lat] = String(f.Geometry && f.Geometry.Coordinates || '').split(',').map(Number), p = f.Property || {};
      return { name: f.Name, at: [lat, lon], kind: (p.Genre && p.Genre[0] && p.Genre[0].Name) || '', addr: p.Address || '', src: 'yahoo' };
    }).filter(h => h.name && isFinite(h.at[0]) && isFinite(h.at[1]));
  }
  function fromGoogle(j) {
    return ((j && j.places) || []).map(p => {
      const extra = [];
      if (p.currentOpeningHours && p.currentOpeningHours.openNow != null) extra.push(p.currentOpeningHours.openNow ? '営業中' : '営業時間外');
      if (p.rating) extra.push(`★${p.rating.toFixed(1)}${p.userRatingCount ? `(${p.userRatingCount})` : ''}`);
      return { name: p.displayName && p.displayName.text, at: p.location && [p.location.latitude, p.location.longitude], kind: (p.primaryTypeDisplayName && p.primaryTypeDisplayName.text) || '', addr: (p.formattedAddress || '').replace(/^日本、?\s*(〒\d{3}-\d{4}\s*)?/, ''), extra: extra.join(' '), src: 'google' };
    }).filter(h => h.name && h.at);
  }
  // 同じ場所か（名前が同じか片方を含み、近い）
  const nameKey = s => kana(s || '').toLowerCase().replace(/[\s・･\-ー－()（）「」]/g, '').replace(/(店|支店)$/, '');
  function sameSpot(a, b) {
    const x = nameKey(a.name), y = nameKey(b.name);
    if (!x || !y) return false;
    const near = dist(a.at, b.at);
    return (x === y && near < 300) || ((x.includes(y) || y.includes(x)) && Math.min(x.length, y.length) >= 3 && near < 120);
  }
  // 最近選んだ場所。新しいものを先に、同じ場所は1つに
  function remember(list, h, max = 20) {
    return [{ name: h.name, at: h.at, kind: h.kind || '', addr: h.addr || '' }, ...list.filter(x => !sameSpot(x, h))].slice(0, max);
  }

  // ---- Mapbox（キーを入れたときだけ）: ルートを Mapbox の地図に重ねて、交差点ごとの車線の矢印・信号・一時停止をもらう ----
  // ルートを40mおきの点にして、100点ずつに分ける（Map Matching API は1回100点まで）
  function mapboxChunks(r, step = 40, size = 100, max = 10) {
    const total = r.cum[r.cum.length - 1], pts = [];
    for (let d = 0; d < total; d += step) pts.push(pointAt(r, d));   // まっすぐで点が少ない道も、同じ間隔で
    pts.push(r.shape[r.shape.length - 1]);
    const out = [];
    for (let i = 0; i < pts.length - 1 && out.length < max; i += size - 1) out.push(pts.slice(i, i + size));
    return out;
  }
  const MB_BITS = { straight: 2, 'sharp left': 4, left: 8, 'slight left': 16, 'slight right': 32, right: 64, 'sharp right': 128, uturn: 256 };
  // Map Matching の答えから、交差点の一覧 {at, lanes, signal, stop}
  function mapboxIntersections(res) {
    const out = [];
    for (const m of (res && res.matchings) || []) for (const l of m.legs || []) for (const st of l.steps || []) for (const x of st.intersections || []) {
      if (!x.location) continue;
      out.push({
        at: [x.location[1], x.location[0]], signal: !!x.traffic_signal, stop: !!x.stop_sign,
        lanes: Array.isArray(x.lanes) && x.lanes.length > 1 ? x.lanes.map(a => ({ dirs: (a.indications || []).reduce((v, k) => v | (MB_BITS[k] || 0), 0), go: a.active ? 2 : a.valid ? 1 : 0 })) : null
      });
    }
    return out;
  }
  function applyMapbox(r, xs) {
    r.stops = r.stops || [];
    for (const x of xs) {
      const hit = locate(r, x.at); if (hit.off > 20) continue;
      if (x.stop && !r.stops.some(s => Math.abs(s.pos - hit.pos) < 20)) r.stops.push({ pos: Math.max(0, hit.pos - 5) });   // 停止線は交差点の少し手前
      const t = r.turns.find(t => t.type > 3 && t.junction && Math.abs(t.pos - hit.pos) < 20);
      if (!t) continue;
      if (x.signal) { if (t.facts) t.facts = { ...t.facts, signal: true }; t.junction.signal = true; }
      if (x.stop) t.stop = true;
      if (x.lanes) {
        const me = t.junction.legs.find(g => g.me);
        if (me) { me.in = x.lanes.length; me.checked = true; me.src = 'Mapbox'; }
        t.junction.lanes = x.lanes; t.tl = x.lanes.length;
      }
      const j = decide(t.type, t.facts, t.tl, t.signs || {});
      if (j) { t.autoKind = j.kind; t.autoWhy = j.why; }
    }
    r.stops.sort((a, b) => a.pos - b.pos);
    r.mapbox = true;
    return r;
  }

  // ---- AI（Gemini）で探す: 言葉の意味を読み取る・見つかった場所を条件で並べ直す ----
  // 送るのは検索した言葉と、見つかった場所の名前・種類・営業時間などだけ（自分の位置は送らない）
  const CAT_NAMES = () => PLACES.map(c => c[1]);
  function aiAskPrompt(q) {
    return `あなたは原付バイク用ナビの「行き先さがし」を手伝います。利用者が入力した言葉から、地図で探すための短い言葉を最大3つと、店を選ぶ条件を取り出してください。
探す言葉は、次の種類の名前があればそれを優先して使い、店の名前（チェーン名）が書かれていればそのまま入れてください: ${CAT_NAMES().join('、')}
条件は「24時間」「安い」「駐輪場あり」など、入力にはっきり書かれているものだけにしてください。推測で足さないでください。
入力: ${JSON.stringify(q)}
JSONだけを返してください: {"words":["..."],"conditions":["..."]}`;
  }
  function aiRankPrompt(q, cond, list) {
    const rows = list.map((h, i) => ({ i, name: h.name, kind: h.kind || undefined, hours: h.hours || undefined, open: h.extra || undefined, addr: h.addr || undefined, km: +(h.d / 1000).toFixed(1) }));
    return `原付バイク用ナビの行き先さがしです。利用者の希望に合う順に、候補の番号を並べてください。
希望: ${JSON.stringify(q)}${cond.length ? '（条件: ' + cond.join('、') + '）' : ''}
候補（km は今の場所からの距離）: ${JSON.stringify(rows)}
ルール: 候補にある情報だけで判断し、わからないことは「不明」と書く。希望とまったく関係ない候補は入れない。理由は20字以内の日本語。
JSONだけを返してください: {"order":[{"i":0,"why":"..."}]}`;
  }
  // AI の答え（JSON の文字列）を読む。おかしな答えなら null
  function aiJson(text) {
    if (typeof text !== 'string') return null;
    const m = text.match(/\{[\s\S]*\}/); if (!m) return null;
    try { return JSON.parse(m[0]); } catch { return null; }
  }
  // 読み取った言葉を、ふだんの検索の言葉に足す
  function mergeQuery(pq, words) {
    const cats = [...pq.cats], names = pq.name ? [pq.name] : [];
    for (const w of (words || []).filter(w => typeof w === 'string' && w.trim()).slice(0, 3)) {
      const x = placeQuery(w);
      for (const c of x.cats) if (!cats.includes(c)) cats.push(c);
      if (x.name && !names.includes(x.name)) names.push(x.name);
    }
    return { ...pq, cats, name: names.join('|') };
  }
  // AI が選んだ順に並べ直す（選ばれなかったものは後ろに、元の順で）。番号のまちがいは無視
  function aiReorder(list, ans) {
    const order = ans && Array.isArray(ans.order) ? ans.order : [];
    const seen = new Set(), top = [];
    for (const o of order) {
      const i = o && Number.isInteger(o.i) ? o.i : -1;
      if (i < 0 || i >= list.length || seen.has(i)) continue;
      seen.add(i); top.push({ ...list[i], ai: typeof o.why === 'string' ? o.why.slice(0, 40) : '' });
    }
    return top.length ? [...top, ...list.filter((h, i) => !seen.has(i))] : list;
  }

  const api = { mapboxChunks, mapboxIntersections, applyMapbox, aiAskPrompt, aiRankPrompt, aiJson, mergeQuery, aiReorder, decide, facts, detailQL, applyDetails, dirLanes, applyWays, laneAt, placeQuery, suggestCats, fromPhoton, fromYahoo, fromGoogle, sameSpot, remember, overpassQL, poiKind, decode, dist, bearing, judge, applyFix, refix, buildRoute, junction, turnLanes, LANE_BITS, limitAt, turnAngle, rank, count, locate, pointAt, label, speech, ARROW };
  if (typeof module !== 'undefined') module.exports = api; else root.Logic = api;
})(this);
