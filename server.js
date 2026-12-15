// Head Ball Online - authoritative server + matchmaking
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 3000;
const W = 800, FL = 390, GY = 240, R = 28, BR = 14, WIN = 5;

const srv = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
});
const wss = new WebSocketServer({ server: srv, maxPayload: 512 });

let queue = [];
const rooms = new Set();

const mkP = i => ({ x: i ? 650 : 150, y: FL - R, vx: 0, vy: 0, f: i ? -1 : 1, k: 0 });
const send = (c, o) => { if (c.readyState === 1) c.send(JSON.stringify(o)); };

function startRoom(a, b) {
  const room = {
    c: [a, b], p: [mkP(0), mkP(1)], ball: { x: 400, y: 180, vx: 0, vy: 0 },
    score: [0, 0], goals: 0, cd: 0, over: 0, winner: -1
  };
  a.room = b.room = room; a.side = 0; b.side = 1;
  room.c.forEach(c => { c.inp = { l: 0, r: 0, u: 0, s: 0 }; });
  const same = a.team === b.team;
  room.c.forEach((c, i) => send(c, { t: 'm', side: i, teams: [a.team, b.team], swap: same }));
  rooms.add(room);
}

function resetBall(room) {
  Object.assign(room.ball, { x: 400, y: 180, vx: 0, vy: 0 });
  room.p[0] = mkP(0); room.p[1] = mkP(1);
}

function tick(room) {
  if (room.over) {
    if (--room.over === 0) { endRoom(room, false); }
    return;
  }
  room.p.forEach((p, i) => {
    const k = room.c[i].inp;
    const dir = k.r - k.l;
    p.vx = dir * 5.2; if (dir) p.f = dir;
    if (k.u && p.y >= FL - R - 1) p.vy = -12.5;
    p.vy += .6; p.y += p.vy; if (p.y >= FL - R) { p.y = FL - R; p.vy = 0; }
    p.x = Math.max(R, Math.min(W - R, p.x + p.vx));
    if (k.s && p.k <= 0) p.k = 14;
    if (p.k > 0) p.k--;
  });
  const b = room.ball;
  b.vy += .42; b.x += b.vx; b.y += b.vy; b.vx *= .996;
  if (b.y > FL - BR) { b.y = FL - BR; b.vy *= -.72; b.vx *= .97; if (Math.abs(b.vy) < 1) b.vy = 0; }
  if (b.y < BR) { b.y = BR; b.vy *= -.7; }
  if (b.y < GY && b.x < BR) { b.x = BR; b.vx *= -.8; }
  if (b.y < GY && b.x > W - BR) { b.x = W - BR; b.vx *= -.8; }
  for (const gx of [0, W]) if (Math.abs(b.x - gx) < 60 && Math.abs(b.y - GY) < BR && b.vy > 0) { b.y = GY - BR; b.vy *= -.7; }
  if (b.y >= GY && (b.x < -BR || b.x > W + BR)) {
    const s = b.x < 0 ? 1 : 0;
    room.score[s]++; room.goals++;
    if (room.score[s] >= WIN) { room.winner = s; room.over = 180; }
    resetBall(room);
  }
  if (room.cd > 0) room.cd--;
  room.p.forEach(p => {
    const dx = b.x - p.x, dy = b.y - p.y, d = Math.hypot(dx, dy) || 1;
    if (d < R + BR) {
      const nx = dx / d, ny = dy / d;
      b.x = p.x + nx * (R + BR); b.y = p.y + ny * (R + BR);
      const vr = (b.vx - p.vx) * nx + (b.vy - p.vy) * ny;
      if (vr < 0) { b.vx -= 1.9 * vr * nx; b.vy -= 1.9 * vr * ny; }
    }
    if (p.k >= 10 && !room.cd && Math.hypot(b.x - (p.x + p.f * 36), b.y - (p.y + 22)) < 34) {
      b.vx = p.f * 13; b.vy = -9; room.cd = 15;
    }
  });
  b.vx = Math.max(-18, Math.min(18, b.vx));
  const msg = {
    t: 's', p: room.p.map(p => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10, p.f, p.k]),
    b: [Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10], s: room.score, g: room.goals, w: room.winner
  };
  room.c.forEach(c => send(c, msg));
}

function endRoom(room, notify) {
  rooms.delete(room);
  room.c.forEach(c => { if (c.room === room) { c.room = null; if (notify) send(c, { t: 'left' }); else send(c, { t: 'end' }); } });
}

setInterval(() => rooms.forEach(tick), 1000 / 60);

wss.on('connection', ws => {
  ws.alive = true; ws.room = null;
  ws.on('pong', () => ws.alive = true);
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'join' && !ws.room && !queue.includes(ws)) {
      ws.team = Math.max(0, Math.min(99, m.team | 0));
      queue = queue.filter(c => c.readyState === 1);
      if (queue.length) startRoom(queue.shift(), ws); else queue.push(ws);
    } else if (m.t === 'in' && ws.room) {
      ws.inp = { l: m.l ? 1 : 0, r: m.r ? 1 : 0, u: m.u ? 1 : 0, s: m.s ? 1 : 0 };
    } else if (m.t === 'cancel') queue = queue.filter(c => c !== ws);
  });
  ws.on('close', () => {
    queue = queue.filter(c => c !== ws);
    if (ws.room) endRoom(ws.room, true);
  });
});
setInterval(() => wss.clients.forEach(c => { if (!c.alive) return c.terminate(); c.alive = false; c.ping(); }), 30000);

srv.listen(PORT, () => console.log('Head Ball running on port ' + PORT));
