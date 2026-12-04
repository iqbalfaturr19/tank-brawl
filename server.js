const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const os = require('os');
const path = require('path');
const QRCode = require('qrcode');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

// ============================================================================
// ARENA & GAME CONSTANTS
// ============================================================================

const ARENA_WIDTH = 1040;
const ARENA_HEIGHT = 640;
const COLS = 13;
const ROWS = 8;
const CELL_SIZE = 80;
const WALL_THICKNESS = 6;

const TANK_RADIUS = 16;
const TANK_SPEED = 150;
const TURN_SPEED = 8.5;

const BULLET_RADIUS = 4;
const BULLET_SPEED = 360;
const BULLET_DAMAGE = 25;
const FIRE_COOLDOWN = 0.45;
const RAPID_FIRE_COOLDOWN = 0.18;
const MAX_ACTIVE_BULLETS = 5;
const RAPID_MAX_BULLETS = 10;
const MAX_BULLET_BOUNCES = 5;
const BULLET_LIFETIME = 6.0;
const SELF_HIT_GRACE = 0.15;

const CRATE_RADIUS = 16;
const CRATE_SPAWN_INTERVAL = 7.0;
const MAX_CRATES = 3;

const LASER_CHARGE_TIME = 0.3;
const LASER_MAX_LENGTH = 900;
const LASER_MAX_BOUNCES = 3;
const LASER_DAMAGE = 45;

const COLOR_PALETTE = [
  { name: 'Cyan', hex: '#00f5d4' },
  { name: 'Neon Pink', hex: '#ff2a85' },
  { name: 'Lime', hex: '#aacc00' },
  { name: 'Amber', hex: '#ffbe0b' },
  { name: 'Violet', hex: '#9b5de5' },
  { name: 'Coral', hex: '#ff6b6b' },
  { name: 'Sky', hex: '#3a86ff' },
  { name: 'Mint', hex: '#06d6a0' }
];

// ============================================================================
// GAME STATE
// ============================================================================

const players = new Map();
let hostSocketId = null;
let gameState = 'lobby'; // 'lobby' | 'playing' | 'round_over'

let mazeWalls = [];
let bullets = [];
let explosions = [];
let crates = [];
let laserBeams = [];
let crateSpawnTimer = 0;
let roundWinner = null;
let roundOverTimer = 0;

function assignAvailableColor() {
  const usedColors = new Set([...players.values()].map(p => p.color));
  for (const c of COLOR_PALETTE) {
    if (!usedColors.has(c.hex)) return c.hex;
  }
  return COLOR_PALETTE[0].hex;
}

function getLocalIP() {
  if (process.env.HOST_IP) return process.env.HOST_IP;

  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, list] of Object.entries(interfaces)) {
    for (const iface of list || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (iface.netmask === '255.255.255.255') continue;

      const isWifi = /wi-?fi|wlan|wireless/i.test(name);
      const isPrivateLan = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(iface.address);
      const priority = (isWifi ? 10 : 0) + (isPrivateLan ? 5 : 0);

      candidates.push({ address: iface.address, priority });
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0]?.address || '127.0.0.1';
}

function emitSfx(type) {
  if (hostSocketId) {
    io.to(hostSocketId).emit('game:sfx', { type });
  }
}

function emitPlayerStatus(p) {
  if (!p.isBot) {
    io.to(p.id).emit('player:status', {
      hp: p.hp,
      weapon: p.weapon,
      weaponAmmo: p.weaponAmmo,
      rapidTimer: p.rapidTimer
    });
  }
}

// ============================================================================
// PROCEDURAL MAZE & SPAWNING
// ============================================================================

function generateMaze() {
  const grid = [];
  for (let r = 0; r < ROWS; r++) {
    const row = [];
    for (let c = 0; c < COLS; c++) {
      row.push({ r, c, visited: false, walls: { top: true, right: true, bottom: true, left: true } });
    }
    grid.push(row);
  }

  const stack = [];
  const startCell = grid[0][0];
  startCell.visited = true;
  stack.push(startCell);

  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const neighbors = [];
    const { r, c } = current;

    const candidateDirs = [
      { dr: -1, dc: 0, wall: 'top', oppWall: 'bottom', nr: r - 1, nc: c },
      { dr: 0, dc: 1, wall: 'right', oppWall: 'left', nr: r, nc: c + 1 },
      { dr: 1, dc: 0, wall: 'bottom', oppWall: 'top', nr: r + 1, nc: c },
      { dr: 0, dc: -1, wall: 'left', oppWall: 'right', nr: r, nc: c - 1 }
    ];

    for (const d of candidateDirs) {
      if (d.nr >= 0 && d.nr < ROWS && d.nc >= 0 && d.nc < COLS) {
        if (!grid[d.nr][d.nc].visited) neighbors.push(d);
      }
    }

    if (neighbors.length > 0) {
      const nextDir = neighbors[Math.floor(Math.random() * neighbors.length)];
      const nextCell = grid[nextDir.nr][nextDir.nc];
      current.walls[nextDir.wall] = false;
      nextCell.walls[nextDir.oppWall] = false;
      nextCell.visited = true;
      stack.push(nextCell);
    } else {
      stack.pop();
    }
  }

  const interiorWalls = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (r > 0 && grid[r][c].walls.top) interiorWalls.push({ r, c, wall: 'top' });
      if (c < COLS - 1 && grid[r][c].walls.right) interiorWalls.push({ r, c, wall: 'right' });
    }
  }

  const removeCount = Math.floor(interiorWalls.length * 0.20);
  for (let i = 0; i < removeCount; i++) {
    if (interiorWalls.length === 0) break;
    const index = Math.floor(Math.random() * interiorWalls.length);
    const iw = interiorWalls.splice(index, 1)[0];
    const cell = grid[iw.r][iw.c];
    if (iw.wall === 'top') {
      cell.walls.top = false;
      grid[iw.r - 1][iw.c].walls.bottom = false;
    } else if (iw.wall === 'right') {
      cell.walls.right = false;
      grid[iw.r][iw.c + 1].walls.left = false;
    }
  }

  const segments = [];
  const halfT = WALL_THICKNESS / 2;

  segments.push({ x1: 0, y1: 0, x2: ARENA_WIDTH, y2: 0, isHorizontal: true, minX: 0, maxX: ARENA_WIDTH, minY: -halfT, maxY: halfT });
  segments.push({ x1: 0, y1: ARENA_HEIGHT, x2: ARENA_WIDTH, y2: ARENA_HEIGHT, isHorizontal: true, minX: 0, maxX: ARENA_WIDTH, minY: ARENA_HEIGHT - halfT, maxY: ARENA_HEIGHT + halfT });
  segments.push({ x1: 0, y1: 0, x2: 0, y2: ARENA_HEIGHT, isHorizontal: false, minX: -halfT, maxX: halfT, minY: 0, maxY: ARENA_HEIGHT });
  segments.push({ x1: ARENA_WIDTH, y1: 0, x2: ARENA_WIDTH, y2: ARENA_HEIGHT, isHorizontal: false, minX: ARENA_WIDTH - halfT, maxX: ARENA_WIDTH + halfT, minY: 0, maxY: ARENA_HEIGHT });

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const cell = grid[r][c];
      const x = c * CELL_SIZE;
      const y = r * CELL_SIZE;

      if (r > 0 && cell.walls.top) {
        segments.push({ x1: x, y1: y, x2: x + CELL_SIZE, y2: y, isHorizontal: true, minX: x, maxX: x + CELL_SIZE, minY: y - halfT, maxY: y + halfT });
      }
      if (c > 0 && cell.walls.left) {
        segments.push({ x1: x, y1: y, x2: x, y2: y + CELL_SIZE, isHorizontal: false, minX: x - halfT, maxX: x + halfT, minY: y, maxY: y + CELL_SIZE });
      }
    }
  }

  mazeWalls = segments;
}

function spawnTanks(resetScores = false) {
  const playerArray = Array.from(players.values());
  const availableCells = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      availableCells.push({ r, c });
    }
  }

  for (let i = availableCells.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [availableCells[i], availableCells[j]] = [availableCells[j], availableCells[i]];
  }

  playerArray.forEach((p, index) => {
    const cell = availableCells[index % availableCells.length];
    p.x = cell.c * CELL_SIZE + CELL_SIZE / 2;
    p.y = cell.r * CELL_SIZE + CELL_SIZE / 2;
    p.angle = Math.random() * Math.PI * 2;
    p.turretAngle = p.angle;
    p.hp = 100;
    p.maxHp = 100;
    p.alive = true;
    p.score = resetScores ? 0 : (p.score || 0);
    p.fireCooldown = 0;
    p.recoilOffset = 0;
    p.weapon = 'normal';
    p.weaponAmmo = 0;
    p.rapidTimer = 0;
    p.laserChargeTimer = 0;
    p.laserAimAngle = p.angle;
    p.aiTimer = Math.random() * 0.25;
    emitPlayerStatus(p);
  });
}

function startNewRound(resetScores = false) {
  gameState = 'playing';
  roundWinner = null;
  roundOverTimer = 0;
  bullets = [];
  explosions = [];
  crates = [];
  laserBeams = [];
  crateSpawnTimer = 2.0; // First crate appears shortly after round starts
  generateMaze();
  spawnTanks(resetScores);
  io.emit('game:started', { gameState, mazeWalls });
}

function spawnCrate() {
  if (crates.length >= MAX_CRATES) return;

  const occupiedCells = new Set();
  for (const c of crates) {
    occupiedCells.add(`${Math.floor(c.y / CELL_SIZE)},${Math.floor(c.x / CELL_SIZE)}`);
  }
  for (const p of players.values()) {
    if (p.alive) {
      occupiedCells.add(`${Math.floor(p.y / CELL_SIZE)},${Math.floor(p.x / CELL_SIZE)}`);
    }
  }

  const freeCells = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!occupiedCells.has(`${r},${c}`)) {
        freeCells.push({ r, c });
      }
    }
  }

  if (freeCells.length === 0) return;

  const cell = freeCells[Math.floor(Math.random() * freeCells.length)];
  const types = ['laser', 'rapid', 'repair'];
  const type = types[Math.floor(Math.random() * types.length)];

  crates.push({
    id: `crate_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    x: cell.c * CELL_SIZE + CELL_SIZE / 2,
    y: cell.r * CELL_SIZE + CELL_SIZE / 2,
    type
  });
}

// ============================================================================
// GEOMETRY, PHYSICS & AI HELPERS
// ============================================================================

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function stepAngle(current, target, maxDelta) {
  const diff = normalizeAngle(target - current);
  if (Math.abs(diff) <= maxDelta) return target;
  return normalizeAngle(current + Math.sign(diff) * maxDelta);
}

function resolveCircleWallCollisions(entity, radius, walls) {
  for (let iter = 0; iter < 3; iter++) {
    for (const w of walls) {
      const cx = Math.max(w.minX, Math.min(entity.x, w.maxX));
      const cy = Math.max(w.minY, Math.min(entity.y, w.maxY));
      const dx = entity.x - cx;
      const dy = entity.y - cy;
      const distSq = dx * dx + dy * dy;

      if (distSq < radius * radius && distSq > 0) {
        const dist = Math.sqrt(distSq);
        const overlap = radius - dist;
        entity.x += (dx / dist) * overlap;
        entity.y += (dy / dist) * overlap;
      } else if (distSq === 0) {
        if (w.isHorizontal) {
          entity.y += (entity.y < (w.minY + w.maxY) / 2) ? -1 : 1;
        } else {
          entity.x += (entity.x < (w.minX + w.maxX) / 2) ? -1 : 1;
        }
      }
    }
  }
}

function circleIntersectsAnyWall(x, y, radius, walls) {
  for (const w of walls) {
    const cx = Math.max(w.minX, Math.min(x, w.maxX));
    const cy = Math.max(w.minY, Math.min(y, w.maxY));
    const dx = x - cx;
    const dy = y - cy;
    if (dx * dx + dy * dy < radius * radius) {
      return true;
    }
  }
  return false;
}

function raySegmentIntersect(ox, oy, dx, dy, x1, y1, x2, y2) {
  const v1x = ox - x1;
  const v1y = oy - y1;
  const v2x = x2 - x1;
  const v2y = y2 - y1;
  const v3x = -dy;
  const v3y = dx;

  const dot = v2x * v3x + v2y * v3y;
  if (Math.abs(dot) < 1e-8) return null;

  const t1 = (v2x * v1y - v2y * v1x) / dot;
  const t2 = (v1x * v3x + v1y * v3y) / dot;

  if (t1 >= 0 && t2 >= 0 && t2 <= 1) {
    return t1;
  }
  return null;
}

function segmentIntersectsCircle(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, ((cx - x1) * dx + (cy - y1) * dy) / lenSq));
  }
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const distSq = (cx - projX) * (cx - projX) + (cy - projY) * (cy - projY);
  return distSq <= r * r;
}

function hasLineOfSight(x1, y1, x2, y2, walls) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-5) return true;

  const ux = dx / dist;
  const uy = dy / dist;

  for (const w of walls) {
    const t = raySegmentIntersect(x1, y1, ux, uy, w.x1, w.y1, w.x2, w.y2);
    if (t !== null && t < dist) {
      return false;
    }
  }
  return true;
}

function getNextBfsWaypoint(startX, startY, targetX, targetY, walls) {
  const startC = Math.max(0, Math.min(COLS - 1, Math.floor(startX / CELL_SIZE)));
  const startR = Math.max(0, Math.min(ROWS - 1, Math.floor(startY / CELL_SIZE)));
  const targetC = Math.max(0, Math.min(COLS - 1, Math.floor(targetX / CELL_SIZE)));
  const targetR = Math.max(0, Math.min(ROWS - 1, Math.floor(targetY / CELL_SIZE)));

  if (startR === targetR && startC === targetC) {
    return { x: targetX, y: targetY };
  }

  const visited = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  const queue = [{ r: startR, c: startC, firstStep: null }];
  visited[startR][startC] = true;

  const dirs = [
    { dr: -1, dc: 0 },
    { dr: 1, dc: 0 },
    { dr: 0, dc: -1 },
    { dr: 0, dc: 1 }
  ];

  while (queue.length > 0) {
    const curr = queue.shift();
    const currX = curr.c * CELL_SIZE + CELL_SIZE / 2;
    const currY = curr.r * CELL_SIZE + CELL_SIZE / 2;

    for (const d of dirs) {
      const nr = curr.r + d.dr;
      const nc = curr.c + d.dc;
      if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || visited[nr][nc]) continue;

      const nextX = nc * CELL_SIZE + CELL_SIZE / 2;
      const nextY = nr * CELL_SIZE + CELL_SIZE / 2;

      if (!hasLineOfSight(currX, currY, nextX, nextY, walls)) continue;

      visited[nr][nc] = true;
      const step = curr.firstStep || { r: nr, c: nc };

      if (nr === targetR && nc === targetC) {
        return {
          x: step.c * CELL_SIZE + CELL_SIZE / 2,
          y: step.r * CELL_SIZE + CELL_SIZE / 2
        };
      }

      queue.push({ r: nr, c: nc, firstStep: step });
    }
  }

  return { x: targetX, y: targetY };
}

function updateBotAI(bot, dt) {
  bot.aiTimer -= dt;
  if (bot.aiTimer > 0) return;
  bot.aiTimer = 0.25;

  let target = null;
  let targetIsCrate = false;

  // Seek crates if injured or unbuffed
  if (crates.length > 0 && (bot.hp < 70 || (bot.weapon === 'normal' && bot.rapidTimer <= 0))) {
    let bestCrateDist = Infinity;
    for (const c of crates) {
      const d = Math.hypot(c.x - bot.x, c.y - bot.y);
      if (d < bestCrateDist) {
        bestCrateDist = d;
        target = c;
        targetIsCrate = true;
      }
    }
  }

  // Otherwise seek nearest alive enemy tank
  if (!target) {
    let bestEnemyDist = Infinity;
    for (const other of players.values()) {
      if (other.id === bot.id || !other.alive) continue;
      const d = Math.hypot(other.x - bot.x, other.y - bot.y);
      if (d < bestEnemyDist) {
        bestEnemyDist = d;
        target = other;
        targetIsCrate = false;
      }
    }
  }

  if (!target) {
    bot.input.throttle = 0;
    bot.input.firing = false;
    return;
  }

  const distToTarget = Math.hypot(target.x - bot.x, target.y - bot.y);
  const directSight = hasLineOfSight(bot.x, bot.y, target.x, target.y, mazeWalls);

  if (!targetIsCrate && directSight && distToTarget <= 440) {
    const desiredAngle = Math.atan2(target.y - bot.y, target.x - bot.x);
    bot.input.angle = desiredAngle;
    bot.input.throttle = 0.2;
    bot.input.firing = Math.abs(normalizeAngle(bot.turretAngle - desiredAngle)) < 0.22;
  } else {
    const waypoint = directSight
      ? { x: target.x, y: target.y }
      : getNextBfsWaypoint(bot.x, bot.y, target.x, target.y, mazeWalls);

    bot.input.angle = Math.atan2(waypoint.y - bot.y, waypoint.x - bot.x);
    bot.input.throttle = 0.95;
    bot.input.firing = false;
  }
}

function applyDamageToTank(tank, amount, impactX, impactY) {
  tank.hp = Math.max(0, tank.hp - amount);
  emitPlayerStatus(tank);

  if (!tank.isBot) {
    io.to(tank.id).emit('player:damaged', { hp: tank.hp });
  }

  if (tank.hp <= 0) {
    tank.alive = false;
    explosions.push({ x: tank.x, y: tank.y, radius: 36, color: tank.color, life: 0.4 });
    emitSfx('explosion');
  } else {
    explosions.push({ x: impactX, y: impactY, radius: 15, color: tank.color, life: 0.25 });
    emitSfx('hit');
  }
}

function fireLaserBeam(shooter) {
  let ox = shooter.x;
  let oy = shooter.y;
  let dx = Math.cos(shooter.laserAimAngle);
  let dy = Math.sin(shooter.laserAimAngle);
  let remainingDist = LASER_MAX_LENGTH;

  const segments = [];

  for (let bounce = 0; bounce <= LASER_MAX_BOUNCES; bounce++) {
    let closestT = Infinity;
    let hitWall = null;

    for (const w of mazeWalls) {
      const t = raySegmentIntersect(ox, oy, dx, dy, w.x1, w.y1, w.x2, w.y2);
      if (t !== null && t > 0.5 && t < closestT) {
        closestT = t;
        hitWall = w;
      }
    }

    if (hitWall && closestT <= remainingDist) {
      const ex = ox + dx * closestT;
      const ey = oy + dy * closestT;
      segments.push({ x1: ox, y1: oy, x2: ex, y2: ey });

      if (hitWall.isHorizontal) dy = -dy;
      else dx = -dx;

      ox = ex;
      oy = ey;
      remainingDist -= closestT;
    } else {
      const ex = ox + dx * remainingDist;
      const ey = oy + dy * remainingDist;
      segments.push({ x1: ox, y1: oy, x2: ex, y2: ey });
      break;
    }
  }

  // Hit detection along laser segments
  const hitTankIds = new Set();
  segments.forEach((seg, segIndex) => {
    for (const t of players.values()) {
      if (!t.alive || hitTankIds.has(t.id)) continue;
      if (t.id === shooter.id && segIndex === 0) continue; // Grace on initial segment

      if (segmentIntersectsCircle(seg.x1, seg.y1, seg.x2, seg.y2, t.x, t.y, TANK_RADIUS + 3)) {
        hitTankIds.add(t.id);
        applyDamageToTank(t, LASER_DAMAGE, t.x, t.y);
      }
    }
  });

  laserBeams.push({
    segments,
    color: shooter.color,
    life: 0.25
  });

  shooter.recoilOffset = 8;
  shooter.weaponAmmo = Math.max(0, shooter.weaponAmmo - 1);
  if (shooter.weaponAmmo === 0) {
    shooter.weapon = 'normal';
  }
  emitPlayerStatus(shooter);
  emitSfx('laser');
}

// ============================================================================
// SOCKET.IO EVENTS
// ============================================================================

io.on('connection', (socket) => {
  console.log(`[Socket.io] A client connected: ${socket.id}`);

  socket.on('host:join', async () => {
    hostSocketId = socket.id;
    const lanIP = getLocalIP();
    const joinUrl = `http://${lanIP}:${PORT}/controller.html`;

    let qrDataUrl = '';
    try {
      qrDataUrl = await QRCode.toDataURL(joinUrl, { width: 250, margin: 2 });
    } catch (err) {
      console.error('[QRCode] Error:', err);
    }

    const playerList = Array.from(players.entries()).map(([id, p]) => ({
      id, name: p.name, color: p.color, isBot: p.isBot
    }));

    socket.emit('host:joined', { joinUrl, qrDataUrl, players: playerList, gameState });
    console.log(`[Host] Host registered: ${socket.id}`);
  });

  socket.on('player:join', (data, callback) => {
    if (players.size >= 8) {
      if (typeof callback === 'function') callback({ success: false, error: 'Lobby full' });
      return;
    }
    const rawName = data && data.name ? data.name.trim() : 'Tank';
    const name = rawName.substring(0, 12) || 'Tank';
    const color = assignAvailableColor();

    const playerData = {
      id: socket.id,
      name,
      color,
      isBot: false,
      x: ARENA_WIDTH / 2,
      y: ARENA_HEIGHT / 2,
      angle: 0,
      turretAngle: 0,
      hp: 100,
      maxHp: 100,
      alive: true,
      score: 0,
      fireCooldown: 0,
      recoilOffset: 0,
      weapon: 'normal',
      weaponAmmo: 0,
      rapidTimer: 0,
      laserChargeTimer: 0,
      laserAimAngle: 0,
      aiTimer: 0,
      input: { angle: 0, throttle: 0, firing: false }
    };

    players.set(socket.id, playerData);
    console.log(`[Player] Joined: ${name} (${socket.id})`);

    if (typeof callback === 'function') {
      callback({ success: true, id: socket.id, name, color });
    }
    broadcastPlayersToHost();
  });

  socket.on('host:add_bot', () => {
    if (players.size >= 8) return;
    let botCount = 0;
    for (const p of players.values()) if (p.isBot) botCount++;
    const botName = `Bot ${botCount + 1}`;
    const color = assignAvailableColor();
    const botId = `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const botData = {
      id: botId,
      name: botName,
      color,
      isBot: true,
      x: ARENA_WIDTH / 2,
      y: ARENA_HEIGHT / 2,
      angle: 0,
      turretAngle: 0,
      hp: 100,
      maxHp: 100,
      alive: true,
      score: 0,
      fireCooldown: 0,
      recoilOffset: 0,
      weapon: 'normal',
      weaponAmmo: 0,
      rapidTimer: 0,
      laserChargeTimer: 0,
      laserAimAngle: 0,
      aiTimer: 0,
      input: { angle: 0, throttle: 0, firing: false }
    };
    players.set(botId, botData);
    console.log(`[Bot] Added ${botName}`);
    broadcastPlayersToHost();
  });

  socket.on('host:remove_bot', () => {
    let latestBotKey = null;
    for (const [id, p] of players.entries()) {
      if (p.isBot) latestBotKey = id;
    }
    if (latestBotKey) {
      players.delete(latestBotKey);
      console.log('[Bot] Removed bot');
      broadcastPlayersToHost();
    }
  });

  socket.on('host:start_match', () => {
    if (players.size < 2) return;
    console.log('[Game] Match started');
    startNewRound(true);
  });

  socket.on('host:back_to_lobby', () => {
    gameState = 'lobby';
    bullets = [];
    explosions = [];
    crates = [];
    laserBeams = [];
    roundWinner = null;
    console.log('[Game] Returned to lobby');
    io.emit('game:back_to_lobby', { gameState });
    broadcastPlayersToHost();
  });

  socket.on('player:input', (inputData) => {
    const player = players.get(socket.id);
    if (player && !player.isBot && inputData) {
      player.input = {
        angle: typeof inputData.angle === 'number' ? inputData.angle : player.input.angle,
        throttle: typeof inputData.throttle === 'number' ? Math.max(0, Math.min(1, inputData.throttle)) : 0,
        firing: !!inputData.firing
      };
    }
  });

  socket.on('disconnect', () => {
    if (socket.id === hostSocketId) hostSocketId = null;
    if (players.has(socket.id)) {
      players.delete(socket.id);
      broadcastPlayersToHost();
    }
  });
});

function broadcastPlayersToHost() {
  if (!hostSocketId) return;
  const playerList = Array.from(players.entries()).map(([id, p]) => ({
    id, name: p.name, color: p.color, isBot: p.isBot
  }));
  io.to(hostSocketId).emit('host:update_players', { players: playerList });
}

// ============================================================================
// 60HZ AUTHORITATIVE GAME LOOP
// ============================================================================

const TICK_RATE = 60;
const DT = 1 / TICK_RATE;

setInterval(() => {
  if (gameState === 'lobby') return;

  // Update visual explosions & laser beams
  for (let i = explosions.length - 1; i >= 0; i--) {
    explosions[i].life -= DT;
    if (explosions[i].life <= 0) explosions.splice(i, 1);
  }
  for (let i = laserBeams.length - 1; i >= 0; i--) {
    laserBeams[i].life -= DT;
    if (laserBeams[i].life <= 0) laserBeams.splice(i, 1);
  }

  if (gameState === 'playing') {
    // 1. Crate spawning
    crateSpawnTimer -= DT;
    if (crateSpawnTimer <= 0) {
      crateSpawnTimer = CRATE_SPAWN_INTERVAL;
      spawnCrate();
    }

    // 2. Update tanks
    for (const p of players.values()) {
      if (!p.alive) continue;

      if (p.isBot) {
        updateBotAI(p, DT);
      }

      if (p.fireCooldown > 0) p.fireCooldown = Math.max(0, p.fireCooldown - DT);
      if (p.recoilOffset > 0) p.recoilOffset = Math.max(0, p.recoilOffset - 24 * DT);
      if (p.rapidTimer > 0) {
        p.rapidTimer = Math.max(0, p.rapidTimer - DT);
        if (p.rapidTimer === 0) emitPlayerStatus(p);
      }

      // Movement
      if (p.input.throttle > 0.05) {
        p.angle = stepAngle(p.angle, p.input.angle, TURN_SPEED * DT);
        if (p.laserChargeTimer <= 0) {
          p.turretAngle = p.angle;
        }
        const speed = TANK_SPEED * p.input.throttle;
        p.x += Math.cos(p.angle) * speed * DT;
        p.y += Math.sin(p.angle) * speed * DT;
        resolveCircleWallCollisions(p, TANK_RADIUS, mazeWalls);
      }

      // Crate pickup check
      for (let i = crates.length - 1; i >= 0; i--) {
        const c = crates[i];
        const dist = Math.hypot(p.x - c.x, p.y - c.y);
        if (dist <= TANK_RADIUS + CRATE_RADIUS) {
          crates.splice(i, 1);
          emitSfx('pickup');

          if (c.type === 'laser') {
            p.weapon = 'laser';
            p.weaponAmmo = 3;
          } else if (c.type === 'rapid') {
            p.rapidTimer = 10.0;
          } else if (c.type === 'repair') {
            p.hp = Math.min(100, p.hp + 40);
            explosions.push({ x: p.x, y: p.y, radius: 22, color: '#06d6a0', life: 0.3 });
          }
          emitPlayerStatus(p);
        }
      }

      // Weapon handling (Laser vs Standard/Rapid)
      if (p.laserChargeTimer > 0) {
        p.laserChargeTimer -= DT;
        if (p.laserChargeTimer <= 0) {
          p.laserChargeTimer = 0;
          fireLaserBeam(p);
        }
      } else if (p.input.firing && p.fireCooldown <= 0) {
        if (p.weapon === 'laser') {
          p.laserChargeTimer = LASER_CHARGE_TIME;
          p.laserAimAngle = p.turretAngle;
          p.fireCooldown = 0.5;
        } else {
          const isRapid = p.rapidTimer > 0;
          const maxBullets = isRapid ? RAPID_MAX_BULLETS : MAX_ACTIVE_BULLETS;
          const cooldown = isRapid ? RAPID_FIRE_COOLDOWN : FIRE_COOLDOWN;
          const ownBullets = bullets.filter(b => b.ownerId === p.id).length;

          if (ownBullets < maxBullets) {
            const muzzleDist = TANK_RADIUS + BULLET_RADIUS + 2;
            const bx = p.x + Math.cos(p.turretAngle) * muzzleDist;
            const by = p.y + Math.sin(p.turretAngle) * muzzleDist;

            bullets.push({
              ownerId: p.id,
              x: bx,
              y: by,
              vx: Math.cos(p.turretAngle) * BULLET_SPEED,
              vy: Math.sin(p.turretAngle) * BULLET_SPEED,
              radius: BULLET_RADIUS,
              damage: BULLET_DAMAGE,
              bounces: 0,
              age: 0,
              color: p.color
            });

            p.fireCooldown = cooldown;
            p.recoilOffset = 6;
            emitSfx('shoot');
          }
        }
      }
    }

    // 3. Update bullets & ricochet physics
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.age += DT;

      if (b.age >= BULLET_LIFETIME) {
        bullets.splice(i, 1);
        continue;
      }

      let bounced = false;

      const prevX = b.x;
      b.x += b.vx * DT;
      if (circleIntersectsAnyWall(b.x, b.y, b.radius, mazeWalls)) {
        b.x = prevX;
        b.vx = -b.vx;
        bounced = true;
      }

      const prevY = b.y;
      b.y += b.vy * DT;
      if (circleIntersectsAnyWall(b.x, b.y, b.radius, mazeWalls)) {
        b.y = prevY;
        b.vy = -b.vy;
        bounced = true;
      }

      if (bounced) {
        b.bounces += 1;
        if (b.bounces > MAX_BULLET_BOUNCES) {
          bullets.splice(i, 1);
          continue;
        }
        explosions.push({ x: b.x, y: b.y, radius: 7, color: b.color, life: 0.18 });
        emitSfx('bounce');
      }

      // 4. Bullet-to-Tank hit detection
      let hitTank = false;
      for (const t of players.values()) {
        if (!t.alive) continue;
        if (t.id === b.ownerId && b.age < SELF_HIT_GRACE) continue;

        const dx = b.x - t.x;
        const dy = b.y - t.y;
        const hitDist = TANK_RADIUS + b.radius;

        if (dx * dx + dy * dy <= hitDist * hitDist) {
          hitTank = true;
          applyDamageToTank(t, b.damage, b.x, b.y);
          break;
        }
      }

      if (hitTank) {
        bullets.splice(i, 1);
      }
    }

    // 5. Check Free-For-All round end condition
    if (players.size >= 2) {
      const aliveTanks = Array.from(players.values()).filter(p => p.alive);
      if (aliveTanks.length <= 1) {
        gameState = 'round_over';
        roundOverTimer = 3.0;

        if (aliveTanks.length === 1) {
          const survivor = aliveTanks[0];
          survivor.score = (survivor.score || 0) + 1;
          roundWinner = { name: survivor.name, color: survivor.color };
        } else {
          roundWinner = { name: 'DRAW', color: '#e6edf3' };
        }

        const scoreList = Array.from(players.values()).map(p => ({
          id: p.id,
          score: p.score || 0
        }));
        io.emit('game:round_over', { roundWinner, players: scoreList });
      }
    }
  } else if (gameState === 'round_over') {
    roundOverTimer -= DT;
    if (roundOverTimer <= 0) {
      if (players.size < 2) {
        gameState = 'lobby';
        io.emit('game:back_to_lobby', { gameState });
        broadcastPlayersToHost();
      } else {
        startNewRound(false);
      }
    }
  }

  // Broadcast snapshot to PC host
  if (hostSocketId) {
    const tankSnapshot = Array.from(players.values()).map(p => ({
      id: p.id,
      name: p.name,
      color: p.color,
      x: p.x,
      y: p.y,
      angle: p.angle,
      turretAngle: p.turretAngle,
      hp: p.hp,
      maxHp: p.maxHp,
      alive: p.alive,
      recoilOffset: p.recoilOffset,
      weapon: p.weapon,
      rapidTimer: p.rapidTimer,
      laserChargeTimer: p.laserChargeTimer,
      laserAimAngle: p.laserAimAngle
    }));

    io.to(hostSocketId).emit('game:snapshot', {
      gameState,
      tanks: tankSnapshot,
      bullets,
      explosions,
      crates,
      laserBeams
    });
  }
}, 1000 / TICK_RATE);

server.listen(PORT, () => {
  const lanIP = getLocalIP();
  console.log('========================================');
  console.log(`🚀 Tank Brawl! Server is running!`);
  console.log(`- Local Host: http://localhost:${PORT}`);
  console.log(`- LAN URL:    http://${lanIP}:${PORT}`);
  console.log(`- Controller: http://${lanIP}:${PORT}/controller.html`);
  console.log('========================================');
});