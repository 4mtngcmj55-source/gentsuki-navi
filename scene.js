// 案内中に出す「運転席から見た交差点」の絵。SVGの文字列を作るだけ（画面の操作はしない）。test.mjs で確認できる。
// 地面の座標は [x, z]（x: 右が+、z: 前が+、単位m）、高さがあるときは [x, z, y]。交差点の中心は [0, Zc]。
// 交差点のかたち（つながる道の向きと車線数）は Logic.junction が地図データから作る。なければふつうの十字路やT字路で描く。
(function (root) {
  'use strict';
  const W = 400, H = 260, HZ = 70, F = 260, EYE = 5.5, NEAR = 2, LW = 3, WALK = 2.5, FAR = 400;
  // 矢印の色（奥が明るく手前が濃い）
  const PAINT = { two: ['#6aa6ff', '#1250c0'], check: ['#ffd660', '#e39500'], uturn: ['#ffd660', '#e39500'], turn: ['#ffb866', '#f06400'] };
  const rad = d => d * Math.PI / 180;
  const add = (p, v, s = 1) => [p[0] + v[0] * s, p[1] + v[1] * s];
  const unit = (a, b) => { const x = b[0] - a[0], z = b[1] - a[1], l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
  const left = d => [-d[1], d[0]];
  const dv = b => [Math.sin(rad(b)), Math.cos(rad(b))];
  let CX = 0;   // 自分（カメラ）の横の位置。描くたびに自分の車線に合わせる
  const proj = ([x, z, y = 0]) => [W / 2 + F * (x - CX) / z, HZ + F * (EYE - y) / z];

  // 自分より後ろ（画面の外）を切り落としてから画面に写す
  function clip(pts) {
    const out = [];
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length], ia = a[1] >= NEAR, ib = b[1] >= NEAR;
      if (ia) out.push(a);
      if (ia !== ib) { const t = (NEAR - a[1]) / (b[1] - a[1]); out.push(a.map((v, k) => v + ((b[k] || 0) - v) * t)); }
    });
    return out;
  }
  function pathD(pts) {
    const c = clip(pts);
    return c.length < 3 ? '' : `M${c.map(p => proj(p).map(v => v.toFixed(1)).join(' ')).join('L')}Z`;
  }
  const shape = (pts, attr) => { const d = pathD(pts); return d && `<path d="${d}" ${attr}/>`; };
  const strip = (a, b, w) => { const n = left(unit(a, b)); return [add(a, n, w / 2), add(b, n, w / 2), add(b, n, -w / 2), add(a, n, -w / 2)]; };
  const line = (a, b, w, attr, dash) => {
    if (!dash) return shape(strip(a, b, w), attr);
    const d = unit(a, b), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let s = '';
    for (let t = 0; t < len; t += 8) s += shape(strip(add(a, d, t), add(a, d, Math.min(len, t + 4)), w), attr);
    return s;
  };

  // ---- 道 ----
  // 道（leg）は交差点の中心から外へ向かう向き d を持つ。左側通行なので、d の左が「交差点から出ていく車線」、右が「入ってくる車線」。
  function makeLeg(g) {
    const d = dv(g.angle), out = g.out || 0, inn = g.in || 0, M = g.median && out && inn ? .9 : 0;   // M: 中央分離帯の幅の半分
    const L = out && inn ? out * LW + M : (out + inn) * LW / 2, R = out && inn ? inn * LW + M : L;   // 一方通行は真ん中にそろえる
    return { ...g, d, l: left(d), out, in: inn, L, R, M, w: Math.max(L, R) };
  }
  const at = (leg, Zc, t, off) => add(add([0, Zc], leg.d, t), leg.l, off);
  const outLane = (leg, j) => leg.L - LW / 2 - j * LW;      // 出ていく車線 j（0 が一番左）の横の位置
  const inLane = (leg, j) => -(leg.R - LW / 2 - j * LW);    // 入ってくる車線 j（0 が一番左）の横の位置
  // 交差点の端から道がはじまるまでの長さ（ほかの道の幅で決まる）
  function clearance(leg, legs) {
    let e = 2;
    for (const o of legs) {
      if (o === leg) continue;
      const s = Math.abs(Math.sin(rad(o.angle - leg.angle)));
      if (s > .3) e = Math.max(e, o.w / s + 1);
    }
    return Math.min(e, 30);
  }

  // ---- 矢印 ----
  const grow = p => Math.min(2.2, Math.max(1, p[1] / 12));   // 遠くでも細くなりすぎないよう、奥ほど太くする
  // mark: 道路にかいてある白い矢印（車線ごとの行き先）として細く描く
  function arrow(pts, kind, w = 1.5, mark = false) {
    const end = pts[pts.length - 1], d = unit(pts[pts.length - 2], end), k = mark ? 1 : grow(end), gw = p => mark ? w : w * grow(p);
    const base = add(end, d, mark ? -1.3 : -3.2 * k), body = [...pts.slice(0, -1), base], hw = mark ? .6 : 1.8 * k;
    const n = body.map((p, i) => left(unit(body[Math.max(0, i - 1)], body[Math.min(body.length - 1, i + 1)])));
    const l = body.map((p, i) => add(p, n[i], gw(p) / 2)), r = body.map((p, i) => add(p, n[i], -gw(p) / 2)), ne = left(d);
    const path = pathD([...l, add(base, ne, hw), end, add(base, ne, -hw), ...r.reverse()]);
    if (mark) return path && `<path d="${path}" fill="#fff" opacity=".85"/>`;
    return path && `<path d="${path}" transform="translate(0 4)" fill="#0b1830" opacity=".28"/>`
      + `<path d="${path}" fill="url(#a-${kind})" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>`;
  }
  const bez = (a, c, b, t) => [0, 1].map(k => (1 - t) * (1 - t) * a[k] + 2 * (1 - t) * t * c[k] + t * t * b[k]);
  // x が一定の線（自分の車線）と、出ていく道の車線（中心から off 左）が交わる点
  function corner(leg, Zc, x, off) {
    const t = (x - leg.l[0] * off) / leg.d[0];
    return [x, Zc + leg.l[1] * off + leg.d[1] * t];
  }
  // 車線変更（x0 → x1）しながら z0 から z1 まで進む点の列
  function laneChange(x0, x1, z0, z1) {
    const p = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8, s = t * t * (3 - 2 * t); p.push([x0 + (x1 - x0) * s, z0 + (z1 - z0) * t]); }
    return p;
  }
  function turnPath(leg, Zc, x, off, start) {
    const c = corner(leg, Zc, x, off), z0 = Math.min(start[1], c[1] - 3), rr = Math.max(1, Math.min(6, c[1] - z0 - 1));
    const pin = [x, c[1] - rr], pout = add(c, leg.d, rr), curve = [];
    for (let i = 0; i <= 8; i++) curve.push(bez(pin, c, pout, i / 8));
    let len = 9;   // 矢じりが画面からはみ出さない長さにする
    while (len > 3 && Math.abs(proj(add(c, leg.d, rr + len))[0] - W / 2) > W / 2 - 24) len -= .5;
    const lead = start[0] !== x ? laneChange(start[0], x, z0, Math.max(z0 + 2, c[1] - rr - 1)).slice(0, -1) : [[x, z0]];
    return [...lead, ...curve, add(c, leg.d, rr + len)];
  }

  // ---- 街並み ----
  const rnd = i => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };   // 毎回同じ街並みにする
  const FACADE = ['#eef1f6', '#dde4ee', '#e8e1d6', '#d3dcea', '#f2ece4', '#c9d4e4'];
  function buildings(Zc, legs, me, ahead) {
    const list = [], edge = { [-1]: -(me.R + WALK + 1), 1: me.L + WALK + 1 };
    if (ahead && ahead !== me) { edge[-1] = Math.min(edge[-1], -(ahead.L + WALK + 1)); edge[1] = Math.max(edge[1], ahead.R + WALK + 1); }
    const side = legs.filter(g => g !== me && g !== ahead);
    for (const sd of [-1, 1]) {
      let z = 3;
      for (let i = 0; z < 150; i++) {
        const seed = sd * 100 + i, w = 6 + rnd(seed) * 9, x0 = edge[sd] + sd * rnd(seed + .5) * 1.5, h = 7 + rnd(seed + .7) * 16;
        const z0 = z, z1 = z + w; z = z1 + 1 + rnd(seed + .3) * 3;
        if (!ahead && z0 > Zc) continue;   // T字路の先は正面のビルにまかせる
        const blocked = side.some(g => {   // 横の道の上には建てない
          const sn = g.d[0], cs = g.d[1];
          if (Math.sign(sn) !== sd || Math.abs(sn) < .2) return false;
          const zr = Zc + cs * (x0 + sd * 5) / sn, half = (g.w + WALK) / Math.abs(sn) + 2 + 10 * Math.abs(cs);
          return z1 > zr - half && z0 < zr + half;
        });
        if (!blocked) list.push({ sd, x0, x1: x0 + sd * 9, z0, z1, h, c: FACADE[Math.floor(rnd(seed + .9) * FACADE.length)] });
      }
    }
    if (!ahead) {   // T字路: 正面にビルが並ぶ
      const cw = Math.max(4, ...side.map(g => g.w * Math.abs(g.d[0])));
      for (let x = -42, i = 0; x < 42; i++) { const w = 7 + rnd(i + 300) * 8, h = 8 + rnd(i + 330) * 14; list.push({ sd: 0, x0: x, x1: x + w, z0: Zc + cw + WALK + 2, z1: 0, h, c: FACADE[i % FACADE.length] }); x += w + .6; }
    }
    list.sort((a, b) => b.z0 - a.z0);
    let s = '';
    for (const b of list) {
      const fade = (1 - Math.max(.35, 1 - b.z0 / 200)).toFixed(2), front = [[b.x0, b.z0, 0], [b.x1, b.z0, 0], [b.x1, b.z0, b.h], [b.x0, b.z0, b.h]];
      let g = '';
      if (b.sd) {
        const sf = [[b.x0, b.z0, 0], [b.x0, b.z1, 0], [b.x0, b.z1, b.h], [b.x0, b.z0, b.h]];
        g += shape(sf, `fill="${b.c}"`) + shape(sf, 'fill="#1b2a44" opacity=".16"');
        for (let y = 2; y < b.h - 1.5; y += 3) g += shape([[b.x0, b.z0 + .7, y], [b.x0, b.z1 - .7, y], [b.x0, b.z1 - .7, y + 1.1], [b.x0, b.z0 + .7, y + 1.1]], 'fill="#8fb1d6" opacity=".75"');
        g += shape([[b.x0, b.z0, b.h], [b.x0, b.z1, b.h], [b.x0, b.z1, b.h + .4], [b.x0, b.z0, b.h + .4]], 'fill="#fff" opacity=".7"') + shape(sf, `fill="#e3eef9" opacity="${fade}"`);
      }
      g += shape(front, `fill="${b.c}"`);
      const m = Math.abs(b.x1 - b.x0) * .08, sg = Math.sign(b.x1 - b.x0);
      for (let y = 2; y < b.h - 1.5; y += 3) g += shape([[b.x0 + sg * m, b.z0, y], [b.x1 - sg * m, b.z0, y], [b.x1 - sg * m, b.z0, y + 1.1], [b.x0 + sg * m, b.z0, y + 1.1]], 'fill="#8fb1d6" opacity=".6"');
      s += g + shape(front, `fill="#e3eef9" opacity="${fade}"`);   // 遠いほど空の色に
    }
    return s;
  }
  // 信号機（交差点の手前左の角から、自分の車線の上に腕を出す）
  function signal(me, Zc, e) {   // e: 交差点の中心から向こう側の端まで
    const z = Zc + e + 1, x = -(me.R + 1.2), y = 6.2, ax = inLane(me, 0) + LW * Math.min(1.5, me.in - .5), P = p => proj(p).map(v => v.toFixed(1));
    const [bx, by] = P([x, z, 0]), [, ty] = P([x, z, y]), [hx] = P([ax, z, y]), u = F / z;
    let s = `<path d="M${bx} ${by}V${ty}H${hx}" stroke="#55606f" stroke-width="${(u * .22).toFixed(1)}" fill="none" stroke-linecap="round"/>`;
    const [lx, ly] = P([ax - 1.35, z, y + .45]);
    s += `<rect x="${lx}" y="${ly}" width="${(u * 2.7).toFixed(1)}" height="${(u * .9).toFixed(1)}" rx="${(u * .3).toFixed(1)}" fill="#222b38"/>`;
    ['#3c4656', '#3c4656', '#19d27a'].forEach((c, i) => {
      const [cx, cy] = P([ax - .9 + i * .9, z, y]);
      s += `<circle cx="${cx}" cy="${cy}" r="${(u * .3).toFixed(1)}" fill="${c}"${i === 2 ? ' style="filter:drop-shadow(0 0 3px #19d27a)"' : ''}/>`;
    });
    return s;
  }

  // 青い案内標識（曲がる先の道の名前）。自分の車線の上、交差点の手前にかかる
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  function sign(me, z, name, a) {
    const x0 = -me.R + .2, x1 = x0 + Math.max(6.5, Math.min(9, me.R)), y0 = 5.4, y1 = 7.6, P = p => proj(p).map(v => v.toFixed(1)), u = F / z;
    const [px, py] = P([x0 - .4, z, 0]), [, pt] = P([x0 - .4, z, y1]), [hx] = P([x0, z, y1 - .3]);
    const text = (a > 25 ? '→ ' : a < -25 ? '← ' : '↑ ') + esc([...name].slice(0, 9).join(''));
    const [tx, ty] = P([x0 + .5, z, (y0 + y1) / 2]), fs = Math.min(u * .95, u * (x1 - x0 - 1) / Math.max(4, [...text].length * .9));   // 板に収まる文字の大きさ
    return `<path d="M${px} ${py}V${pt}H${hx}" stroke="#7a838f" stroke-width="${(u * .25).toFixed(1)}" fill="none"/>`
      + shape([[x0, z, y0], [x1, z, y0], [x1, z, y1], [x0, z, y1]], `fill="#1d4fae" stroke="#fff" stroke-width="${Math.max(1, u * .08).toFixed(1)}"`)
      + `<text x="${tx}" y="${ty}" dy="${(fs * .36).toFixed(1)}" font-size="${fs.toFixed(1)}" font-weight="700" fill="#fff">${text}</text>`;
  }

  // 地図データがないときの交差点（来た道・まっすぐ・曲がる先。直角に近ければ十字路）
  function guessJunction(a, turning) {
    const legs = [{ angle: 180, in: 1, out: 1, me: true }, { angle: 0, in: 1, out: 1, exit: !turning }];
    if (turning) {
      legs.push({ angle: a, in: 1, out: 1, exit: true });
      if (Math.abs(a) > 60 && Math.abs(a) < 120) legs.push({ angle: -a, in: 1, out: 1 });
    }
    return { legs, signal: false };
  }

  // o: { angle: 曲がる角度（右が+）, kind: two/check/small/uturn/null, dist: 交差点までのm, junction: 交差点のかたち }。null なら道だけ。
  function draw(o) {
    const kind = o && o.kind, uturn = kind === 'uturn';
    let a = o ? Math.max(-115, Math.min(115, o.angle || 0)) : 0;
    const jn = o && o.junction && o.junction.legs && o.junction.legs.length > 1 ? o.junction : o ? guessJunction(a, !uturn && Math.abs(a) >= 25) : { legs: [{ angle: 180, in: 1, out: 1, me: true }], signal: false };
    const legs = jn.legs.map(makeLeg), me = legs.find(g => g.me) || legs[0];
    let exit = o && !uturn ? legs.find(g => g.exit) : null;
    if (o && !uturn && !exit) exit = legs.filter(g => g !== me).sort((p, q) => Math.abs(p.angle - a) - Math.abs(q.angle - a))[0];
    if (exit) a = Math.max(-115, Math.min(115, exit.angle));
    const ahead = o ? legs.find(g => g !== me && Math.abs(g.angle) < 25) : me;
    const e = legs.map(g => clearance(g, legs)), eMe = e[legs.indexOf(me)], walks = !!o && (jn.signal || legs.length > 2);
    const zs = 12 + Math.min(Math.max((o && o.dist) || 0, 0), 300) / 300 * 8;   // 停止線までの見かけの距離
    const Zc = o ? zs + eMe + (walks ? 4.6 : 1) : -FAR;   // 道だけのときは、来た道を前後に長くのばして描く
    const xL = inLane(me, 0), xR = inLane(me, me.in - 1);   // 自分の道の一番左と一番右の車線
    const xo = me.out ? outLane(me, 0) : xR + LW;   // 反対車線の一番左（自分から見て右端）
    CX = uturn ? (xL + xo) / 2 : xL;   // Uターンは全体が見えるよう真ん中から見る

    const white = 'fill="#fff" opacity=".92"', yellow = 'fill="#ffcc1a"', walk = 'fill="#cfc8bc"';
    const grad = (id, c1, c2, y1 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="${y1}" x2="0" y2="${y2}"${y2 > 1 ? ' gradientUnits="userSpaceOnUse"' : ''}><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>`;
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><defs>`
      + grad('sky', '#3f86d8', '#cfe6fa') + grad('gnd', '#b9d6a0', '#6d9a52') + grad('asph', '#7d838c', '#3a3f47', HZ, H)
      + grad('fog', '#e9f3fc', '#e9f3fc00') + grad('shade', '#0b183000', '#0b183066')
      + Object.entries(PAINT).map(([k, [c1, c2]]) => grad('a-' + k, c1, c2, HZ, H)).join('') + '</defs>'
      + `<rect width="${W}" height="${HZ}" fill="url(#sky)"/>`;
    for (const [cx, cy, r] of [[60, 22, 1], [250, 14, .8], [345, 36, 1.2], [160, 44, .6]])   // 雲
      s += `<g fill="#fff" opacity=".85"><ellipse cx="${cx}" cy="${cy}" rx="${26 * r}" ry="${8 * r}"/><circle cx="${cx - 8 * r}" cy="${cy - 5 * r}" r="${9 * r}"/><circle cx="${cx + 7 * r}" cy="${cy - 7 * r}" r="${11 * r}"/></g>`;
    let town = '';   // 遠くの街並み
    for (let x = 0, i = 0; x < W; i++) { const w = 8 + rnd(i + 50) * 18, h = 4 + rnd(i + 70) * 16; town += `<rect x="${x.toFixed(1)}" y="${(HZ - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}"/>`; x += w + rnd(i + 90) * 4; }
    s += `<g fill="#a9bfd8" opacity=".8">${town}</g><rect y="${HZ}" width="${W}" height="${H - HZ}" fill="url(#gnd)"/>`;

    // 歩道 → 車道 → 白線 の順に重ねる
    const C = [0, Zc], hub = Math.max(...legs.map(g => g.w)), FAR2 = o ? FAR : 2 * FAR;
    const disc = r => { const p = []; for (let i = 0; i < 24; i++) p.push(add(C, dv(i * 15), r)); return p; };
    const body = (g, extra) => [at(g, Zc, 0, g.L + extra), at(g, Zc, FAR2, g.L + extra), at(g, Zc, FAR2, -g.R - extra), at(g, Zc, 0, -g.R - extra)];
    // 道だけのときは「来た道」を前（+z）へのばす
    const legsToDraw = o ? legs : [{ ...me, d: [0, 1], l: [-1, 0], L: me.R, R: me.L, out: me.in, in: me.out }];
    for (const g of legsToDraw) s += shape(body(g, WALK), walk);
    if (o) s += shape(disc(hub + WALK * .6), walk);
    for (const g of legsToDraw) s += shape(body(g, 0), 'fill="url(#asph)"');
    if (o) s += shape(disc(hub * 1.02), 'fill="url(#asph)"');
    s += `<rect y="${HZ - 6}" width="${W}" height="26" fill="url(#fog)"/>`;

    legsToDraw.forEach((g, i) => {
      const isMe = o && g === me, t0 = o ? e[i] + (walks ? 4.6 : .5) : FAR, t1 = isMe ? Math.max(t0 + 1, Zc - 1) : o ? 150 : FAR + 150, P = (t, off) => at(g, Zc, t, off);
      if (walks) for (let off = -g.R + .5; off < g.L - .3; off += 1.1) s += line(P(e[i] + .8, off), P(e[i] + 3.8, off), .55, white);   // 横断歩道
      for (const off of [g.L - .25, -g.R + .25]) s += line(P(t0, off), P(t1, off), .15, white);   // 外側の線
      if (g.M) s += shape([P(t0, g.M), P(t1, g.M), P(t1, -g.M), P(t0, -g.M)], 'fill="#b9bec6"') + shape([P(t0 + .4, g.M - .25), P(t1, g.M - .25), P(t1, .25 - g.M), P(t0 + .4, .25 - g.M)], 'fill="#79a65a"');   // 中央分離帯
      else if (g.out && g.in) s += line(P(t0, 0), P(t1, 0), .18, g.out + g.in >= 4 ? yellow : white, g.out + g.in < 4 && !isMe);   // 中央線
      for (let j = 1; j < g.out; j++) s += line(P(t0, g.L - j * LW), P(t1, g.L - j * LW), .14, white, true);   // 車線の境
      for (let j = 1; j < g.in; j++) {
        const off = -(g.R - j * LW);   // 自分の道は交差点の手前30mだけ実線（車線変更禁止）
        s += isMe ? line(P(t0, off), P(t0 + 30, off), .14, white) + line(P(t0 + 30, off), P(t1, off), .14, white, true) : line(P(t0, off), P(t1, off), .14, white, true);
      }
      if (isMe && walks) s += line(P(e[i] + 4.6, -g.R), P(e[i] + 4.6, g.out ? 0 : g.L), .4, white);   // 停止線
    });
    // 使う車線: 二段階右折とまっすぐは一番左。右折は右へ行ける一番右、左折は左へ行ける一番左（地図に車線ごとの矢印があればそれに従う）
    const lanes = jn.lanes && jn.lanes.length === me.in ? jn.lanes : [], BIT = { left: 28, right: 224, through: 2 };
    const turnSide = exit && Math.abs(a) >= 25 ? (a > 0 ? 'right' : 'left') : 'through';
    let use = 0;
    if (o && uturn) use = me.in - 1;
    else if (o && kind !== 'two') {
      const ok = lanes.map((l, j) => l.dirs & BIT[turnSide] ? j : -1).filter(j => j >= 0);
      use = ok.length ? (turnSide === 'right' ? ok[ok.length - 1] : ok[0]) : turnSide === 'right' ? me.in - 1 : 0;
    }
    const xUse = inLane(me, use), tStop = eMe + (walks ? 4.6 : 1);
    if (o && !uturn && me.in > 1) s += shape([at(me, Zc, tStop, -(me.R - use * LW)), at(me, Zc, tStop + 40, -(me.R - use * LW)), at(me, Zc, tStop + 40, -(me.R - (use + 1) * LW)), at(me, Zc, tStop, -(me.R - (use + 1) * LW))], 'fill="#ffe08a" opacity=".3"');
    lanes.forEach((l, j) => {   // 道路の白い矢印
      const x = inLane(me, j), zb = Zc - tStop - 7, zt = zb + 4.5;
      if (l.dirs & BIT.through) s += arrow([[x, zb], [x, zt]], '', .35, true);
      if (l.dirs & BIT.right) s += arrow([[x, zb], [x, zb + 2], [x + 1.3, zb + 3.4]], '', .35, true);
      if (l.dirs & BIT.left) s += arrow([[x, zb], [x, zb + 2], [x - 1.3, zb + 3.4]], '', .35, true);
    });
    s += buildings(Zc, legs, me, ahead);
    if (o && jn.signal) s += signal(me, Zc, ahead ? e[legs.indexOf(ahead)] : Math.max(4, ...legs.filter(g => g !== me).map(g => g.w * Math.abs(g.d[0]))));
    if (o && o.name) s += sign(me, Zc - tStop + .5, o.name, exit ? a : 0);

    if (o) {
      const paint = PAINT[kind] ? kind : 'turn', color = PAINT[paint][1], z0 = 4;   // 矢印は画面の下からはじめる
      if (uturn) {
        const cx = (xR + xo) / 2, r = Math.max(1.2, (xo - xR) / 2), zt = Zc - eMe * .4;
        const p = xR !== xL ? laneChange(xL, xR, z0, zt - 1) : [[xL, z0]];
        p.push([xR, zt]);
        for (let i = 1; i <= 12; i++) { const t = Math.PI * (1 - i / 12); p.push([cx + r * Math.cos(t), zt + r * Math.sin(t)]); }
        p.push([xo, Math.max(z0 + 2, zt - 8)]); s += arrow(p, paint, 1.3);
      } else if (exit && kind === 'two' && a > 0 && Math.abs(a) >= 25) {
        // 二段階右折: 左端を直進 → 渡った先で右を向いて待つ → 進む
        const x = xL - .8, c = corner(exit, Zc, x, outLane(exit, 0)), d = exit.d, box = strip(add(c, d, -1.2), add(c, d, 1.2), 2.4);
        s += arrow([[x, z0], [x, c[1] - 1.4]], paint) + shape(box, 'fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="5 3"') + arrow([add(c, d, 1.6), add(c, d, 11)], paint);
        for (const [t, p] of [['1', [x - 1.8, (z0 + c[1]) / 2]], ['2', add(add(c, d, 6), left(d), 3.5)]]) {
          const [px, py] = proj(p).map(v => v.toFixed(1));
          s += `<circle cx="${px}" cy="${py}" r="11" fill="#fff" stroke="${color}" stroke-width="2.5"/><text x="${px}" y="${py}" dy="5" text-anchor="middle" font-size="15" font-weight="700" fill="${color}">${t}</text>`;
        }
      } else if (exit && Math.abs(a) >= 25) {
        // 右折は右の車線に移ってから、左折は左の車線のまま。曲がった先は一番左の車線へ
        s += arrow(turnPath(exit, Zc, xUse, outLane(exit, 0), [xL, z0]), paint);
      } else {
        const g = exit || ahead, eg = g ? e[legs.indexOf(g)] : 0, off = g ? outLane(g, 0) : 0;
        const mid = g ? at(g, Zc, eg + 3, off) : [xL, Zc + 3], end = g ? at(g, Zc, eg + 14, off) : [xL, Zc + 14];
        const lead = xUse !== xL ? laneChange(xL, xUse, z0, Zc - tStop - 4) : [[xL, z0]];
        s += arrow([...lead, [xUse, Zc - eMe - 1], mid, end], paint);
      }
    }
    return s + `<rect y="${H - 40}" width="${W}" height="40" fill="url(#shade)"/></svg>`;
  }
  const api = { draw };
  if (typeof module !== 'undefined') module.exports = api; else root.Scene = api;
})(this);
