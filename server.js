// このパソコンの中だけで原付ナビを開くための小さなサーバー（外からは見えません）
const http = require('http'), fs = require('fs'), path = require('path'), { exec } = require('child_process');
const PORT = 8791, HOME = `http://localhost:${PORT}/`;
const PAGES = { '/': 'index.html', '/app.js': 'app.js', '/logic.js': 'logic.js', '/scene.js': 'scene.js', '/mapview.js': 'mapview.js', '/sw.js': 'sw.js', '/manifest.webmanifest': 'manifest.webmanifest' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const open = () => { if (!process.argv.includes('--no-open')) exec(`start "" "${HOME}"`); };
http.createServer((req, res) => {
  const p = req.url.split('?')[0], file = PAGES[p] || (/^\/(lib\/maplibre\/|lib\/pmtiles\/|icons\/)\w[\w.-]*$/.test(p) ? p.slice(1) : null);
  const none = () => { res.writeHead(404); res.end(); };
  if (!file) return none();
  fs.readFile(path.join(__dirname, file), (e, data) => {
    if (e) return none();
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(data);
  });
}).on('error', e => { if (e.code === 'EADDRINUSE') open(); else throw e; })
  .listen(PORT, '127.0.0.1', () => { console.log('原付ナビ: ' + HOME + '  （この窓を閉じると終わります）'); open(); });
