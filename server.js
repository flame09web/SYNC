// SYNC: local server.  Run:  npm install && npm start
const express = require('express'), http = require('http'), os = require('os'), path = require('path');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 3000;
const app = express();
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);

/* ---------------- song search (YouTube) ---------------- */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const sec = ms => (ms ? Math.round(ms / 1000) : null);
const decode = s => String(s).replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
async function getJSON(url, opt) {
  const r = await fetch(url, opt);
  if (!r.ok) throw new Error(new URL(url).hostname + ' answered ' + r.status);
  return r.json();
}

// YouTube: official API if YOUTUBE_API_KEY is set, otherwise read the public results page
const isoSec = s => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(s || ''); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : null; };
const clock = s => (s ? s.split(':').reduce((a, x) => a * 60 + Number(x), 0) : null);
async function searchYouTube(q) {
  const key = process.env.YOUTUBE_API_KEY;
  if (key) {
    const s = await getJSON('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams({ part: 'snippet', type: 'video', maxResults: 8, q, key }));
    const v = await getJSON('https://www.googleapis.com/youtube/v3/videos?' + new URLSearchParams({ part: 'contentDetails', id: s.items.map(i => i.id.videoId).join(','), key }));
    const dur = Object.fromEntries(v.items.map(i => [i.id, isoSec(i.contentDetails.duration)]));
    return s.items.map(i => ({
      platform: 'youtube', title: decode(i.snippet.title), artist: decode(i.snippet.channelTitle),
      url: 'https://www.youtube.com/watch?v=' + i.id.videoId, durSec: dur[i.id.videoId] || null,
      thumb: 'https://i.ytimg.com/vi/' + i.id.videoId + '/mqdefault.jpg'
    }));
  }
  const r = await fetch('https://www.youtube.com/results?' + new URLSearchParams({ search_query: q, sp: 'EgIQAQ==' }), {
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' }
  });
  const m = /var ytInitialData = (\{.+?\});<\/script>/s.exec(await r.text());
  if (!m) throw new Error('YouTube changed its page. Set YOUTUBE_API_KEY (see README).');
  const out = [];
  (function walk(o) {
    if (!o || typeof o !== 'object' || out.length >= 8) return;
    if (o.videoRenderer && o.videoRenderer.videoId) {
      const v = o.videoRenderer;
      out.push({
        platform: 'youtube', title: (v.title.runs || [{}])[0].text || 'YouTube video',
        artist: ((v.ownerText || {}).runs || [{}])[0].text || '',
        url: 'https://www.youtube.com/watch?v=' + v.videoId,
        durSec: clock((v.lengthText || {}).simpleText), thumb: 'https://i.ytimg.com/vi/' + v.videoId + '/mqdefault.jpg'
      });
      return;
    }
    for (const k in o) walk(o[k]);
  })(JSON.parse(m[1]));
  return out;
}

const SOURCES = { youtube: searchYouTube };
app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100), fn = SOURCES[req.query.src];
  if (!q || !fn) return res.status(400).json({ error: 'Bad search' });
  try { res.json({ results: await fn(q) }); }
  catch (e) { console.error('search:', e.message); res.status(502).json({ error: e.message }); }
});

function lanUrls() {
  const skip = /vethernet|virtualbox|vmware|vbox|docker|wsl|hyper-v|loopback|tailscale|zerotier|utun|veth|br-/i;
  const rank = a => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : 9);
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces()))
    for (const i of list || [])
      if ((i.family === 'IPv4' || i.family === 4) && !i.internal && !i.address.startsWith('169.254.') && !skip.test(name)) out.push(i.address);
  return out.sort((a, b) => rank(a) - rank(b)).map(a => 'http://' + a + ':' + PORT);
}
let QR = null; try { QR = require('qrcode'); } catch (e) { console.log('QR codes need:  npm install'); }
app.get('/api/qr', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 300);
  if (!QR) return res.status(501).end();
  if (!/^https?:\/\//.test(text)) return res.status(400).end();
  try { res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(await QR.toString(text, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#0b1a1f', light: '#ffffff' } })); }
  catch (e) { res.status(500).end(); }
});
const META = new Map();
app.get('/api/meta', async (req, res) => {
  const id = String(req.query.id || '');
  if (!/^[\w-]{6,15}$/.test(id)) return res.status(400).json({ error: 'bad id' });
  if (META.has(id)) return res.json(META.get(id));
  try {
    let out; const key = process.env.YOUTUBE_API_KEY;
    if (key) {
      const j = await getJSON('https://www.googleapis.com/youtube/v3/videos?' + new URLSearchParams({ part: 'snippet', id, key }));
      const sn = ((j.items || [])[0] || {}).snippet || {};
      out = { author: sn.channelTitle || '', keywords: (sn.tags || []).slice(0, 25), desc: (sn.description || '').slice(0, 400) };
    } else {
      const r = await fetch('https://www.youtube.com/watch?v=' + id, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' } });
      const m = /ytInitialPlayerResponse\s*=\s*(\{.+?\})\s*;\s*(?:var\s|<\/script>)/s.exec(await r.text());
      if (!m) throw new Error('no data');
      const vd = JSON.parse(m[1]).videoDetails || {};
      out = { author: vd.author || '', keywords: (vd.keywords || []).slice(0, 25), desc: (vd.shortDescription || '').slice(0, 400) };
    }
    META.set(id, out); res.json(out);
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.get('/api/time', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ t: Date.now() }); });
app.get('/api/info', (req, res) => res.json({ urls: lanUrls() }));

/* ---------------- tiny realtime store + rooms (replaces the cloud db/room) ---------------- */
const docs = new Map();      // 'rooms/abc123/queue/xyz' -> object
const chans = new Map();     // channel name -> Map(peerId -> {ws, uid, presence, at})
let peerSeq = 0;
const DOC_OK = /^rooms\/[a-z0-9]{4,12}(\/(queue|state)\/[\w-]{1,40})?$/;
const COL_OK = /^rooms\/[a-z0-9]{4,12}\/queue$/;
const CH_OK = /^lounge-[a-z0-9]{4,12}$/;
const parent = p => p.slice(0, p.lastIndexOf('/'));
const listCol = c => [...docs].filter(([p]) => parent(p) === c).map(([p, d]) => [p.slice(c.length + 1), d]);
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
const merge = (a, b) => { for (const k of Object.keys(b)) a[k] = isObj(b[k]) ? merge(isObj(a[k]) ? a[k] : {}, b[k]) : b[k]; return a; };
const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
function snapshotFor(s) { return s.kind === 'doc' ? (docs.get(s.path) ?? null) : listCol(s.path); }
function notify(p) {
  for (const ws of wss.clients) for (const [id, s] of ws.subs) {
    if ((s.kind === 'doc' && s.path === p) || (s.kind === 'col' && s.path === parent(p))) send(ws, { sub: id, data: snapshotFor(s) });
  }
}
function peersOf(name) {
  return [...(chans.get(name) || [])].map(([peer, c]) => ({ peer, kind: 'viewer', presence: c.presence, by: c.uid, updatedAt: c.at }));
}
function broadcastPeers(name) {
  const peers = peersOf(name);
  for (const c of (chans.get(name) || new Map()).values()) send(c.ws, { ch: name, type: 'peers', peers });
}
function leaveChannel(ws, name) {
  const peer = ws.joined.get(name); if (!peer) return;
  ws.joined.delete(name);
  const ch = chans.get(name); if (!ch) return;
  ch.delete(peer); if (!ch.size) chans.delete(name); else broadcastPeers(name);
}

wss.on('connection', ws => {
  ws.subs = new Map(); ws.joined = new Map();
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const ok = d => m.rid && send(ws, { rid: m.rid, data: d === undefined ? null : d });
    const no = e => m.rid && send(ws, { rid: m.rid, err: e });
    try {
      switch (m.op) {
        case 'get': if (!DOC_OK.test(m.path)) return no('bad path'); ok(docs.get(m.path) ?? null); break;
        case 'list': if (!COL_OK.test(m.path)) return no('bad path'); ok(listCol(m.path)); break;
        case 'set': if (!DOC_OK.test(m.path) || !isObj(m.data)) return no('bad write'); docs.set(m.path, m.data); notify(m.path); ok(); break;
        case 'update': {
          if (!DOC_OK.test(m.path) || !isObj(m.data)) return no('bad write');
          const cur = docs.get(m.path); if (!cur) return no('not found');
          merge(cur, m.data); notify(m.path); ok(); break;
        }
        case 'delete': {
          if (!DOC_OK.test(m.path)) return no('bad path');
          docs.delete(m.path); notify(m.path);
          if (/^rooms\/[a-z0-9]+$/.test(m.path)) for (const p of [...docs.keys()]) if (p.startsWith(m.path + '/')) { docs.delete(p); notify(p); }
          ok(); break;
        }
        case 'sub': {
          const good = m.kind === 'doc' ? DOC_OK.test(m.path) : m.kind === 'col' && COL_OK.test(m.path);
          if (!good || typeof m.id !== 'string' || ws.subs.size > 40) return;
          const s = { kind: m.kind, path: m.path }; ws.subs.set(m.id, s);
          send(ws, { sub: m.id, data: snapshotFor(s) }); break;
        }
        case 'unsub': ws.subs.delete(m.id); break;
        case 'join': {
          if (!CH_OK.test(m.ch) || typeof m.uid !== 'string') return no('bad channel');
          leaveChannel(ws, m.ch);
          const peer = 'p' + (++peerSeq);
          if (!chans.has(m.ch)) chans.set(m.ch, new Map());
          chans.get(m.ch).set(peer, { ws, uid: m.uid.slice(0, 40), presence: null, at: Date.now() });
          ws.joined.set(m.ch, peer); ok({ peer }); broadcastPeers(m.ch); break;
        }
        case 'presence': {
          const c = chans.get(m.ch) && chans.get(m.ch).get(ws.joined.get(m.ch));
          if (c && isObj(m.data)) { c.presence = m.data; c.at = Date.now(); broadcastPeers(m.ch); } break;
        }
        case 'emit': {
          const peer = ws.joined.get(m.ch), me = peer && chans.get(m.ch).get(peer);
          if (!me || !['chat', 'react'].includes(m.event)) return no('not in room');
          for (const c of chans.get(m.ch).values()) send(c.ws, { ch: m.ch, type: 'msg', event: m.event, data: m.data, by: me.uid, peer });
          ok(); break;
        }
        case 'leave': leaveChannel(ws, m.ch); ok(); break;
      }
    } catch (e) { no('server error'); }
  });
  ws.on('close', () => { for (const name of [...ws.joined.keys()]) leaveChannel(ws, name); });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\nSYNC is running');
  console.log('  On this computer:  http://localhost:' + PORT);
  lanUrls().forEach(u => console.log('  Friends on your Wi-Fi: ' + u));
  console.log('');
});
