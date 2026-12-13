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
  function judge(type, edges, idx, prevIdx, tl = 0) {
    if (UTURN.includes(type)) return { kind: 'uturn', why: 'Uターンできる場所か標識を確認。できなければ先で左折して戻る' };
    if (!RIGHT.includes(type)) return null;
    if (!edges || !edges.length) return { kind: 'check', why: '車線と信号の情報が取れませんでした' };
    let back = 0, lanes = 0, signal = false;
    for (let i = edges.length - 1; i >= 0; i--) {
      const e = edges[i];
      if (e.end_shape_index > idx) continue;
      if (e.end_shape_index <= prevIdx || back > 60) break;
      if (back <= 40 && (e.traffic_signal || (e.end_node && e.end_node.traffic_signal))) signal = true;
      if (!e.internal_intersection) lanes = Math.max(lanes, e.lane_count || 0);
      back += (e.length || 0) * 1000;
    }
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
    const legs = [{ angle: 180, in: lanes(ein), out: both(ein) ? lanes(ein) : 0, known: lanes(ein), me: true }];
    if (eout && eout.begin_heading != null)
      legs.push({ angle: diff(eout.begin_heading, ein.end_heading), out: lanes(eout), in: both(eout) ? lanes(eout) : 0, known: lanes(eout), exit: true });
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
      const k = m.begin_shape_index, tl = turnLanes(m.lanes), j = judge(m.type, edges, k, i ? ms[i - 1].begin_shape_index : -1, tl.length);
      let a = k; while (a > 0 && cum[k] - cum[a] < 25) a--;
      let b = k; while (b < shape.length - 1 && cum[b] - cum[k] < 25) b++;
      const names = m.street_names || [], heading = a < k ? bearing(shape[a], shape[k]) : (m.bearing_after || 0);
      return {
        type: m.type, pos: cum[k], at: shape[k], heading, out: b > k ? bearing(shape[k], shape[b]) : (m.bearing_after ?? heading),
        name: names.find(n => /[^\x00-\x7F]/.test(n)) || (names[0] && /^\d+$/.test(names[0]) ? names[0] + '号' : ''),
        kind: j && j.kind, why: j ? j.why : '', autoKind: j && j.kind, autoWhy: j ? j.why : '', junction: i ? junction(edges, k, tl) : null
      };
    });
    // 道ごとの制限速度（地図に登録があるところだけ）
    const limits = (edges || []).filter(e => typeof e.speed_limit === 'number' && e.speed_limit > 0)
      .map(e => ({ a: cum[e.begin_shape_index] || 0, b: cum[e.end_shape_index] || 0, v: e.speed_limit }));
    return { shape, cum, turns, limits, km: trip.summary.length, sec: trip.summary.time, ferry: !!trip.summary.has_ferry, toll: !!trip.summary.has_toll };
  }
  const refix = (r, fixes) => { r.turns = r.turns.map(t => t.autoKind ? applyFix({ ...t, kind: t.autoKind, why: t.autoWhy }, fixes) : t); return r; };
  // 曲がる角度（右が+、左が-、度）。交差点の絵の矢印に使う
  const turnAngle = t => ((t.out - t.heading) % 360 + 540) % 360 - 180;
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
    return scan(-1, Infinity);
  }
  function pointAt(r, pos) {
    const i = r.cum.findIndex(c => c >= pos);
    if (i < 0) return r.shape[r.shape.length - 1];
    if (i === 0) return r.shape[0];
    const t = (pos - r.cum[i - 1]) / ((r.cum[i] - r.cum[i - 1]) || 1), a = r.shape[i - 1], b = r.shape[i];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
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
  function speech(t, m) {
    const d = m > 60 ? `およそ${m >= 1000 ? (m / 1000).toFixed(1) + 'キロ' : Math.round(m / 50) * 50 + 'メートル'}先、` : 'まもなく、';
    if (t.kind === 'two') return d + '二段階右折です。左端を走って、交差点をまっすぐ渡ってから向きを変えてください。';
    if (t.kind === 'check') return d + '右折です。二段階右折かどうか、標識と車線を確認してください。';
    if (t.kind === 'uturn') return d + 'ユーターンの案内です。できる場所か標識を確認してください。';
    return d + label(t).replace('ふつうの', '') + 'です。';
  }
  const api = { decode, dist, bearing, judge, applyFix, refix, buildRoute, junction, turnLanes, LANE_BITS, limitAt, turnAngle, rank, count, locate, pointAt, label, speech, ARROW };
  if (typeof module !== 'undefined') module.exports = api; else root.Logic = api;
})(this);
