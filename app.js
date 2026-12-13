'use strict';
const $ = id => document.getElementById(id), G = Logic;
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('gentsuki.' + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem('gentsuki.' + k, JSON.stringify(v)); }
};
const DEFAULT_SERVER = 'https://valhalla1.openstreetmap.de';
let bans = store.get('bans', []), fixes = store.get('fixes', []);
let from = null, to = null, routes = [], cur = null, map, layer, pins, meMark = null, nav = null, muted = false, busy = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const msg = (t, err) => { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; };
const tag = (cls, t) => L.divIcon({ className: '', html: `<div class="tag ${cls}">${t}</div>`, iconSize: [0, 0] });
const icon = (cls, t, s = 26) => L.divIcon({ className: '', html: `<div class="pin ${cls}" style="width:${s}px;height:${s}px">${t}</div>`, iconSize: [s, s] });

// ---- 外部サービス（利用ルールに合わせて1秒に1回まで） ----
let gate = Promise.resolve();
function call(url, body) {
  const run = gate.then(async () => {
    const c = new AbortController(), timer = setTimeout(() => c.abort(), 25000);
    try {
      const r = await fetch(url, { signal: c.signal, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) { const e = new Error('service'); e.status = r.status; e.code = j && j.error_code; throw e; }
      return j;
    } finally { clearTimeout(timer); }
  });
  gate = run.catch(() => {}).then(() => sleep(1100));
  return run;
}
const server = () => ($('server').value.trim() || DEFAULT_SERVER).replace(/\/+$/, '');
function explain(e) {
  if ([170, 171, 442].includes(e.code)) return '原付で通れるルートが見つかりませんでした。出発地・目的地や「通らない道」を変えてみてください。';
  if (e.code === 154) return '距離が長すぎて調べられません。';
  if (e.status === 429) return '経路サービスが混んでいます。少し待ってからもう一度押してください。';
  return '経路サービスにつながりませんでした。通信を確認して、もう一度押してください。';
}

// ---- 場所さがし ----
const norm = s => s.normalize('NFKC').replace(/\s/g, '');
async function getJson(url, opt = {}, ms = 12000) {
  const c = new AbortController(), timer = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { ...opt, signal: c.signal });
    if (!r.ok) throw new Error('service ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}
// お店や施設は OpenStreetMap のデータを Overpass で探す（地図に見えている範囲。広すぎるときは中心のまわり）
const overpass = ql => getJson('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(ql), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 25000).then(j => j.elements || []);
// 打ち間違いに強い言葉さがし（Photon / komoot）
const f4 = v => v.toFixed(4);
function photon(q, box, limit = 10) {
  const c = box.getCenter();
  return getJson(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${limit}&lat=${f4(c.lat)}&lon=${f4(c.lng)}&bbox=${[box.getWest(), box.getSouth(), box.getEast(), box.getNorth()].map(f4).join(',')}`, {}, 8000).then(G.fromPhoton);
}
// APIキーを入れたときだけ使うお店さがし（キーはこの端末の中だけに保存）
let jsonpN = 0;
function jsonp(url, ms = 10000) {
  return new Promise((ok, ng) => {
    const cb = '__gentsuki' + (++jsonpN), s = document.createElement('script');
    const done = () => { window[cb] = () => {}; s.remove(); clearTimeout(timer); };
    const timer = setTimeout(() => { done(); ng(new Error('timeout')); }, ms);
    window[cb] = j => { done(); ok(j); };
    s.onerror = () => { done(); ng(new Error('jsonp')); };
    s.src = url + '&callback=' + cb; document.head.append(s);
  });
}
const yahoo = (id, q, box) => jsonp(`https://map.yahooapis.jp/search/local/V1/localSearch?appid=${encodeURIComponent(id)}&query=${encodeURIComponent(q)}&output=json&results=20&detail=standard&bbox=${[box.getWest(), box.getSouth(), box.getEast(), box.getNorth()].map(f4).join(',')}`)
  .then(j => { if (j && j.Error) throw new Error('yahoo'); return G.fromYahoo(j); });
const google = (key, q, box) => getJson('https://places.googleapis.com/v1/places:searchText', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.primaryTypeDisplayName,places.currentOpeningHours.openNow,places.rating,places.userRatingCount' },
  body: JSON.stringify({ textQuery: q, languageCode: 'ja', regionCode: 'JP', pageSize: 20, locationRestriction: { rectangle: { low: { latitude: box.getSouth(), longitude: box.getWest() }, high: { latitude: box.getNorth(), longitude: box.getEast() } } } })
}).then(G.fromGoogle);
const addrOf = t => t['addr:full'] || [t['addr:city'], t['addr:quarter'], t['addr:neighbourhood'], t['addr:block_number']].filter(Boolean).join('');
function searchBox() {   // 地図に見えている範囲。広すぎると時間がかかるので、中心のまわり約40km四方にする
  const c = map.getCenter(), box = map.getBounds();
  if (box.getNorth() - box.getSouth() > .4 || box.getEast() - box.getWest() > .5) return { box: L.latLngBounds([c.lat - .2, c.lng - .25], [c.lat + .2, c.lng + .25]), narrowed: true };
  return { box, narrowed: false };
}
async function search(q) {
  const key = norm(q), c = map.getCenter(), here = [c.lat, c.lng], pq = G.placeQuery(q), { box, narrowed } = searchBox();
  const inView = h => box.contains(h.at), base = from || here, nameRe = pq.name ? new RegExp(pq.name, 'i') : null;
  const ql = G.overpassQL(pq, [box.getSouth(), box.getWest(), box.getNorth(), box.getEast()]);
  const gkey = store.get('gkey', ''), ykey = store.get('ykey', ''), word = pq.text || q;
  const none = () => null;
  const [pois, places, pho, yh, gg] = await Promise.all([
    ql ? overpass(ql).catch(none) : Promise.resolve([]),
    call('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + encodeURIComponent(q))
      .then(r => r.map(x => ({ name: x.properties.title, at: [x.geometry.coordinates[1], x.geometry.coordinates[0]], kind: '住所・地名' })).filter(h => inView(h) && norm(h.name).includes(key)))
      .catch(none),
    photon(word, box, 15).then(r => r.filter(inView)).catch(none),
    ykey ? yahoo(ykey, word, box).then(r => r.filter(inView)).catch(none) : Promise.resolve([]),
    gkey ? google(gkey, word, box).catch(none) : Promise.resolve([])
  ]);
  let list = [];
  // ぴったりの名前 → お店情報サービス（Google・Yahoo） → （種類で探したときは）その種類の店 → 名前に言葉が入っている店 の順
  for (const h of [...(gg || []), ...(yh || [])]) list.push({ ...h, rank: norm(h.name) === key ? 0 : .5 });
  for (const el of pois || []) {
    const t = el.tags || {}, name = t['name:ja'] || t.name, at = el.lat != null ? [el.lat, el.lon] : el.center && [el.center.lat, el.center.lon];
    if (!name || !at) continue;
    const hit = !!nameRe && [t.name, t['name:ja'], t.brand].some(v => v && nameRe.test(v));
    const kind = G.poiKind(t), isCat = pq.cats.some(x => x[1] === kind);
    list.push({ name, at, kind, addr: addrOf(t), rank: norm(name) === key ? 0 : pq.cats.length ? (isCat ? 1 : 2.7) : hit ? 1 : 2 });   // 種類で探したときに名前だけ当たった別の種類の店（「ジムキッズ」など）は後ろ
  }
  for (const h of places || []) list.push({ ...h, rank: pq.cats.length ? 3 : 1.5 });   // 種類で探したときは住所は後ろ
  for (const h of pho || []) list.push({ ...h, rank: norm(h.name) === key ? 0 : pq.cats.length ? 2.5 : 1.8 });
  if (!list.length) {   // どれにもなければ、OpenStreetMap の言葉さがし
    try {
      const vb = [box.getWest(), box.getNorth(), box.getEast(), box.getSouth()].map(v => v.toFixed(5)).join(',');
      list = (await call('https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=jp&accept-language=ja&limit=10&bounded=1&viewbox=' + vb + '&q=' + encodeURIComponent(q)))
        .map(x => ({ name: x.name || x.display_name.split(',')[0], addr: x.display_name.split(',').slice(1, 3).join(''), at: [+x.lat, +x.lon], rank: 2 })).filter(inView);
    } catch (e) { if ([pois, places, pho].every(x => x === null)) throw e; }
  }
  // 当たりのよいものを先に、あとは近い順。同じ場所（別のサービスで見つかったもの、駅の出入口など）は1つにまとめる
  list = list.map(h => ({ ...h, d: G.dist(base, h.at) })).sort((a, b) => a.rank - b.rank || a.d - b.d);
  const out = [];
  for (const h of list) {
    const same = out.find(x => G.sameSpot(x, h) || (x.name === h.name && G.dist(x.at, h.at) < 150));
    if (!same) out.push(h);
    else { same.kind = same.kind || h.kind; same.addr = same.addr || h.addr; same.extra = same.extra || h.extra; }
  }
  return { list: out.slice(0, 20), narrowed, kind: pq.cats.map(x => x[1]).join('・') };
}
let found = null;   // 見つかった場所の地図の印
function clearFound() { if (found) { found.remove(); found = null; } }
// 選んだ場所は「最近選んだ場所」に入れる（この端末の中だけ）
function choosePlace(which, h) { store.set('recent', G.remember(store.get('recent', []), h)); setPlace(which, h.at, h.name); map.setView(h.at, 16); }
async function find(which) {
  const q = $(which).value.trim(); if (!q) return;
  hideSug(); msg('探しています…'); $('results').replaceChildren(); clearFound();
  try {
    const { list, narrowed, kind } = await search(q);
    if ($(which).value.trim() !== q) return;
    if (!list.length) return msg((narrowed ? '地図の中心のまわりに' : '地図に見えている範囲に') + 'は見つかりませんでした。地図を動かすか、別の言葉で探してください。', true);
    msg(`${kind ? kind + 'が' : ''}${list.length}件見つかりました。${which === 'to' ? '目的地' : '出発地'}を選んでください${narrowed ? '（地図が広いので中心のまわりを探しました）' : ''}`);
    found = L.layerGroup().addTo(map);
    const pick = h => { clearFound(); choosePlace(which, h); };
    list.forEach((h, i) => {
      const b = el('button', `${i + 1}. ${h.name}`);
      if (h.extra) b.append(el('em', h.extra, /営業中/.test(h.extra) ? 'open' : ''));
      b.append(el('small', [h.kind, h.addr, `${from ? '出発地' : '地図の中心'}から約${(h.d / 1000).toFixed(1)}km`].filter(Boolean).join('・')));
      b.onclick = () => pick(h); $('results').append(b);
      L.marker(h.at, { icon: icon('found', i + 1, 24), title: h.name }).on('click', () => pick(h)).addTo(found);
    });
    if (list.length > 1) map.fitBounds(L.latLngBounds(list.map(h => h.at)), { padding: [30, 30], maxZoom: 16 });
  } catch { msg('場所を探すサービスにつながりませんでした。地図を押して決められます。', true); }
}
// ---- 打っている途中の候補 ----
const sug = el('div', null, 'sug'); sug.hidden = true; sug.setAttribute('role', 'listbox');
let sugTimer = 0, sugSeq = 0;
function hideSug() { clearTimeout(sugTimer); sugSeq++; sug.hidden = true; sug.replaceChildren(); }
function sugRow(mark, text, sub, act) {
  const b = el('button'); b.type = 'button'; b.setAttribute('role', 'option');
  const s = el('span', text); if (sub) s.append(el('small', sub));
  b.append(el('i', mark), s);
  b.onpointerdown = e => e.preventDefault();   // 入力欄から指を離しても候補が消えないように
  b.onclick = act; return b;
}
function showSug(which) {
  const input = $(which), q = input.value.trim(), seq = ++sugSeq;
  clearTimeout(sugTimer);
  if (input.parentElement !== sug.parentElement) input.parentElement.append(sug);
  const rows = [], recent = store.get('recent', []);
  const placeRow = (mark, h) => sugRow(mark, h.name, [h.kind, h.addr].filter(Boolean).join('・'), () => { hideSug(); clearFound(); choosePlace(which, h); });
  if (!q) {
    if (recent.length) rows.push(el('p', '最近選んだ場所'), ...recent.slice(0, 6).map(h => placeRow('🕘', h)));
  } else {
    rows.push(sugRow('🔍', `「${q}」を地図の範囲で探す`, '', () => find(which)));
    for (const c of G.suggestCats(q)) if (c !== q) rows.push(sugRow('🏷️', `${c}を探す`, '種類で探す', () => { input.value = c; find(which); }));
    const k = norm(q).toLowerCase();
    rows.push(...recent.filter(h => norm(h.name).toLowerCase().includes(k)).slice(0, 3).map(h => placeRow('🕘', h)));
  }
  sug.replaceChildren(...rows); sug.hidden = !rows.length;
  if (norm(q).length < 2) return;
  sugTimer = setTimeout(async () => {   // 打ち終わるのを少し待ってから聞く
    const list = await photon(q, searchBox().box, 6).catch(() => []);
    if (seq !== sugSeq || !list.length) return;
    const have = recent.filter(h => norm(h.name).toLowerCase().includes(norm(q).toLowerCase()));
    const add = list.filter((h, i) => !have.some(x => G.sameSpot(x, h)) && !list.slice(0, i).some(x => G.sameSpot(x, h))).map(h => placeRow('📍', h));
    if (add.length) { sug.append(...add); sug.hidden = false; }
  }, 350);
}

function setPlace(which, at, name) {
  if (which === 'from') { from = at; updateWeather(at); } else to = at;
  $(which).value = name; $('results').replaceChildren(); clearFound(); msg(''); clearRoutes(); drawPins();
}
function useGps() {
  if (!navigator.geolocation) return msg('この端末では現在地が使えません。地図を押して決めてください。', true);
  msg('現在地を調べています…');
  navigator.geolocation.getCurrentPosition(p => {
    const at = [p.coords.latitude, p.coords.longitude];
    setPlace('from', at, '現在地'); map.setView(at, 15);
    if (p.coords.accuracy > 200) msg(`現在地に約${Math.round(p.coords.accuracy)}mのずれがありそうです。違うときは地図を押して直してください。`);
  }, () => msg('現在地が取れませんでした。位置情報の許可を確認するか、地図を押して決めてください。', true), { enableHighAccuracy: true, timeout: 15000 });
}

// ---- ルート ----
async function fetchRoutes(a, b, alternates) {
  const r = await call(server() + '/route', {
    // 目的地は30m以内の道ならどれに着いてもよい（中央分離帯の向こう側に着けようとしてUターンさせないため）
    locations: [{ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1], radius: 30 }], costing: 'motor_scooter',
    costing_options: { motor_scooter: { top_speed: 30 } }, units: 'kilometers', language: 'ja-JP', alternates, turn_lanes: true,
    exclude_locations: bans.map(x => ({ lat: x.at[0], lon: x.at[1] }))
  });
  const out = [];
  for (const trip of [r.trip, ...(r.alternates || []).map(x => x.trip)]) {
    let edges = null;   // 取れなければ右折は全部「標識を確認」になる
    try { edges = (await call(server() + '/trace_attributes', { encoded_polyline: trip.legs[0].shape, costing: 'motor_scooter', shape_match: 'edge_walk' })).edges; } catch { /* 上のとおり */ }
    out.push(G.refix(G.buildRoute(trip, edges), fixes));
  }
  return out;
}
function clearRoutes() {
  routes = []; cur = null; $('routes').replaceChildren(); $('turns').replaceChildren(); $('startrow').hidden = true; layer.clearLayers();
}
async function plan() {
  if (busy) return;
  if (!from || !to) return msg(!to ? '目的地を決めてください（入力したら「探す」）' : '出発地を決めてください', true);
  busy = true; $('go').disabled = true; clearRoutes(); msg('原付で通れる道と右折を調べています…（数秒かかります）');
  const a = from, b = to, n = bans.length;
  try {
    const got = await fetchRoutes(a, b, 2);
    if (a !== from || b !== to || n !== bans.length) msg('場所が変わりました。もう一度「ルートを出す」を押してください。');
    else { routes = G.rank(got, $('avoid').checked); msg(''); choose(routes[0]); }
  } catch (e) { msg(explain(e), true); }
  finally { busy = false; $('go').disabled = false; }
}
const mins = s => { const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60}分` : `${m}分`; };
function choose(r, keepView) {
  cur = r; $('routes').replaceChildren(); $('startrow').hidden = false;
  routes.forEach((x, i) => {
    const b = el('button', null, 'route'), tags = el('div', null, 'tags');
    b.setAttribute('aria-pressed', x === r);
    b.append(el('b', mins(x.sec)), el('span', `${x.km.toFixed(1)}km`, 'km'));
    if (!i) tags.append(el('span', 'おすすめ', 'chip best'));
    tags.append(el('span', `二段階右折 ${G.count(x, 'two')}回`, 'chip two'), el('span', `標識を確認 ${G.count(x, 'check')}回`, 'chip check'));
    if (x.ferry) tags.append(el('span', 'フェリーあり', 'chip'));
    if (x.toll) tags.append(el('span', '有料の道あり', 'chip'));
    if (G.count(x, 'uturn')) tags.append(el('span', `Uターン ${G.count(x, 'uturn')}回`, 'chip check'));
    b.append(tags); b.onclick = () => choose(x); $('routes').append(b);
  });
  drawRoute(keepView); drawTurns();
}
function drawRoute(keepView) {
  layer.clearLayers();
  for (const x of routes) if (x !== cur) L.polyline(x.shape, { color: '#8794a8', weight: 5, opacity: .7 }).on('click', e => { L.DomEvent.stop(e); if (!nav) choose(x); }).addTo(layer);
  const line = L.polyline(cur.shape, { color: '#0b4ea2', weight: 7, opacity: .85, interactive: false }).addTo(layer);
  for (const t of cur.turns) if (t.kind) L.marker(t.at, { icon: tag(t.kind, { two: '二段階', check: '要確認', uturn: 'Uターン', small: '右折' }[t.kind]), title: G.label(t) }).addTo(layer);
  if (!keepView) map.fitBounds(line.getBounds(), { padding: [30, 30] });
}
function setFix(t, kind) {
  fixes = fixes.filter(x => !G.applyFix(t, [x]).fixed);
  if (kind) fixes.push({ at: t.at, heading: t.heading, kind });
  store.set('fixes', fixes); routes.forEach(r => G.refix(r, fixes)); choose(cur, true);
}
function drawTurns() {
  $('turns').replaceChildren();
  for (const t of cur.turns) {
    if (!G.label(t)) continue;
    const end = t.type >= 4 && t.type <= 6, li = el('li', null, t.kind || ''), body = el('div', null, 'body');
    const h = el('button', G.label(t), 'head');
    h.onclick = () => map.setView(t.at, 18);
    li.append(el('span', t.type <= 3 ? '出' : end ? '着' : G.ARROW[t.type] || '●', 'ico'), body);
    body.append(h, el('div', `${(t.pos / 1000).toFixed(1)}km${t.name ? '・' + t.name : ''}`, 'meta'));
    if (t.why) body.append(el('div', t.why, 'why'));
    if (t.autoKind && t.autoKind !== 'uturn') {
      const f = el('div', null, 'fix');
      for (const [k, w] of [['two', '二段階だった'], ['small', 'ふつうに曲がれた'], [null, '自動に戻す']]) {
        if (!k && !t.fixed) continue;
        const b = el('button', w);
        if (k) b.setAttribute('aria-pressed', !!t.fixed && t.kind === k);
        b.onclick = () => setFix(t, k); f.append(b);
      }
      body.append(f);
    }
    $('turns').append(li);
  }
}
function drawPins() {
  pins.clearLayers();
  if (from) L.marker(from, { icon: icon('me', '出', 30) }).addTo(pins);
  if (to) L.marker(to, { icon: icon('goal', '着', 30) }).addTo(pins);
  $('bann').textContent = bans.length; $('bans').replaceChildren();
  if (!bans.length) $('bans').append(el('p', '地図で道を押して「この道は通らない」を選ぶと、ここに入ります。'));
  bans.forEach((b, i) => {
    L.marker(b.at, { icon: icon('ban', '×'), title: '通らない道' }).addTo(pins);
    const r = el('div', null, 'row'), g = el('button', `通らない道 ${i + 1}`), d = el('button', '取り消す');
    r.style.marginTop = '6px'; g.style.flex = 1; g.onclick = () => map.setView(b.at, 18);
    d.onclick = () => { bans.splice(i, 1); store.set('bans', bans); clearRoutes(); drawPins(); };
    r.append(g, d); $('bans').append(r);
  });
}
function addBan(at) {
  if (map.getZoom() < 16) { map.setView(at, 17); return msg('道をまちがえないよう地図を拡大しました。もう一度、道の上を押してください。'); }
  if (bans.length >= 50) return msg('通らない道は50か所までです。', true);
  bans.push({ at }); store.set('bans', bans); clearRoutes(); drawPins(); msg('通らない道に入れました。');
  if (from && to) plan();
}
function mapMenu(e) {
  if (nav) return;
  const at = [e.latlng.lat, e.latlng.lng], box = el('div', null, 'menu');
  const add = (t, f) => { const b = el('button', t); b.onclick = () => { map.closePopup(); f(); }; box.append(b); };
  add('ここから出発', () => setPlace('from', at, '地図で選んだ場所'));
  add('ここへ行く', () => setPlace('to', at, '地図で選んだ場所'));
  add('この道は通らない', () => addBan(at));
  L.popup().setLatLng(e.latlng).setContent(box).openOn(map);
}

// ---- 案内 ----
function say(t) {
  if (muted || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(t), v = speechSynthesis.getVoices().filter(v => v.lang.startsWith('ja'));
  u.lang = 'ja-JP'; u.voice = v.find(x => x.localService) || v[0] || null; speechSynthesis.speak(u);
}
const scene = o => { $('scene').innerHTML = Scene.draw(o); };
function banner(kind, arrow, dist, word, sub) {
  $('next').className = kind; $('arrow').textContent = arrow; $('ndist').textContent = dist; $('nword').textContent = word; $('nsub').textContent = sub;
}
async function keepScreenOn() {
  const n = nav; if (!n || !navigator.wakeLock) return;
  try { const l = await navigator.wakeLock.request('screen'); if (nav === n) n.lock = l; else l.release(); } catch { /* 使えない端末 */ }
}
function stopTracking(n) { clearInterval(n.timer); if (n.watch != null) navigator.geolocation.clearWatch(n.watch); }
function begin(demo) {
  if (!cur || nav) return;
  if (!demo && !navigator.geolocation) return msg('この端末では位置情報が使えません。', true);
  nav = { demo, route: cur, pos: null, said: new Set(), off: 0, lastReroute: 0 };
  $('drive').hidden = false; document.body.classList.add('driving'); map.closePopup(); map.invalidateSize(); keepScreenOn();
  banner('', '', '', demo ? '試し走り' : '現在地を待っています', ''); scene(null); $('left').textContent = ''; $('speed').textContent = '--'; $('speed').className = '';
  say(demo ? '試し走りを始めます。' : '案内を始めます。標識と信号を優先してください。');
  if (demo) { let d = 0; nav.timer = setInterval(() => { d += 12; fix(G.pointAt(nav.route, d), 30 / 3.6, 5); }, 500); return; }
  nav.watch = navigator.geolocation.watchPosition(p => fix([p.coords.latitude, p.coords.longitude], p.coords.speed, p.coords.accuracy), e => {
    if (!nav) return;
    if (e.code === 1) { end(); msg('位置情報が許可されていません。ブラウザの設定で許可してください。', true); }
    else banner('', '…', '', '現在地が取れません', '空が見える場所で待ってください');
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}
function end() {
  if (!nav) return;
  stopTracking(nav); if (nav.lock) nav.lock.release().catch(() => {});
  nav = null; if (meMark) { meMark.remove(); meMark = null; }
  if (window.speechSynthesis) speechSynthesis.cancel();
  $('drive').hidden = true; document.body.classList.remove('driving'); map.invalidateSize(); if (cur) drawRoute();
}
function fix(p, speed, acc) {
  const n = nav; if (!n || n.done) return;
  const r = n.route, hit = G.locate(r, p, n.pos), onRoute = hit.off < 50, show = onRoute ? hit.at : p;
  if (!meMark) meMark = L.marker(show, { icon: icon('me', '●', 28), zIndexOffset: 1000 }).addTo(map); else meMark.setLatLng(show);
  map.setView(show, 17, { animate: false });
  const kmh = speed == null ? null : Math.round(speed * 3.6), lim = Math.min(30, G.limitAt(r, onRoute ? hit.pos : n.pos ?? -1) ?? 30);   // 原付は30km/hまで
  $('speed').textContent = kmh ?? '--'; $('limit').textContent = `制限${lim}`;
  document.querySelector('.speedo').classList.toggle('over', kmh > lim);
  updateWeather(p);
  if (n.wait) return;
  if (acc > 60) return banner('', '…', '', '現在地があいまいです', '正確な位置が取れるまで、標識を見て走ってください');
  if (!onRoute) { if (++n.off >= 4) reroute(p); return; }
  n.off = 0; n.pos = hit.pos;
  const total = r.cum[r.cum.length - 1], rest = total - hit.pos;
  const eta = new Date(Date.now() + r.sec * rest / total * 1000);
  $('left').replaceChildren(el('b', `${(rest / 1000).toFixed(1)}km`), el('span', `約${mins(r.sec * rest / total)}・${eta.getHours()}:${String(eta.getMinutes()).padStart(2, '0')}着`));
  const i = r.turns.findIndex((t, k) => k && G.label(t) && t.pos > hit.pos + 3), t = r.turns[i];
  if (!t || rest < 25) {
    n.done = true; stopTracking(n); banner('', '●', '', '目的地に着きました', ''); scene(null); $('left').textContent = ''; return say('目的地に着きました。案内を終わります。');
  }
  const d = t.pos - hit.pos, after = r.turns.slice(i + 1).find(x => G.label(x));
  const soon = after && (after.kind === 'two' || after.kind === 'check') && after.pos - t.pos < 200 ? `そのあとすぐ${G.label(after)}` : '';
  banner(t.kind || '', G.ARROW[t.type] || '●', d >= 1000 ? (d / 1000).toFixed(1) + 'km' : Math.round(d / 10) * 10 + 'm', G.label(t),
    t.kind === 'two' ? '左端を直進 → 渡った先で右を向いて待つ → 信号が青で進む' : t.kind === 'check' ? t.why : [t.name, soon].filter(Boolean).join('｜'));
  const goal = t.type >= 4 && t.type <= 6;
  scene({ angle: G.turnAngle(t), kind: goal ? null : t.kind, dist: d, junction: goal ? null : t.junction, name: goal ? '' : t.name });
  const step = d <= 60 ? 60 : d <= 300 ? 300 : 0;   // 同じ距離の案内は1回だけ
  if (step && !n.said.has(i + ':' + step)) { n.said.add(i + ':' + step); if (step === 60) n.said.add(i + ':300'); say(G.speech(t, d) + (soon && soon + 'です。')); }
}
async function reroute(p) {
  const n = nav; if (n.demo || n.wait || Date.now() - n.lastReroute < 15000) return;
  n.wait = true; n.lastReroute = Date.now(); banner('', '…', '', '道を外れました', 'ルートを調べ直しています'); say('ルートを調べ直します。');
  try {
    const got = await fetchRoutes(p, to, 0); if (nav !== n) return;
    from = p; $('from').value = '道を外れた場所'; drawPins();
    routes = got; choose(got[0], true); n.route = cur; n.pos = null; n.off = 0; n.said.clear();
  } catch (e) { if (nav === n) $('nsub').textContent = explain(e); } finally { n.wait = false; }
}

// ---- 天気（Open-Meteo）。位置は約1km単位に丸めて送る。10分に1回まで ----
const WX = [[0, '☀️', '快晴'], [1, '🌤️', '晴れ'], [2, '⛅', '晴れ時々くもり'], [3, '☁️', 'くもり'], [48, '🌫️', '霧'], [57, '🌦️', '霧雨'], [67, '🌧️', '雨'], [77, '🌨️', '雪'], [82, '🌦️', 'にわか雨'], [86, '🌨️', 'にわか雪'], [99, '⛈️', '雷雨']];
let wx = { key: '', t: 0, busy: false };
async function updateWeather(at) {
  if (!at) return;
  const lat = at[0].toFixed(2), lon = at[1].toFixed(2), key = lat + ',' + lon;
  if (wx.busy || (key === wx.key && Date.now() - wx.t < 600000) || (wx.key && Date.now() - wx.t < 120000)) return;
  wx.busy = true;
  try {
    const j = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&hourly=precipitation_probability&forecast_hours=2&wind_speed_unit=ms&timezone=Asia%2FTokyo`)).json();
    const c = j.current, [, ic, word] = WX.find(w => c.weather_code <= w[0]) || WX[3];
    const rain = Math.max(0, ...((j.hourly || {}).precipitation_probability || []).filter(v => v != null));
    const parts = [`${ic} ${word} ${Math.round(c.temperature_2m)}℃`, `体感${Math.round(c.apparent_temperature)}℃`];
    if (c.wind_speed_10m >= 4) parts.push(`風${Math.round(c.wind_speed_10m)}m/s`);
    if (rain >= 30) parts.push(`2時間以内の雨${rain}%`);
    const short = `${ic} ${Math.round(c.temperature_2m)}℃ 体感${Math.round(c.apparent_temperature)}℃` + (c.wind_speed_10m >= 4 ? ` 💨${Math.round(c.wind_speed_10m)}m/s` : '') + (rain >= 30 ? ` ☔${rain}%` : '');
    $('wxtop').textContent = parts.join('・'); $('wx').textContent = short;   // 案内中は短く
    $('wxtop').hidden = $('wx').hidden = false;
    wx.key = key; wx.t = Date.now();
  } catch { /* 天気が取れなくても案内は続ける */ } finally { wx.busy = false; }
}

// ---- 新しい版 ----
// ホーム画面のアプリは開きっぱなしになりやすいので、前に出てきたときに新しい版がないか調べる（案内中は調べない）
const myVer = ((document.querySelector('script[src*="app.js?v="]') || {}).src || '').split('v=')[1];
async function checkUpdate() {
  if (nav || !myVer) return;
  try {
    const page = await (await fetch('./?check=' + Date.now(), { cache: 'no-store' })).text(), v = (page.match(/app\.js\?v=(\w+)/) || [])[1];
    if (!v || v === myVer || nav) return;
    if (!cur) location.reload(); else $('update').hidden = false;   // ルートを出している途中なら、押したときに更新
  } catch { /* つながらないときは今の版のまま */ }
}
$('update').onclick = () => location.reload();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
checkUpdate();

// ---- 起動（許可をもらうまで外部には何も送らない） ----
function boot() {
  map = L.map('map').setView([36.2, 137.5], 6);
  L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '地図 <a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a>｜経路 © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>（<a href="https://opendatacommons.org/licenses/odbl/">ODbL</a>）/ FOSSGIS｜<a href="https://www.openstreetmap.org/fixthemap">地図の誤りを報告</a>' }).addTo(map);
  layer = L.layerGroup().addTo(map); pins = L.layerGroup().addTo(map); map.on('click', mapMenu); drawPins();
  $('server').value = store.get('server', DEFAULT_SERVER); $('server').onchange = () => store.set('server', server());
  for (const k of ['gkey', 'ykey']) { $(k).value = store.get(k, ''); $(k).onchange = () => store.set(k, $(k).value.trim()); }
  $('forget').onclick = () => { store.set('recent', []); msg('最近選んだ場所を消しました。'); };
  $('gps').onclick = useGps; $('find').onclick = () => find('to'); $('findfrom').onclick = () => find('from'); $('go').onclick = plan;
  $('start').onclick = () => begin(false); $('demo').onclick = () => begin(true); $('stop').onclick = end;
  $('mute').onclick = () => { muted = !muted; $('mute').textContent = muted ? '音を出す' : '音を消す'; if (muted && window.speechSynthesis) speechSynthesis.cancel(); };
  $('avoid').onchange = () => { if (routes.length) { routes = G.rank(routes, $('avoid').checked); choose(routes[0]); } };
  for (const w of ['from', 'to']) {
    $(w).onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) find(w); else if (e.key === 'Escape') hideSug(); };
    $(w).oninput = () => { if (w === 'from') from = null; else to = null; clearRoutes(); drawPins(); showSug(w); };
    $(w).onfocus = () => showSug(w);
    $(w).onblur = () => setTimeout(() => { if (sug.parentElement === $(w).parentElement && document.activeElement !== $(w)) hideSug(); }, 150);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) keepScreenOn(); });
}
if (store.get('agreed', 0) === 4) boot();   // 送り先が増えたら数字を上げて、もう一度確認する
else {
  $('consent').showModal(); $('consent').oncancel = e => e.preventDefault();
  $('agree').onclick = () => { store.set('agreed', 4); $('consent').close(); boot(); };
  $('deny').onclick = () => document.body.replaceChildren(el('p', '外部には何も送っていません。使うときは、このページを開き直してください。'));
}
