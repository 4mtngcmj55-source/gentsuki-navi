// 地図の表示（MapLibre GL）。地理院地図Vector などのベクトル地図で、文字がくっきり・回しても文字は正立。
// 座標はこのアプリのほかの部分と同じ [緯度, 経度] で受け取り、MapLibre には [経度, 緯度] で渡す。
// 読み込めない地図は、自動で国土地理院の画像の地図（標準）に切り替える。
(function (root) {
  'use strict';
  const GSI = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">国土地理院</a>';
  const raster = (name, ext = 'png', maxzoom = 18) => ({
    version: 8,
    sources: { base: { type: 'raster', tiles: [`https://cyberjapandata.gsi.go.jp/xyz/${name}/{z}/{x}/{y}.${ext}`], tileSize: 256, maxzoom, attribution: GSI } },
    layers: [{ id: 'base', type: 'raster', source: 'base' }]
  });
  const STYLES = {
    vector: { name: 'くっきり（地理院地図Vector）', url: 'https://gsi-cyberjapan.github.io/optimal_bvmap/style/std.json' },
    osm: { name: 'くっきり（OpenStreetMap・OpenFreeMap）', url: 'https://tiles.openfreemap.org/styles/liberty', ja: true },
    std: { name: '標準（画像）', style: raster('std') },
    pale: { name: '淡色（画像）', style: raster('pale') },
    photo: { name: '写真', style: raster('seamlessphoto', 'jpg') }
  };
  const ll = a => [a[1], a[0]];
  // Leaflet の範囲と同じ使い方ができる範囲
  function box(s, w, n, e) {
    return {
      getSouth: () => s, getWest: () => w, getNorth: () => n, getEast: () => e,
      getCenter: () => ({ lat: (s + n) / 2, lng: (w + e) / 2 }),
      contains: a => a[0] >= s && a[0] <= n && a[1] >= w && a[1] <= e
    };
  }

  function create(container, opt = {}) {
    const ml = root.maplibregl;
    // 地理院地図Vector は pmtiles:// の1つのファイルから地図を読む
    if (root.pmtiles && !root.__pmtiles) { root.__pmtiles = new root.pmtiles.Protocol(); ml.addProtocol('pmtiles', root.__pmtiles.tile); }
    let key = STYLES[opt.style] ? opt.style : 'vector', token = 0, styleDone = false, markerHit = 0, popup = null, tileOk = 0, tileErr = 0;
    const m = new ml.Map({
      container, style: STYLES.std.style, center: [137.5, 36.2], zoom: 5, maxPitch: 60,
      attributionControl: false, dragRotate: false, pitchWithRotate: false,
      localIdeographFontFamily: "'Hiragino Sans','BIZ UDPGothic','Yu Gothic UI','Noto Sans JP',sans-serif"
    });
    m.touchZoomRotate.disableRotation(); m.keyboard.disableRotation();
    m.addControl(new ml.AttributionControl({ compact: true, customAttribution: opt.attribution }));
    const zoomCtl = new ml.NavigationControl({ showCompass: false });
    m.addControl(zoomCtl, 'top-right');

    // ---- ルートの線（地図の見た目を変えても描き直す） ----
    let lines = { main: null, alts: [] };
    const fc = list => ({ type: 'FeatureCollection', features: list.map((s, i) => ({ type: 'Feature', properties: { i }, geometry: { type: 'LineString', coordinates: s.map(ll) } })) });
    function addLines() {
      if (!m.getSource('r-alt')) {
        m.addSource('r-alt', { type: 'geojson', data: fc([]) });
        m.addSource('r-main', { type: 'geojson', data: fc([]) });
        const round = { 'line-join': 'round', 'line-cap': 'round' };
        m.addLayer({ id: 'r-alt', type: 'line', source: 'r-alt', layout: round, paint: { 'line-color': '#8794a8', 'line-width': 6, 'line-opacity': .85 } });
        m.addLayer({ id: 'r-alt-hit', type: 'line', source: 'r-alt', layout: round, paint: { 'line-color': '#000', 'line-width': 22, 'line-opacity': 0 } });
        m.addLayer({ id: 'r-main-case', type: 'line', source: 'r-main', layout: round, paint: { 'line-color': '#ffffff', 'line-width': 12 } });
        m.addLayer({ id: 'r-main', type: 'line', source: 'r-main', layout: round, paint: { 'line-color': '#1257c7', 'line-width': 7 } });
      }
      m.getSource('r-alt').setData(fc(lines.alts.map(a => a.shape)));
      m.getSource('r-main').setData(fc(lines.main ? [lines.main] : []));
    }
    // 出典は小さな ⓘ にたたむ（押すと開く）。小さい地図をふさがないように
    const collapse = () => setTimeout(() => { const a = container.querySelector('.maplibregl-ctrl-attrib'); if (a) a.classList.remove('maplibregl-compact-show'); }, 0);
    // OpenStreetMap の地図は日本語の名前を先に出す
    function japanese() {
      for (const l of m.getStyle().layers || [])
        if (l.type === 'symbol' && l.layout && l.layout['text-field']) m.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:ja'], ['get', 'name'], ['get', 'name:latin']]);
    }
    function setStyle(k) {
      if (!STYLES[k]) k = 'std';
      key = k; styleDone = false; tileOk = 0; tileErr = 0;
      const my = ++token, s = STYLES[k];
      const fail = force => {
        if (my !== token || (styleDone && !force)) return;
        if (k !== 'std') { setStyle('std'); if (opt.onStyleFail) opt.onStyleFail(STYLES[k].name); }
      };
      m.once('style.load', () => { if (my !== token) return; styleDone = true; if (s.ja) try { japanese(); } catch { /* そのまま */ } addLines(); collapse(); });
      m.setStyle(s.url || s.style, { diff: false });
      setTimeout(fail, 12000);
      setTimeout(() => { if (my === token && styleDone && !tileOk) fail(true); }, 10000);   // 見た目は読めても地図の中身が1枚も来ない
      api.failStyle = fail;
    }
    m.on('error', e => {
      if (e && (e.sourceId || e.tile)) { if (++tileErr >= 8 && !tileOk && styleDone && api.failStyle) api.failStyle(true); return; }
      if (!styleDone && api.failStyle) api.failStyle();   // 見た目の設定ファイルが読めない
    });
    m.on('data', e => { if (e && e.tile && e.sourceId && !e.sourceId.startsWith('r-') && e.tile.state === 'loaded') tileOk++; });   // ルートの線は数えない
    m.on('click', e => {
      if (Date.now() - markerHit < 400) return;
      if (styleDone && m.getLayer('r-alt-hit')) {
        const f = m.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ['r-alt-hit'] })[0];
        if (f && lines.alts[f.properties.i] && opt.onRoute) return opt.onRoute(lines.alts[f.properties.i].route);
      }
      if (opt.onClick) opt.onClick([e.lngLat.lat, e.lngLat.lng]);
    });

    // ---- 印（DOM の印。地図を回しても傾けても文字はまっすぐ） ----
    function marker(at, html, o = {}) {
      const el = document.createElement('div');
      el.innerHTML = html; if (o.title) el.title = o.title; if (o.z) el.style.zIndex = o.z;
      if (o.onClick) { el.style.cursor = 'pointer'; el.addEventListener('click', e => { e.stopPropagation(); markerHit = Date.now(); o.onClick(); }); }
      const mk = new ml.Marker({ element: el, anchor: 'center', rotationAlignment: o.flat ? 'map' : 'viewport', pitchAlignment: o.flat ? 'map' : 'viewport' }).setLngLat(ll(at)).addTo(m);
      return { set: a => mk.setLngLat(ll(a)), rotate: d => mk.setRotation(d), at: () => { const p = mk.getLngLat(); return [p.lat, p.lng]; }, remove: () => mk.remove() };
    }
    function group() {
      const list = [];
      return { add(at, html, o) { const k = marker(at, html, o); list.push(k); return k; }, clear() { list.splice(0).forEach(k => k.remove()); } };
    }

    const api = {
      STYLES, get style() { return key; }, setStyle, marker, group, box, raw: m,
      routes(main, alts = []) { lines = { main: main || null, alts }; if (styleDone) addLines(); },
      view(at, zoom) { m.jumpTo({ center: ll(at), zoom: zoom ?? m.getZoom() }); },
      fit(points, maxZoom = 16) {
        if (!points.length) return;
        let s = 90, w = 180, n = -90, e = -180;
        for (const p of points) { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); }
        m.fitBounds([[w, s], [e, n]], { padding: 40, maxZoom, duration: 400 });
      },
      center() { const c = m.getCenter(); return [c.lat, c.lng]; },
      bounds() { const b = m.getBounds(); return box(b.getSouth(), b.getWest(), b.getNorth(), b.getEast()); },
      zoom: () => m.getZoom(),
      // 押した場所のメニュー。地図が小さくても見えるよう、押した場所を下の方へずらしてから上に出す
      popup(at, node) {
        api.closePopup();
        const c = m.getContainer(), p = m.project(ll(at));
        m.panBy([p.x - c.clientWidth / 2, p.y - c.clientHeight * .82], { duration: 200 });
        popup = new ml.Popup({ closeButton: false, maxWidth: '240px', anchor: 'bottom', offset: 8 }).setLngLat(ll(at)).setDOMContent(node).addTo(m);
      },
      closePopup() { if (popup) { popup.remove(); popup = null; } },
      // 案内中: 地図が自分についてくる。bearing: 画面の上にする向き、ahead: 自分を画面の下へずらす量（画面の高さに対する割合）
      follow(at, bearing, pitch, ahead, ms = 450) {
        const h = m.getContainer().clientHeight;
        m.easeTo({ center: ll(at), zoom: 16.3, bearing, pitch, padding: { top: Math.round(h * ahead * 2), bottom: 0, left: 0, right: 0 }, duration: ms, easing: t => t });
      },
      interactive(on) {
        for (const h of ['dragPan', 'scrollZoom', 'boxZoom', 'doubleClickZoom', 'touchZoomRotate', 'keyboard']) m[h][on ? 'enable' : 'disable']();
        if (on) { m.touchZoomRotate.disableRotation(); m.keyboard.disableRotation(); m.easeTo({ bearing: 0, pitch: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 0 }); }
        container.classList.toggle('locked', !on);
        collapse();
      },
      resize: () => m.resize()
    };
    setStyle(key);
    return api;
  }
  root.MapView = { create, STYLES };
})(this);
