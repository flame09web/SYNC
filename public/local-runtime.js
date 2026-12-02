/* Stand-in for the db / room / user capabilities the page was written against.
   Same API, but backed by server.js over a WebSocket. */
(function () {
  'use strict';
  const rand = () => Math.random().toString(36).slice(2, 10);
  let uid;
  try { uid = sessionStorage.getItem('lumen.uid'); if (!uid) { uid = 'u_' + rand() + Date.now().toString(36); sessionStorage.setItem('lumen.uid', uid); } }
  catch (e) { uid = 'u_' + rand(); }

  /* Phones and laptops rarely agree on the time. Playback is scheduled in wall-clock time, so every
     device adopts the server's clock (this is what makes sound start on other devices). */
  const realNow = Date.now.bind(Date); let skew = 0;
  Date.now = function () { return realNow() + skew; };
  const clockReady = (async function () {
    let best = null;
    for (let i = 0; i < 5; i++) {
      try {
        const a = realNow(), j = await (await fetch('/api/time', { cache: 'no-store' })).json(), b = realNow();
        if (!best || b - a < best.rtt) best = { rtt: b - a, off: j.t + (b - a) / 2 - b };
      } catch (e) {}
    }
    if (best) skew = best.off;
  })();

  let ws = null, up = false, rid = 0, queue = [];
  const pend = new Map(), subs = new Map(), chans = new Map(), conn = new Set();
  function send(m) { if (up) ws.send(JSON.stringify(m)); else queue.push(m); }
  function rpc(m) { return new Promise(function (res, rej) { m.rid = ++rid; pend.set(m.rid, { res: res, rej: rej }); send(m); }); }

  function open() {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.onopen = function () {
      up = true;
      subs.forEach(function (s, id) { send({ op: 'sub', id: id, kind: s.kind, path: s.path }); });
      chans.forEach(function (c) { c.rejoin().catch(function () {}); });
      queue.splice(0).forEach(send);
      conn.forEach(function (f) { f(true); });
    };
    ws.onclose = function () {
      up = false; queue = [];
      pend.forEach(function (p) { p.rej(new Error('offline')); }); pend.clear();
      conn.forEach(function (f) { f(false); });
      setTimeout(open, 1500);
    };
    ws.onmessage = function (e) {
      const m = JSON.parse(e.data);
      if (m.rid) { const p = pend.get(m.rid); if (!p) return; pend.delete(m.rid); if (m.err) p.rej(new Error(m.err)); else p.res(m.data); }
      else if (m.sub) { const s = subs.get(m.sub); if (s) s.cb(m.data); }
      else if (m.ch) { const c = chans.get(m.ch); if (c) c.recv(m); }
    };
  }

  /* ---- database ---- */
  let subN = 0;
  function subscribe(kind, path, cb) {
    const id = 's' + (++subN); subs.set(id, { kind: kind, path: path, cb: cb });
    if (up) send({ op: 'sub', id: id, kind: kind, path: path });
    return function () { subs.delete(id); if (up) send({ op: 'unsub', id: id }); };
  }
  const docSnap = function (path, d) { return { id: path.split('/').pop(), exists: d != null, data: function () { return d; } }; };
  const colSnap = function (rows) { return { docs: rows.map(function (r) { return { id: r[0], data: function () { return r[1]; } }; }) }; };
  const db = {
    doc: function (path) {
      return {
        get: function () { return rpc({ op: 'get', path: path }).then(function (d) { return docSnap(path, d); }); },
        set: function (data) { return rpc({ op: 'set', path: path, data: data }); },
        update: function (data) { return rpc({ op: 'update', path: path, data: data }); },
        delete: function () { return rpc({ op: 'delete', path: path }); },
        onSnapshot: function (cb) { return subscribe('doc', path, function (d) { cb(docSnap(path, d)); }); }
      };
    },
    collection: function (path) {
      return {
        doc: function (id) { return db.doc(path + '/' + (id || rand() + rand())); },
        get: function () { return rpc({ op: 'list', path: path }).then(colSnap); },
        onSnapshot: function (cb) { return subscribe('col', path, function (rows) { cb(colSnap(rows)); }); }
      };
    }
  };

  /* ---- live rooms ---- */
  function join(name) {
    const c = {
      name: name, peer: null, presence: null, peers: [], pcb: new Set(), ev: new Map(),
      rejoin: function () {
        return rpc({ op: 'join', ch: name, uid: uid }).then(function (r) {
          c.peer = r.peer; if (c.presence) send({ op: 'presence', ch: name, data: c.presence });
        });
      },
      recv: function (m) {
        if (m.type === 'peers') {
          const prev = c.peers, old = new Set(prev.map(function (p) { return p.peer; }));
          const ps = m.peers.map(function (p) { return Object.assign({ isMe: p.peer === c.peer }, p); });
          const now = new Set(ps.map(function (p) { return p.peer; }));
          c.peers = ps;
          const ch = { peers: ps, joined: ps.filter(function (p) { return !old.has(p.peer); }), left: prev.filter(function (p) { return !now.has(p.peer); }) };
          c.pcb.forEach(function (f) { f(ch); });
        } else if (m.type === 'msg') {
          const fs = c.ev.get(m.event);
          if (fs) fs.forEach(function (f) { f({ by: m.by, peer: m.peer, data: m.data, isMe: m.peer === c.peer }); });
        }
      }
    };
    chans.set(name, c);
    return c.rejoin().then(function () {
      return {
        presence: function (d) { c.presence = d; send({ op: 'presence', ch: name, data: d }); return Promise.resolve(); },
        onConnection: function (f) { conn.add(f); f(up); return function () { conn.delete(f); }; },
        onPeers: function (f) { c.pcb.add(f); if (c.peers.length) f({ peers: c.peers, joined: [], left: [] }); return function () { c.pcb.delete(f); }; },
        on: function (ev, f) {
          if (!c.ev.has(ev)) c.ev.set(ev, new Set()); c.ev.get(ev).add(f);
          return function () { c.ev.get(ev).delete(f); };
        },
        emit: function (ev, d) { return rpc({ op: 'emit', ch: name, event: ev, data: d }); },
        leave: function () { chans.delete(name); return rpc({ op: 'leave', ch: name }).catch(function () {}); }
      };
    }, function (e) { chans.delete(name); throw e; });
  }

  const user = { me: function () { return Promise.resolve({ id: uid, name: '' }); }, can: function () { return Promise.resolve(true); } };
  window.claude = { use: function (n) { return clockReady.then(function () { return ({ db: db, room: { join: join }, user: user })[n] || null; }); } };
  open();
})();
