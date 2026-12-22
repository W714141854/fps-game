// Simple multiplayer FPS prototype: Node.js + ws, server-authoritative hits.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const indexHtml = fs.readFileSync(path.join(__dirname, 'index.html'));

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(indexHtml);
  } else if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }
});

// Shared map: axis-aligned cover boxes {x,z,w,d,h} (center x/z, width, depth, height)
const BOXES = [
  { x: 0, z: 0, w: 4, d: 4, h: 2.2 },
  { x: -12, z: -10, w: 6, d: 2, h: 1.6 },
  { x: 12, z: 10, w: 6, d: 2, h: 1.6 },
  { x: -14, z: 12, w: 2, d: 6, h: 1.6 },
  { x: 14, z: -12, w: 2, d: 6, h: 1.6 },
  { x: -6, z: 18, w: 3, d: 3, h: 3 },
  { x: 6, z: -18, w: 3, d: 3, h: 3 },
  { x: -20, z: 0, w: 3, d: 3, h: 2 },
  { x: 20, z: 0, w: 3, d: 3, h: 2 },
];
const ARENA = 28; // half-size of playable square
const SPAWNS = [
  [-24, -24], [24, 24], [-24, 24], [24, -24],
  [0, -24], [0, 24], [-24, 0], [24, 0],
];
const MAX_HP = 100;
const DAMAGE = 34; // 3 hits to kill
const RESPAWN_MS = 3000;
const PLAYER_RADIUS = 0.55;
const PLAYER_HEIGHT = 1.8;

let nextId = 1;
const players = new Map(); // id -> player

function randomSpawn() {
  const [x, z] = SPAWNS[Math.floor(Math.random() * SPAWNS.length)];
  return { x: x + (Math.random() * 2 - 1), z: z + (Math.random() * 2 - 1) };
}

function publicPlayer(p) {
  return {
    id: p.id, name: p.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw,
    hp: p.hp, kills: p.kills, deaths: p.deaths, alive: p.alive, color: p.color,
  };
}

function broadcast(obj, exceptId) {
  const msg = JSON.stringify(obj);
  for (const p of players.values()) {
    if (p.id !== exceptId && p.ws.readyState === 1) p.ws.send(msg);
  }
}

function send(p, obj) {
  if (p.ws.readyState === 1) p.ws.send(JSON.stringify(obj));
}

// Ray vs AABB (slab method). Returns distance or Infinity.
function rayBox(o, d, b) {
  const min = { x: b.x - b.w / 2, y: 0, z: b.z - b.d / 2 };
  const max = { x: b.x + b.w / 2, y: b.h, z: b.z + b.d / 2 };
  let tmin = 0, tmax = Infinity;
  for (const axis of ['x', 'y', 'z']) {
    if (Math.abs(d[axis]) < 1e-8) {
      if (o[axis] < min[axis] || o[axis] > max[axis]) return Infinity;
    } else {
      let t1 = (min[axis] - o[axis]) / d[axis];
      let t2 = (max[axis] - o[axis]) / d[axis];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return Infinity;
    }
  }
  return tmin;
}

// Ray vs vertical capsule approximated as cylinder + sphere caps via segment distance.
// Returns distance along ray to closest approach if within radius, else Infinity.
function rayPlayer(o, d, p) {
  // Closest point between ray and vertical segment (p.x, 0..PLAYER_HEIGHT, p.z)
  // Sample-free approach: project onto XZ for horizontal distance, check Y overlap.
  const dx = p.x - o.x, dz = p.z - o.z;
  const t = dx * d.x + dz * d.z; // distance along ray (XZ projection, d is normalized)
  if (t < 0) return Infinity;
  const px = o.x + d.x * t, pz = o.z + d.z * t, py = o.y + d.y * t;
  const horiz = Math.hypot(p.x - px, p.z - pz);
  if (horiz > PLAYER_RADIUS) return Infinity;
  if (py < -0.2 || py > PLAYER_HEIGHT + 0.2) return Infinity;
  return t;
}

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const id = nextId++;
  const spawn = randomSpawn();
  const player = {
    id, ws,
    name: 'Player' + id,
    x: spawn.x, y: 0, z: spawn.z, yaw: 0,
    hp: MAX_HP, kills: 0, deaths: 0, alive: true,
    color: Math.floor(Math.random() * 0xffffff),
    lastShot: 0,
  };
  players.set(id, player);

  send(player, {
    type: 'welcome', id,
    boxes: BOXES, arena: ARENA,
    players: [...players.values()].map(publicPlayer),
  });
  broadcast({ type: 'join', player: publicPlayer(player) }, id);
  console.log(`join #${id} (${players.size} online)`);

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'name' && typeof msg.name === 'string') {
      player.name = msg.name.slice(0, 16) || player.name;
      broadcast({ type: 'join', player: publicPlayer(player) });
    } else if (msg.type === 'move' && player.alive) {
      // Trust client position (prototype), but clamp to arena.
      if ([msg.x, msg.y, msg.z, msg.yaw].every(Number.isFinite)) {
        player.x = Math.max(-ARENA, Math.min(ARENA, msg.x));
        player.y = Math.max(0, Math.min(6, msg.y));
        player.z = Math.max(-ARENA, Math.min(ARENA, msg.z));
        player.yaw = msg.yaw;
      }
    } else if (msg.type === 'shoot' && player.alive) {
      const now = Date.now();
      if (now - player.lastShot < 150) return; // fire-rate limit
      player.lastShot = now;
      const d = msg.dir;
      if (!d || ![d.x, d.y, d.z].every(Number.isFinite)) return;
      const len = Math.hypot(d.x, d.y, d.z) || 1;
      const dir = { x: d.x / len, y: d.y / len, z: d.z / len };
      const origin = { x: player.x, y: player.y + 1.62, z: player.z };

      // Nearest wall
      let wallDist = Infinity;
      for (const b of BOXES) wallDist = Math.min(wallDist, rayBox(origin, dir, b));

      // Nearest player in front of the wall
      let victim = null, victimDist = Infinity;
      for (const other of players.values()) {
        if (other.id === id || !other.alive) continue;
        const t = rayPlayer(origin, dir, other);
        if (t < victimDist && t < wallDist) { victim = other; victimDist = t; }
      }

      const endDist = victim ? victimDist : Math.min(wallDist, 80);
      broadcast({
        type: 'shot', id,
        from: origin,
        to: { x: origin.x + dir.x * endDist, y: origin.y + dir.y * endDist, z: origin.z + dir.z * endDist },
      });

      if (victim) {
        victim.hp -= DAMAGE;
        send(player, { type: 'hit', victimId: victim.id, hp: Math.max(0, victim.hp) });
        if (victim.hp <= 0) {
          victim.alive = false;
          victim.deaths++;
          player.kills++;
          broadcast({
            type: 'kill', killerId: id, killerName: player.name,
            victimId: victim.id, victimName: victim.name,
            kills: player.kills, deaths: victim.deaths,
          });
          setTimeout(() => {
            if (!players.has(victim.id)) return;
            const s = randomSpawn();
            victim.x = s.x; victim.z = s.z; victim.y = 0;
            victim.hp = MAX_HP; victim.alive = true;
            broadcast({ type: 'respawn', player: publicPlayer(victim) });
          }, RESPAWN_MS);
        } else {
          broadcast({ type: 'hp', id: victim.id, hp: victim.hp });
        }
      }
    } else if (msg.type === 'chat' && typeof msg.text === 'string') {
      const text = msg.text.slice(0, 200).trim();
      if (text) broadcast({ type: 'chat', name: player.name, text });
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({ type: 'leave', id });
    console.log(`leave #${id} (${players.size} online)`);
  });
});

// Broadcast positions 20x/sec
setInterval(() => {
  if (players.size === 0) return;
  broadcast({ type: 'state', players: [...players.values()].map(publicPlayer) });
}, 50);

server.listen(PORT, () => {
  console.log(`FPS game listening on http://localhost:${PORT}`);
});
