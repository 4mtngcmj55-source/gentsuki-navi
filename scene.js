// 案内中に出す「運転席から見た交差点」の絵。SVGの文字列を作るだけ（画面の操作はしない）。test.mjs で確認できる。
// 地面の座標は [x, z]（x: 右が+、z: 前が+、単位m）。自分は左側の車線にいる。
(function (root) {
  'use strict';
  const W = 400, H = 260, HZ = 70, F = 260, EYE = 5.5, NEAR = 2, R = 5, LANE = 2.5, FAR = 400;
  const COLOR = { two: '#1565d8', check: '#f2a600', uturn: '#f2a600' }, TURN = '#ff7a00';
  const rad = d => d * Math.PI / 180;
  const add = (p, v, s = 1) => [p[0] + v[0] * s, p[1] + v[1] * s];
  const unit = (a, b) => { const x = b[0] - a[0], z = b[1] - a[1], l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
  const left = d => [-d[1], d[0]];
  const proj = ([x, z]) => [W / 2 + F * (x + LANE) / z, HZ + F * EYE / z];

  // 自分より後ろ（画面の外）を切り落としてから画面に写す
  function clip(pts) {
    const out = [];
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length], ia = a[1] >= NEAR, ib = b[1] >= NEAR;
      if (ia) out.push(a);
      if (ia !== ib) { const t = (NEAR - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * t, NEAR]); }
    });
    return out;
  }
  function shape(pts, attr) {
    const c = clip(pts);
    return c.length < 3 ? '' : `<path d="M${c.map(p => proj(p).map(v => v.toFixed(1)).join(' ')).join('L')}Z" ${attr}/>`;
  }
  const strip = (a, b, w) => { const n = left(unit(a, b)); return [add(a, n, w / 2), add(b, n, w / 2), add(b, n, -w / 2), add(a, n, -w / 2)]; };
  const dashes = (from, d, t0, t1, attr) => {
    let s = '';
    for (let t = t0; t < t1; t += 6) s += shape(strip(add(from, d, t), add(from, d, t + 3), .15), attr);
    return s;
  };

  // 線にそった太い矢印（地面にかいた矢印）。遠くでも細くなりすぎないよう、奥ほど太くする
  const grow = p => Math.min(2.2, Math.max(1, p[1] / 12));
  function arrow(pts, color, w = 1.5) {
    const end = pts[pts.length - 1], d = unit(pts[pts.length - 2], end), k = grow(end), base = add(end, d, -3.2 * k), body = [...pts.slice(0, -1), base];
    const n = body.map((p, i) => {
      const a = unit(body[Math.max(0, i - 1)], body[Math.min(body.length - 1, i + 1)]);
      return left(a);
    });
    const l = body.map((p, i) => add(p, n[i], w * grow(p) / 2)), r = body.map((p, i) => add(p, n[i], -w * grow(p) / 2)), ne = left(d);
    return shape([...l, add(base, ne, 1.8 * k), end, add(base, ne, -1.8 * k), ...r.reverse()],
      `fill="${color}" stroke="#fff" stroke-width="2" stroke-linejoin="round"`);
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

  // o: { angle: 曲がる角度（右が+）, kind: two/check/small/uturn/null, dist: 交差点までのm }。null なら道だけ。
  function draw(o) {
    const Z = 13 + Math.min(Math.max((o && o.dist) || 0, 0), 300) / 300 * 12;
    const a = o ? Math.max(-115, Math.min(115, o.angle || 0)) : 0, kind = o && o.kind;
    const cross = !!o && kind !== 'uturn' && Math.abs(a) >= 25, C = [0, Z];
    const road = 'fill="#545a63"', white = 'fill="#fff"', yellow = 'fill="#f5c400"';
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">`
      + '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6aa9e6"/><stop offset="1" stop-color="#d6ebfb"/></linearGradient>'
      + '<linearGradient id="gnd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a9cf86"/><stop offset="1" stop-color="#6f9f4f"/></linearGradient>'
      + '<linearGradient id="fog" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>'
      + `<rect width="${W}" height="${HZ}" fill="url(#sky)"/><rect y="${HZ}" width="${W}" height="${H - HZ}" fill="url(#gnd)"/>`
      + `<path d="M0 ${HZ}Q60 ${HZ - 14} 120 ${HZ - 4}T260 ${HZ - 6}T400 ${HZ - 3}V${HZ}Z" fill="#5f8d58" opacity=".6"/>`;

    // まっすぐの道と白線
    s += shape(strip([0, 0], [0, FAR], 2 * R), road);
    for (const x of [-R + .3, R - .3]) s += shape(strip([x, 0], [x, FAR], .15), white);
    if (cross) s += dashes([0, 0], [0, 1], 1, Z - R - 6, yellow) + dashes([0, 0], [0, 1], Z + R + 2, 160, yellow);
    else s += dashes([0, 0], [0, 1], 1, 160, yellow);

    if (cross) {
      // 曲がる先の道（ほぼ直角なら十字路にする）
      const dirs = [a]; if (Math.abs(a) > 60 && Math.abs(a) < 120) dirs.push(-a);
      for (const b of dirs) {
        const d = [Math.sin(rad(b)), Math.cos(rad(b))];
        s += shape(strip(C, add(C, d, FAR), 2 * R), road) + dashes(C, d, R + 2, 120, yellow);
      }
      s += shape(strip([-R, Z - R - 4.6], [0, Z - R - 4.6], .35), white);   // 停止線
      for (let x = -R + .6; x < R; x += 1.1) s += shape(strip([x, Z - R - 3.8], [x, Z - R - .8], .55), white);   // 横断歩道
    }
    s += `<rect y="${HZ - 2}" width="${W}" height="30" fill="url(#fog)"/>`;

    if (o) {
      const color = COLOR[kind] || TURN;
      if (kind === 'uturn') {
        const x1 = -1.2, x2 = LANE, cx = (x1 + x2) / 2, r = (x2 - x1) / 2, p = [[x1, 7], [x1, Z]];
        for (let i = 1; i <= 10; i++) { const t = Math.PI * (1 - i / 10); p.push([cx + r * Math.cos(t), Z + r * Math.sin(t)]); }
        p.push([x2, 10]); s += arrow(p, color, 1.3);
      } else if (kind === 'two' && a > 0 && cross) {
        // 二段階右折: 左端を直進 → 渡った先で向きを変えて待つ → 進む
        const x = -R + .8, { d, c } = corner(a, x, Z), box = strip(add(c, d, -1.2), add(c, d, 1.2), 2.4);
        s += arrow([[x, 7], [x, c[1] - 1.4]], color) + shape(box, 'fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="5 3"')
          + arrow([add(c, d, 1.6), add(c, d, 11)], color);
        for (const [t, p] of [['1', [x - 1.8, (7 + c[1]) / 2]], ['2', add(add(c, d, 6), left(d), 3.5)]]) {
          const [px, py] = proj(p).map(v => v.toFixed(1));
          s += `<circle cx="${px}" cy="${py}" r="11" fill="#fff" stroke="${color}" stroke-width="2.5"/><text x="${px}" y="${py}" dy="5" text-anchor="middle" font-size="15" font-weight="700" fill="${color}">${t}</text>`;
        }
      } else if (cross) s += arrow(turnPath(a, -LANE, Z), color);
      else s += arrow([[-LANE, 7], [-LANE, Z], add([-LANE, Z], [Math.sin(rad(a)), Math.cos(rad(a))], 14)], color);
    }
    return s + '</svg>';
  }
  const api = { draw };
  if (typeof module !== 'undefined') module.exports = api; else root.Scene = api;
})(this);
