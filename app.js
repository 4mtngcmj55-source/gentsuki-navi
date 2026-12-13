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
const tag = (cls, t) => `<div class="tag ${cls}">${t}</div>`;
const icon = (cls, t, s = 26) => `<div class="pin ${cls}" style="width:${s}px;height:${s}px">${t}</div>`;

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
// AI（Gemini）。キーを入れたときだけ使う。新しいモデルの名前が使えなければ、決まった名前のモデルで
const AI_MODELS = ['gemini-flash-latest', 'gemini-2.5-flash'];
async function gemini(prompt) {
  const key = store.get('aikey', ''); if (!key) return null;
  let last;
  for (const model of AI_MODELS) {
    try {
      const j = await getJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: .1, responseMimeType: 'application/json' } })
      }, 15000);
      const text = (((j.candidates || [])[0] || {}).content || {}).parts;
      return G.aiJson(text && text.map(x => x.text || '').join(''));
    } catch (e) { last = e; if (!/ 404$/.test(e.message)) break; }   // モデルがないときだけ次を試す
  }
  throw last;
}
const addrOf = t => t['addr:full'] || [t['addr:city'], t['addr:quarter'], t['addr:neighbourhood'], t['addr:block_number']].filter(Boolean).join('');
function searchBox() {   // 地図に見えている範囲。広すぎると時間がかかるので、中心のまわり約40km四方にする
  const [la, lo] = map.center(), box = map.bounds();
  if (box.getNorth() - box.getSouth() > .4 || box.getEast() - box.getWest() > .5) return { box: map.box(la - .2, lo - .25, la + .2, lo + .25), narrowed: true };
  return { box, narrowed: false };
}
async function search(q) {
  const key = norm(q), here = map.center(), { box, narrowed } = searchBox();
  let pq = G.placeQuery(q), ask = null, aiNote = '';
  if (store.get('aikey', '')) {   // AI で言葉の意味を読み取って、探す言葉を足す
    try {
      ask = await gemini(G.aiAskPrompt(q));
      if (ask && Array.isArray(ask.words) && ask.words.length) {
        pq = G.mergeQuery(q.length > 8 ? { ...pq, name: '' } : pq, ask.words);   // 長い文はそのまま名前としては探さない
        aiNote = [ask.words.slice(0, 3).join('・'), ...(Array.isArray(ask.conditions) ? ask.conditions.slice(0, 3) : [])].filter(Boolean).join('／');
      }
    } catch { aiNote = 'AIが使えなかったので、ふつうに探しました'; }
  }
  const inView = h => box.contains(h.at), base = from || here, nameRe = pq.name ? new RegExp(pq.name, 'i') : null;
  const ql = G.overpassQL(pq, [box.getSouth(), box.getWest(), box.getNorth(), box.getEast()]);
  const gkey = store.get('gkey', ''), ykey = store.get('ykey', ''), word = ask && ask.words && ask.words[0] ? String(ask.words[0]) : pq.text || q;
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
    list.push({ name, at, kind, addr: addrOf(t), hours: t.opening_hours || '', rank: norm(name) === key ? 0 : pq.cats.length ? (isCat ? 1 : 2.7) : hit ? 1 : 2 });   // 種類で探したときに名前だけ当たった別の種類の店（「ジムキッズ」など）は後ろ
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
  let res = out.slice(0, 20);
  if (ask && res.length > 1) {   // AI が希望に合う順に並べ直す
    try { res = G.aiReorder(res, await gemini(G.aiRankPrompt(q, Array.isArray(ask.conditions) ? ask.conditions : [], res))); }
    catch { aiNote = 'AIが混んでいるので、ふつうの順に並べました'; }
  }
  return { list: res, narrowed, kind: pq.cats.map(x => x[1]).join('・'), aiNote };
}
let found = null;   // 見つかった場所の地図の印
function clearFound() { if (found) { found.clear(); found = null; } }
// 選んだ場所は「最近選んだ場所」に入れる（この端末の中だけ）
function choosePlace(which, h) { store.set('recent', G.remember(store.get('recent', []), h)); setPlace(which, h.at, h.name); map.view(h.at, 15); }
async function find(which) {
  const q = $(which).value.trim(); if (!q) return;
  hideSug(); msg('探しています…'); $('results').replaceChildren(); clearFound();
  try {
    const { list, narrowed, kind, aiNote } = await search(q);
    if ($(which).value.trim() !== q) return;
    if (!list.length) return msg((narrowed ? '地図の中心のまわりに' : '地図に見えている範囲に') + 'は見つかりませんでした。地図を動かすか、別の言葉で探してください。', true);
    msg(`${kind ? kind + 'が' : ''}${list.length}件見つかりました。${which === 'to' ? '目的地' : '出発地'}を選んでください${narrowed ? '（地図が広いので中心のまわりを探しました）' : ''}${aiNote ? `\n✨ ${aiNote}` : ''}`);
    found = map.group();
    const pick = h => { clearFound(); choosePlace(which, h); };
    list.forEach((h, i) => {
      const b = el('button', `${i + 1}. ${h.name}`);
      if (h.extra) b.append(el('em', h.extra, /営業中/.test(h.extra) ? 'open' : ''));
      if (h.ai) b.append(el('span', '✨ ' + h.ai, 'ai'));
      b.append(el('small', [h.kind, h.addr, `${from ? '出発地' : '地図の中心'}から約${(h.d / 1000).toFixed(1)}km`].filter(Boolean).join('・')));
      b.onclick = () => pick(h); $('results').append(b);
      found.add(h.at, icon('found', i + 1, 24), { title: h.name, onClick: () => pick(h) });
    });
    if (list.length > 1) map.fit(list.map(h => h.at), 15);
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
    setPlace('from', at, '現在地'); map.view(at, 14);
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
  routes = []; cur = null; $('routes').replaceChildren(); $('turns').replaceChildren(); $('startrow').hidden = true; map.routes(null); layer.clear();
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
// ルート沿いの標識・一時停止・信号を OpenStreetMap から、（キーがあれば）交差点の車線を Mapbox から取る。取れなくても案内はできる
async function mapboxMatch(r, token) {
  const xs = [];
  for (const pts of G.mapboxChunks(r)) {
    const coords = pts.map(p => p[1].toFixed(6) + ',' + p[0].toFixed(6)).join(';');
    const j = await getJson(`https://api.mapbox.com/matching/v5/mapbox/driving/${coords}?access_token=${encodeURIComponent(token)}&steps=true&overview=false&tidy=false&language=ja&waypoints=0;${pts.length - 1}&radiuses=${pts.map(() => 20).join(';')}`, {}, 15000);
    xs.push(...G.mapboxIntersections(j));
  }
  return xs;
}
async function loadDetails(r) {
  if (r.details || r.loading) return;
  r.loading = true;
  const ql = G.detailQL(r), mb = store.get('mbkey', '');
  try {
    const [els, xs] = await Promise.all([ql ? overpass(ql).catch(() => null) : null, mb ? mapboxMatch(r, mb).catch(() => null) : null]);
    if (els) G.applyDetails(r, els);
    if (xs) G.applyMapbox(r, xs);
    if (els || xs) { G.refix(r, fixes); if (cur === r && !nav) choose(r, true); }
    if (mb && !xs && cur === r && !nav) msg('Mapbox から車線の情報が取れませんでした（キーか通信を確認してください）。', true);
  } finally { r.details = true; r.loading = false; }
}
function choose(r, keepView) {
  cur = r; loadDetails(r); $('routes').replaceChildren(); $('startrow').hidden = false;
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
  layer.clear();
  map.routes(cur.shape, routes.filter(x => x !== cur).map(x => ({ shape: x.shape, route: x })));   // 灰色の線を押すとそのルートにする
  for (const t of cur.turns) if (t.kind) layer.add(t.at, tag(t.kind, { two: '二段階', check: '要確認', uturn: 'Uターン', small: '右折' }[t.kind]), { title: G.label(t) });
  if (!keepView) map.fit(cur.shape, 16);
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
    h.onclick = () => map.view(t.at, 17);
    li.append(el('span', t.type <= 3 ? '出' : end ? '着' : G.ARROW[t.type] || '●', 'ico'), body);
    body.append(h, el('div', [`${(t.pos / 1000).toFixed(1)}km`, t.name, t.stop && '一時停止あり'].filter(Boolean).join('・'), 'meta'));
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
  pins.clear();
  if (from) pins.add(from, icon('me', '出', 30));
  if (to) pins.add(to, icon('goal', '着', 30));
  $('bann').textContent = bans.length; $('bans').replaceChildren();
  if (!bans.length) $('bans').append(el('p', '地図で道を押して「この道は通らない」を選ぶと、ここに入ります。'));
  bans.forEach((b, i) => {
    pins.add(b.at, icon('ban', '×'), { title: '通らない道' });
    const r = el('div', null, 'row'), g = el('button', `通らない道 ${i + 1}`), d = el('button', '取り消す');
    r.style.marginTop = '6px'; g.style.flex = 1; g.onclick = () => map.view(b.at, 17);
    d.onclick = () => { bans.splice(i, 1); store.set('bans', bans); clearRoutes(); drawPins(); };
    r.append(g, d); $('bans').append(r);
  });
}
function addBan(at) {
  if (map.zoom() < 15) { map.view(at, 16); return msg('道をまちがえないよう地図を拡大しました。もう一度、道の上を押してください。'); }
  if (bans.length >= 50) return msg('通らない道は50か所までです。', true);
  bans.push({ at }); store.set('bans', bans); clearRoutes(); drawPins(); msg('通らない道に入れました。');
  if (from && to) plan();
}
function mapMenu(at) {
  if (nav) return;
  const box = el('div', null, 'menu');
  const add = (t, f) => { const b = el('button', t); b.onclick = () => { map.closePopup(); f(); }; box.append(b); };
  add('ここから出発', () => setPlace('from', at, '地図で選んだ場所'));
  add('ここへ行く', () => setPlace('to', at, '地図で選んだ場所'));
  add('この道は通らない', () => addBan(at));
  map.popup(at, box);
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
// ---- 案内中の地図: 進む向きを上にして少し傾け、自分を画面の下の方に置いて先を広く見せる ----
let hup = store.get('hup', true), hu = 0;
const meIcon = '<div class="me-nav"><svg viewBox="0 0 36 36" width="40" height="40"><circle cx="18" cy="18" r="16" fill="#fff"/><path d="M18 5L28 29L18 23L8 29Z" fill="#1257c7" stroke="#0b1a38" stroke-width="1.2" stroke-linejoin="round"/></svg></div>';
function sizeMap() {
  $('compass').hidden = !nav; $('compass').textContent = hup ? '▲ 進む向きが上' : 'N 北が上';
  map.resize();
}
function follow(at, hd, ms) {
  if (hd != null && isFinite(hd)) hu = hd;
  if (meMark) meMark.rotate(hu);
  map.follow(at, hup ? hu : 0, hup ? 50 : 0, hup ? .25 : 0, ms);
}
function stopTracking(n) { clearInterval(n.timer); if (n.watch != null) navigator.geolocation.clearWatch(n.watch); }
function begin(demo) {
  if (!cur || nav) return;
  if (!demo && !navigator.geolocation) return msg('この端末では位置情報が使えません。', true);
  nav = { demo, route: cur, pos: null, said: new Set(), off: 0, lastReroute: 0 };
  $('drive').hidden = false; document.body.classList.add('driving'); map.closePopup(); keepScreenOn();
  map.interactive(false);   // 案内中は地図が自分についてくる
  hu = 0; document.body.classList.add('far'); sizeMap();
  banner('', '', '', demo ? '試し走り' : '現在地を待っています', ''); scene(null); $('left').textContent = ''; $('speed').textContent = '--'; $('speed').className = '';
  say(demo ? '試し走りを始めます。' : '案内を始めます。標識と信号を優先してください。');
  if (demo) { let d = 0; nav.timer = setInterval(() => { d += 12; fix(G.pointAt(nav.route, d), 30 / 3.6, 5); }, 500); return; }
  nav.watch = navigator.geolocation.watchPosition(p => fix([p.coords.latitude, p.coords.longitude], p.coords.speed, p.coords.accuracy, p.coords.heading), e => {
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
  $('drive').hidden = true; document.body.classList.remove('driving', 'far');
  hu = 0; sizeMap(); map.interactive(true); if (cur) drawRoute();
}
function setFar(on) {
  if (document.body.classList.contains('far') === on) return;
  document.body.classList.toggle('far', on); sizeMap();
}
function fix(p, speed, acc, heading) {
  const n = nav; if (!n || n.done) return;
  const r = n.route, hit = G.locate(r, p, n.pos), onRoute = hit.off < 50, show = onRoute ? hit.at : p;
  if (!meMark) meMark = map.marker(show, meIcon, { flat: true, z: 5 }); else meMark.set(show);
  // 進む向き: ルートの上ならルートの向き（ぶれない）、外れていれば GPS の向き
  const hd = onRoute ? G.bearing(G.pointAt(r, Math.max(0, hit.pos - 5)), G.pointAt(r, hit.pos + 25)) : speed > 1 && heading != null && !isNaN(heading) ? heading : null;
  follow(show, hd);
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
    n.done = true; stopTracking(n); setFar(false); banner('', '●', '', '目的地に着きました', ''); scene({ road: { in: 1, out: 1 }, goalAt: 8 }); $('left').textContent = ''; return say('目的地に着きました。案内を終わります。');
  }
  const d = t.pos - hit.pos, after = r.turns.slice(i + 1).find(x => G.label(x)), goal = t.type >= 4 && t.type <= 6;
  const soon = after && (after.kind === 'two' || after.kind === 'check') && after.pos - t.pos < 200 ? `そのあとすぐ${G.label(after)}` : '';
  const o = { angle: G.turnAngle(t), kind: t.kind, dist: d, junction: t.junction, name: t.name, stop: t.stop, signs: t.signs };
  const adv = goal ? { text: '' } : Scene.advice(o);
  // 曲がる前にある一時停止（150m以内）
  const sx = (r.stops || []).find(x => x.pos > hit.pos + 2), stopAt = sx && sx.pos < t.pos - 15 && sx.pos - hit.pos <= 150 ? sx.pos - hit.pos : null;
  const lane = G.laneAt(r, hit.pos), road = { in: lane ? lane.n : 1, out: lane && !lane.two ? 0 : lane ? lane.n : 1 };
  banner(t.kind || '', G.ARROW[t.type] || '●', d >= 1000 ? (d / 1000).toFixed(1) + 'km' : Math.round(d / 10) * 10 + 'm', G.label(t),
    [stopAt != null && `この先${Math.round(stopAt / 10) * 10}mで一時停止`,
      t.kind === 'two' ? '左端を直進 → 渡った先で右を向いて待つ → 信号が青で進む' : t.kind === 'check' ? t.why : [t.name, adv.text && adv.text + 'へ', t.stop && '一時停止', soon].filter(Boolean).join('｜')].filter(Boolean).join('｜'));
  // 下の絵: 次の交差点（目的地）まで500mより遠いあいだは出さずに地図だけ。500m以内で交差点が近づいてくる絵
  setFar(d > 500);
  if (d > 500) { /* 地図だけ */ }
  else if (goal) scene({ road, goalAt: d, goal: t.type === 5 ? 'right' : 'left', stopAt });
  else if (stopAt != null) scene({ road, stopAt });
  else scene(o);
  if (stopAt != null && stopAt <= 80 && !n.said.has('stop:' + sx.pos)) { n.said.add('stop:' + sx.pos); say('まもなく一時停止です。'); }
  const step = d <= 60 ? 60 : d <= 300 ? 300 : 0;   // 同じ距離の案内は1回だけ
  if (step && !n.said.has(i + ':' + step)) { n.said.add(i + ':' + step); if (step === 60) n.said.add(i + ':300'); say(G.speech(t, d, step === 300 ? adv.text : '') + (soon && soon + 'です。')); }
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
  map = MapView.create($('map'), {
    style: store.get('mapstyle', 'vector'), onClick: mapMenu, onRoute: r => { if (!nav) choose(r, true); },
    onStyleFail: name => msg(`「${name}」の地図が読み込めなかったので、標準の地図にしました。`, true),
    attribution: '経路 © <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> / FOSSGIS｜<a href="https://www.openstreetmap.org/fixthemap" target="_blank">地図の誤りを報告</a>'
  });
  layer = map.group(); pins = map.group(); drawPins();
  const ms = $('mapstyle');
  for (const [k, v] of Object.entries(MapView.STYLES)) { const op = el('option', v.name); op.value = k; ms.append(op); }
  ms.value = map.style; ms.onchange = () => { store.set('mapstyle', ms.value); map.setStyle(ms.value); };
  $('compass').onclick = () => { hup = !hup; store.set('hup', hup); sizeMap(); if (meMark) follow(meMark.at(), null, 0); };
  window.addEventListener('resize', () => { if (nav) sizeMap(); });
  $('server').value = store.get('server', DEFAULT_SERVER); $('server').onchange = () => store.set('server', server());
  for (const k of ['gkey', 'ykey', 'aikey', 'mbkey']) { $(k).value = store.get(k, ''); $(k).onchange = () => store.set(k, $(k).value.trim()); }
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
