// 案内中に出す「運転席から見た交差点」の絵。SVGの文字列を作るだけ（画面の操作はしない）。test.mjs で確認できる。
// 地面の座標は [x, z]（x: 右が+、z: 前が+、単位m）。自分は左側の車線にいる。
(function (root) {
  'use strict';
  const W = 400, H = 260, HZ = 70, F = 260, EYE = 5.5, NEAR = 2, R = 5, LANE = 2.5, FAR = 400;
  // 矢印の色（奥が明るく手前が濃い）
  const PAINT = { two: ['#6aa6ff', '#1250c0'], check: ['#ffd660', '#e39500'], uturn: ['#ffd660', '#e39500'], turn: ['#ffb866', '#f06400'] };
  const rad = d => d * Math.PI / 180;
  const add = (p, v, s = 1) => [p[0] + v[0] * s, p[1] + v[1] * s];
  const unit = (a, b) => { const x = b[0] - a[0], z = b[1] - a[1], l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
  const left = d => [-d[1], d[0]];
  const proj = ([x, z, y = 0]) => [W / 2 + F * (x + LANE) / z, HZ + F * (EYE - y) / z];   // 高さ y があれば [x, z, y]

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
  const dashes = (from, d, t0, t1, attr) => {
    let s = '';
    for (let t = t0; t < t1; t += 6) s += shape(strip(add(from, d, t), add(from, d, t + 3), .15), attr);
    return s;
  };

  // 線にそった太い矢印（地面にかいた矢印）。遠くでも細くなりすぎないよう、奥ほど太くする
  const grow = p => Math.min(2.2, Math.max(1, p[1] / 12));
  function arrow(pts, kind, w = 1.5) {
    const end = pts[pts.length - 1], d = unit(pts[pts.length - 2], end), k = grow(end), base = add(end, d, -3.2 * k), body = [...pts.slice(0, -1), base];
    const n = body.map((p, i) => {
      const a = unit(body[Math.max(0, i - 1)], body[Math.min(body.length - 1, i + 1)]);
      return left(a);
    });
    const l = body.map((p, i) => add(p, n[i], w * grow(p) / 2)), r = body.map((p, i) => add(p, n[i], -w * grow(p) / 2)), ne = left(d);
    const path = pathD([...l, add(base, ne, 1.8 * k), end, add(base, ne, -1.8 * k), ...r.reverse()]);
    return path && `<path d="${path}" transform="translate(0 4)" fill="#0b1830" opacity=".28"/>`
      + `<path d="${path}" fill="url(#a-${kind})" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>`;
  }
  // 入ってくる線（x が一定）と、曲がった先の道の左車線が交わる点
  function corner(a, x, Z) {
    const r = rad(a), d = [Math.sin(r), Math.cos(r)], nl = [-Math.cos(r), Math.sin(r)], t = (x - nl[0] * LANE) / d[0];
    return { d, c: [x, Z + nl[1] * LANE + d[1] * t] };
  }
  const bez = (a, c, b, t) => [0, 1].map(k => (1 - t) * (1 - t) * a[k] + 2 * (1 - t) * t * c[k] + t * t * b[k]);
  function turnPath(a, x, Z) {
    const { d, c } = corner(a, x, Z), z0 = Math.min(7, c[1] - 3), rr = Math.min(6, c[1] - z0 - 1);
    const pin = [x, c[1] - rr], pout = add(c, d, rr), curve = [];
    for (let i = 0; i <= 8; i++) curve.push(bez(pin, c, pout, i / 8));
    let len = 9;   // 矢じりが画面からはみ出さない長さにする
    while (len > 3 && Math.abs(proj(add(c, d, rr + len))[0] - W / 2) > W / 2 - 24) len -= .5;
    return [[x, z0], ...curve, add(c, d, rr + len)];
  }

  // 決まった並びのでたらめ（毎回同じ街並みにする）
  const rnd = i => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const FACADE = ['#eef1f6', '#dde4ee', '#e8e1d6', '#d3dcea', '#f2ece4', '#c9d4e4'];

  // 道ぞいのビル。曲がる道と重なるところには建てない
  function buildings(Z, dirs) {
    const list = [];
    for (const side of [-1, 1]) {
      let z = 3;
      for (let i = 0; z < 150; i++) {
        const seed = side * 100 + i, w = 6 + rnd(seed) * 9, x0 = side * (R + 2.8 + rnd(seed + .5) * 1.5), h = 7 + rnd(seed + .7) * 16;
        const z0 = z, z1 = z + w; z = z1 + 1 + rnd(seed + .3) * 3;
        const blocked = dirs.some(b => {
          const sn = Math.sin(rad(b)), cs = Math.cos(rad(b));
          if (Math.sign(sn) !== side || Math.abs(sn) < .2) return false;
          const zr = Z + cs * (x0 + side * 5) / sn, half = R / Math.abs(sn) + 2.5 + 10 * Math.abs(cs);
          return z1 > zr - half && z0 < zr + half;
        });
        if (!blocked) list.push({ side, x0, x1: x0 + side * 9, z0, z1, h, c: FACADE[Math.floor(rnd(seed + .9) * FACADE.length)] });
      }
    }
    list.sort((a, b) => b.z0 - a.z0);
    let s = '';
    for (const b of list) {
      const fade = Math.max(.35, 1 - b.z0 / 200), sideFace = [[b.x0, b.z0, 0], [b.x0, b.z1, 0], [b.x0, b.z1, b.h], [b.x0, b.z0, b.h]];
      const front = [[b.x0, b.z0, 0], [b.x1, b.z0, 0], [b.x1, b.z0, b.h], [b.x0, b.z0, b.h]];
      let g = shape(sideFace, `fill="${b.c}"`) + shape(sideFace, 'fill="#1b2a44" opacity=".16"') + shape(front, `fill="${b.c}"`);
      for (let y = 2; y < b.h - 1.5; y += 3) {   // 窓の列
        g += shape([[b.x0, b.z0 + .7, y], [b.x0, b.z1 - .7, y], [b.x0, b.z1 - .7, y + 1.1], [b.x0, b.z0 + .7, y + 1.1]], 'fill="#8fb1d6" opacity=".75"')
          + shape([[b.x0 + b.side * .7, b.z0, y], [b.x1 - b.side * .7, b.z0, y], [b.x1 - b.side * .7, b.z0, y + 1.1], [b.x0 + b.side * .7, b.z0, y + 1.1]], 'fill="#8fb1d6" opacity=".6"');
      }
      g += shape([[b.x0, b.z0, b.h], [b.x0, b.z1, b.h], [b.x0, b.z1, b.h + .4], [b.x0, b.z0, b.h + .4]], 'fill="#fff" opacity=".7"');   // 屋上のふち
      s += g + shape(sideFace, `fill="#e3eef9" opacity="${(1 - fade).toFixed(2)}"`) + shape(front, `fill="#e3eef9" opacity="${(1 - fade).toFixed(2)}"`);   // 遠いほど空の色に
    }
    return s;
  }
  // 信号機（交差点の手前左の角から道の上に腕を出す）
  function signal(Z) {
    const x = -R - 1.2, z = Z - R - 1, y = 6.2, P = p => proj(p).map(v => v.toFixed(1)), [bx, by] = P([x, z, 0]), [, ty] = P([x, z, y]), [ax] = P([-.6, z, y]);
    const u = F / z, lamp = ['#3c4656', '#3c4656', '#19d27a'];
    let s = `<path d="M${bx} ${by}V${ty}H${ax}" stroke="#55606f" stroke-width="${(u * .22).toFixed(1)}" fill="none" stroke-linecap="round"/>`;
    const [lx, ly] = P([-.6 - 1.35, z, y + .45]);
    s += `<rect x="${lx}" y="${ly}" width="${(u * 2.7).toFixed(1)}" height="${(u * .9).toFixed(1)}" rx="${(u * .3).toFixed(1)}" fill="#222b38"/>`;
    lamp.forEach((c, i) => {
      const [cx, cy] = P([-.6 - .9 + i * .9, z, y]);
      s += `<circle cx="${cx}" cy="${cy}" r="${(u * .3).toFixed(1)}" fill="${c}"${i === 2 ? ' style="filter:drop-shadow(0 0 3px #19d27a)"' : ''}/>`;
    });
    return s;
  }

  // o: { angle: 曲がる角度（右が+）, kind: two/check/small/uturn/null, dist: 交差点までのm }。null なら道だけ。
  function draw(o) {
    const Z = 13 + Math.min(Math.max((o && o.dist) || 0, 0), 300) / 300 * 12;
    const a = o ? Math.max(-115, Math.min(115, o.angle || 0)) : 0, kind = o && o.kind;
    const cross = !!o && kind !== 'uturn' && Math.abs(a) >= 25, C = [0, Z];
    const road = 'fill="url(#asph)"', white = 'fill="#fff" opacity=".92"', yellow = 'fill="#ffcc1a"', walk = 'fill="#cfc8bc"';
    const grad = (id, a, b, y1 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="${y1}" x2="0" y2="${y2}"${y2 > 1 ? ' gradientUnits="userSpaceOnUse"' : ''}><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><defs>`
      + grad('sky', '#3f86d8', '#cfe6fa') + grad('gnd', '#b9d6a0', '#6d9a52') + grad('asph', '#7d838c', '#3a3f47', HZ, H)
      + grad('fog', '#e9f3fc', '#e9f3fc00') + grad('shade', '#0b183000', '#0b183066')
      + Object.entries(PAINT).map(([k, [a, b]]) => grad('a-' + k, a, b, HZ, H)).join('') + '</defs>'
      + `<rect width="${W}" height="${HZ}" fill="url(#sky)"/>`;
    for (const [cx, cy, r] of [[60, 22, 1], [250, 14, .8], [345, 36, 1.2], [160, 44, .6]])   // 雲
      s += `<g fill="#fff" opacity=".85"><ellipse cx="${cx}" cy="${cy}" rx="${26 * r}" ry="${8 * r}"/><circle cx="${cx - 8 * r}" cy="${cy - 5 * r}" r="${9 * r}"/><circle cx="${cx + 7 * r}" cy="${cy - 7 * r}" r="${11 * r}"/></g>`;
    let town = '';   // 遠くの街並み
    for (let x = 0, i = 0; x < W; i++) { const w = 8 + rnd(i + 50) * 18, h = 4 + rnd(i + 70) * 16; town += `<rect x="${x.toFixed(1)}" y="${(HZ - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}"/>`; x += w + rnd(i + 90) * 4; }
    s += `<g fill="#a9bfd8" opacity=".8">${town}</g><rect y="${HZ}" width="${W}" height="${H - HZ}" fill="url(#gnd)"/>`;

    const dirs = cross ? [a] : [], dv = b => [Math.sin(rad(b)), Math.cos(rad(b))];
    if (cross && Math.abs(a) > 60 && Math.abs(a) < 120) dirs.push(-a);   // ほぼ直角なら十字路
    // 歩道 → 車道 → 白線 の順に重ねる
    s += shape(strip([0, 0], [0, FAR], 2 * R + 5), walk);
    for (const b of dirs) s += shape(strip(C, add(C, dv(b), FAR), 2 * R + 5), walk);
    s += shape(strip([0, 0], [0, FAR], 2 * R), road);
    for (const x of [-R + .3, R - .3]) s += shape(strip([x, 0], [x, FAR], .15), white);
    if (cross) s += dashes([0, 0], [0, 1], 1, Z - R - 6, yellow) + dashes([0, 0], [0, 1], Z + R + 2, 160, yellow);
    else s += dashes([0, 0], [0, 1], 1, 160, yellow);
    for (const b of dirs) s += shape(strip(C, add(C, dv(b), FAR), 2 * R), road) + dashes(C, dv(b), R + 2, 120, yellow);
    if (cross) {
      s += shape(strip([-R, Z - R - 4.6], [0, Z - R - 4.6], .35), white);   // 停止線
      for (let x = -R + .6; x < R; x += 1.1) s += shape(strip([x, Z - R - 3.8], [x, Z - R - .8], .55), white);   // 横断歩道
    }
    s += `<rect y="${HZ - 6}" width="${W}" height="26" fill="url(#fog)"/>` + buildings(Z, dirs);
    if (cross && kind === 'two') s += signal(Z);

    if (o) {
      const paint = PAINT[kind] ? kind : 'turn', color = PAINT[paint][1];
      if (kind === 'uturn') {
        const x1 = -1.2, x2 = LANE, cx = (x1 + x2) / 2, r = (x2 - x1) / 2, p = [[x1, 7], [x1, Z]];
        for (let i = 1; i <= 10; i++) { const t = Math.PI * (1 - i / 10); p.push([cx + r * Math.cos(t), Z + r * Math.sin(t)]); }
        p.push([x2, 10]); s += arrow(p, paint, 1.3);
      } else if (kind === 'two' && a > 0 && cross) {
        // 二段階右折: 左端を直進 → 渡った先で向きを変えて待つ → 進む
        const x = -R + .8, { d, c } = corner(a, x, Z), box = strip(add(c, d, -1.2), add(c, d, 1.2), 2.4);
        s += arrow([[x, 7], [x, c[1] - 1.4]], paint) + shape(box, 'fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="5 3"')
          + arrow([add(c, d, 1.6), add(c, d, 11)], paint);
        for (const [t, p] of [['1', [x - 1.8, (7 + c[1]) / 2]], ['2', add(add(c, d, 6), left(d), 3.5)]]) {
          const [px, py] = proj(p).map(v => v.toFixed(1));
          s += `<circle cx="${px}" cy="${py}" r="11" fill="#fff" stroke="${color}" stroke-width="2.5"/><text x="${px}" y="${py}" dy="5" text-anchor="middle" font-size="15" font-weight="700" fill="${color}">${t}</text>`;
        }
      } else if (cross) s += arrow(turnPath(a, -LANE, Z), paint);
      else s += arrow([[-LANE, 7], [-LANE, Z], add([-LANE, Z], dv(a), 14)], paint);
    }
    return s + `<rect y="${H - 40}" width="${W}" height="40" fill="url(#shade)"/></svg>`;
  }
  const api = { draw };
  if (typeof module !== 'undefined') module.exports = api; else root.Scene = api;
})(this);
