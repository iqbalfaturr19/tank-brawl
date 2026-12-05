const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const os = require('os');
const QRCode = require('qrcode');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

app.get('/controller', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'controller.html'));
});

// ============================================================================
// ARENA & GAME CONSTANTS
// ============================================================================

const ARENA_WIDTH = 1040;
const ARENA_HEIGHT = 640;
const CELL_SIZE = 80;
const COLS = Math.floor(ARENA_WIDTH / CELL_SIZE);   // 13
const ROWS = Math.floor(ARENA_HEIGHT / CELL_SIZE);  // 8

const TANK_RADIUS = 18;
const TANK_SPEED = 165;
const TANK_TURN_SPEED = 4.2;
const MAX_HP = 100;

const MAX_AMMO = 5;
const RELOAD_DURATION = 1.6; // detik per 1 peluru (nambah 1 per 1)
const SHOOT_COOLDOWN = 0.22;

const BULLET_SPEED = 390;
const BULLET_RADIUS = 5;
const BULLET_DAMAGE = 34;
const BULLET_MAX_BOUNCES = 3;
const BULLET_LIFE = 4.5;

const TANK_COLORS = [
  '#06d6a0', // Teal / Mint
  '#ef476f', // Coral Red
  '#3a86ff', // Royal Blue
  '#ffd166', // Amber Yellow
  '#9b5de5', // Violet
  '#f77f00', // Orange
  '#00bbf9', // Cyan
  '#8ac926'  // Lime Green
];

// ============================================================================
// SERVER STATE
// ============================================================================

let gameState = 'lobby'; // 'lobby' | 'playing' | 'round_over'
let mazeWalls = [];
let players = new Map(); // id -> player/tank object
let bullets = [];
let crates = [];
let laserBeams = [];
let explosions = [];

let botCounter = 0;
let crateSpawnTimer = 3.0;
let roundOverTimeout = null;
let joinUrlCache = `http://localhost:${PORT}/controller`;
let qrDataUrlCache = '';

// ============================================================================
// NETWORK / QR HELPER
// ============================================================================

function getLocalIpAddress() {
  if (process.env.HOST_IP) return process.env.HOST_IP.trim();

  const interfaces = os.networkInterfaces();
  const virtualPattern = /vethernet|wsl|vmware|virtualbox|vbox|docker|hyper-v|loopback|tailscale|zerotier|hamachi|openvpn|wireguard|warp|tun|tap/i;
  const candidates = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs || virtualPattern.test(name)) continue;

    for (const iface of addrs) {
      if (iface.family === 'IPv4' && !iface.internal) {
        // Abaikan adapter tunnel/VPN (/32) seperti Ethernet 2 (255.255.255.255)
        if (iface.netmask === '255.255.255.255') continue;

        let priority = 0;
        if (/wi-?fi|wlan|wireless/i.test(name)) priority += 10;
        else if (/ethernet/i.test(name)) priority += 5;

        if (
          iface.address.startsWith('192.168.') ||
          iface.address.startsWith('10.') ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(iface.address)
        ) {
          priority += 3;
        }

        candidates.push({ address: iface.address, priority });
      }
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates.length > 0 ? candidates[0].address : 'localhost';
}

async function initJoinInfo() {
  const ip = getLocalIpAddress();
  joinUrlCache = `http://${ip}:${PORT}/controller`;
  try {
    qrDataUrlCache = await QRCode.toDataURL(joinUrlCache, {
      margin: 1,
      width: 220,
      color: { dark: '#181d11', light: '#f4ebd9' }
    });
  } catch (err) {
    console.error('QR generation failed:', err);
  }
}

// ============================================================================
// PROCEDURAL BATTLEFIELD BARRICADE GENERATOR
// ============================================================================

function makeWallSegment(x1, y1, x2, y2, material = 'stone') {
  const isHorizontal = Math.abs(y2 - y1) < 1;
  return {
    x1,
    y1,
    x2,
    y2,
    isHorizontal,
    material,
    minX: Math.min(x1, x2),
    maxX: Math.max(x1, x2),
    minY: Math.min(y1, y2),
    maxY: Math.max(y1, y2)
  };
}

function generateBattlefieldBarricades() {
  const segments = [
    makeWallSegment(0, 0, ARENA_WIDTH, 0, 'stone'),
    makeWallSegment(0, ARENA_HEIGHT, ARENA_WIDTH, ARENA_HEIGHT, 'stone'),
    makeWallSegment(0, 0, 0, ARENA_HEIGHT, 'stone'),
    makeWallSegment(ARENA_WIDTH, 0, ARENA_WIDTH, ARENA_HEIGHT, 'stone')
  ];

  // Candidate interior grid intersections (80px grid, leaving outer perimeter open)
  const anchors = [];
  for (let c = 2; c <= COLS - 2; c++) {
    for (let r = 2; r <= ROWS - 2; r++) {
      anchors.push({ x: c * CELL_SIZE, y: r * CELL_SIZE });
    }
  }

  // Shuffle candidate anchors
  for (let i = anchors.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [anchors[i], anchors[j]] = [anchors[j], anchors[i]];
  }

  const placedAnchors = [];
  const targetClusters = 7 + Math.floor(Math.random() * 4); // 7 to 10 cover structures

  for (const pt of anchors) {
    if (placedAnchors.length >= targetClusters) break;

    // Keep at least 155px between cluster centers so flanking lanes stay wide
    const tooClose = placedAnchors.some(a => Math.hypot(a.x - pt.x, a.y - pt.y) < 155);
    if (tooClose) continue;

    placedAnchors.push(pt);

    const material = Math.random() < 0.5 ? 'sandbag' : 'stone';
    const shapeRoll = Math.random();
    const len = Math.random() < 0.55 ? 80 : 120;

    if (shapeRoll < 0.34) {
      const x1 = Math.max(80, pt.x - len / 2);
      const x2 = Math.min(ARENA_WIDTH - 80, pt.x + len / 2);
      segments.push(makeWallSegment(x1, pt.y, x2, pt.y, material));
    } else if (shapeRoll < 0.68) {
      const y1 = Math.max(80, pt.y - len / 2);
      const y2 = Math.min(ARENA_HEIGHT - 80, pt.y + len / 2);
      segments.push(makeWallSegment(pt.x, y1, pt.x, y2, material));
    } else {
      const dirX = Math.random() < 0.5 ? 1 : -1;
      const dirY = Math.random() < 0.5 ? 1 : -1;
      const arm = 80;
      const endX = Math.max(80, Math.min(ARENA_WIDTH - 80, pt.x + dirX * arm));
      const endY = Math.max(80, Math.min(ARENA_HEIGHT - 80, pt.y + dirY * arm));

      if (Math.abs(endX - pt.x) >= 40) {
        segments.push(makeWallSegment(pt.x, pt.y, endX, pt.y, material));
      }
      if (Math.abs(endY - pt.y) >= 40) {
        segments.push(makeWallSegment(pt.x, pt.y, pt.x, endY, material));
      }
    }
  }

  mazeWalls = segments;
}

// ============================================================================
// COLLISION & RAYCAST HELPERS
// ============================================================================

function circleHitsWall(cx, cy, radius, wall, extraPad = 7) {
  const closestX = Math.max(wall.minX, Math.min(cx, wall.maxX));
  const closestY = Math.max(wall.minY, Math.min(cy, wall.maxY));
  const dist = Math.hypot(cx - closestX, cy - closestY);
  return dist < radius + extraPad;
}

function positionHitsAnyWall(cx, cy, radius, extraPad = 7) {
  for (const w of mazeWalls) {
    if (circleHitsWall(cx, cy, radius, w, extraPad)) return true;
  }
  return false;
}

function findSafeSpawnPoint(existingPoints) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const x = 55 + Math.random() * (ARENA_WIDTH - 110);
    const y = 55 + Math.random() * (ARENA_HEIGHT - 110);

    if (positionHitsAnyWall(x, y, TANK_RADIUS, 16)) continue;

    const tooCloseToOther = existingPoints.some(p => Math.hypot(p.x - x, p.y - y) < 120);
    if (tooCloseToOther) continue;

    return { x, y };
  }
  return { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2 };
}

function rayIntersectSegment(ox, oy, dx, dy, wall) {
  const v1x = ox - wall.x1;
  const v1y = oy - wall.y1;
  const v2x = wall.x2 - wall.x1;
  const v2y = wall.y2 - wall.y1;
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

function pointToSegmentDistance(px, py, x1, y1, x2, y2) {
  const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
}

function hasLineOfSight(x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return true;
  const ux = dx / dist;
  const uy = dy / dist;

  for (const w of mazeWalls) {
    const hitDist = rayIntersectSegment(x1, y1, ux, uy, w);
    if (hitDist !== null && hitDist < dist) {
      return false;
    }
  }
  return true;
}

// ============================================================================
// PLAYER / BOT MANAGEMENT & ROUND LIFECYCLE
// ============================================================================

function getAvailableColor() {
  const used = new Set(Array.from(players.values()).map(p => p.color));
  for (const c of TANK_COLORS) {
    if (!used.has(c)) return c;
  }
  return TANK_COLORS[players.size % TANK_COLORS.length];
}

function createTankUnit({ id, name, isBot, preferredColor }) {
  const used = new Set(Array.from(players.values()).map(p => p.color.toLowerCase()));
  const normalizedPref = (preferredColor || '').toLowerCase();
  const matchedPalette = TANK_COLORS.find(c => c.toLowerCase() === normalizedPref);

  const chosenColor =
    matchedPalette && !used.has(matchedPalette.toLowerCase())
      ? matchedPalette
      : getAvailableColor();

  return {
    id,
    name,
    isBot,
    color: chosenColor,
    score: 0,
    x: ARENA_WIDTH / 2,
    y: ARENA_HEIGHT / 2,
    angle: 0,
    turretAngle: 0,
    alive: true,
    hp: MAX_HP,
    maxHp: MAX_HP,
    ammo: MAX_AMMO,
    maxAmmo: MAX_AMMO,
    reloadTimer: 0,
    reloadDuration: RELOAD_DURATION,
    shootCooldown: 0,
    recoilOffset: 0,
    weapon: 'normal',
    rapidTimer: 0,
    laserChargeTimer: 0,
    laserAimAngle: 0,
    input: {
      moveX: 0,
      moveY: 0,
      aimX: 0,
      aimY: 0,
      hasAim: false
    },
    ai: {
      wanderAngle: Math.random() * Math.PI * 2,
      changeDirTimer: 0,
      fireDelay: 0.4 + Math.random() * 0.5
    }
  };
}

function getLobbyPlayersPayload() {
  return Array.from(players.values()).map(p => ({
    id: p.id,
    name: p.name,
    color: p.color,
    isBot: p.isBot,
    score: p.score
  }));
}

function getUsedColorsPayload() {
  return Array.from(players.values()).map(p => ({
    id: p.id,
    color: p.color
  }));
}

function emitPlayerStatus(tank) {
  if (!tank || tank.isBot) return;
  io.to(tank.id).emit('player:status', {
    hp: tank.hp,
    weapon: tank.weapon,
    weaponAmmo: tank.weapon === 'laser' ? 1 : tank.ammo,
    rapidTimer: tank.rapidTimer
  });
}

function startNewRound() {
  if (roundOverTimeout) {
    clearTimeout(roundOverTimeout);
    roundOverTimeout = null;
  }

  generateBattlefieldBarricades();
  bullets = [];
  crates = [];
  laserBeams = [];
  explosions = [];
  crateSpawnTimer = 2.5;

  const spawnPoints = [];
  for (const tank of players.values()) {
    const pt = findSafeSpawnPoint(spawnPoints);
    spawnPoints.push(pt);

    const startAngle = Math.atan2(ARENA_HEIGHT / 2 - pt.y, ARENA_WIDTH / 2 - pt.x);
    tank.x = pt.x;
    tank.y = pt.y;
    tank.angle = startAngle;
    tank.turretAngle = startAngle;
    tank.alive = true;
    tank.hp = MAX_HP;
    tank.maxHp = MAX_HP;
    tank.ammo = MAX_AMMO;
    tank.maxAmmo = MAX_AMMO;
    tank.reloadTimer = 0;
    tank.reloadDuration = RELOAD_DURATION;
    tank.shootCooldown = 0.25;
    tank.recoilOffset = 0;
    tank.weapon = 'normal';
    tank.rapidTimer = 0;
    tank.laserChargeTimer = 0;
    tank.laserAimAngle = startAngle;
    tank.input.firing = false;
    emitPlayerStatus(tank);
  }

  gameState = 'playing';
  io.emit('game:started', { mazeWalls });
}

function returnToLobby() {
  if (roundOverTimeout) {
    clearTimeout(roundOverTimeout);
    roundOverTimeout = null;
  }
  gameState = 'lobby';
  bullets = [];
  crates = [];
  laserBeams = [];
  explosions = [];

  for (const p of players.values()) {
    p.score = 0;
  }

  io.emit('game:back_to_lobby');
  io.emit('host:update_players', { players: getLobbyPlayersPayload() });
}

// ============================================================================
// WEAPONS, DAMAGE & CRATES
// ============================================================================

function fireTankWeapon(tank) {
  if (!tank || !tank.alive || gameState !== 'playing') return;
  if (tank.shootCooldown > 0 || tank.laserChargeTimer > 0) return;

  // Laser special weapon
  if (tank.weapon === 'laser') {
    tank.laserChargeTimer = 0.3;
    tank.laserAimAngle = tank.turretAngle;
    tank.shootCooldown = 0.4;
    return;
  }

  // Standard cannon shell (magazine of 5, reloads 1 by 1)
  if (tank.ammo <= 0) return;

  tank.ammo -= 1;
  if (tank.reloadTimer <= 0) {
    tank.reloadTimer = tank.reloadDuration;
  }

  tank.shootCooldown = tank.rapidTimer > 0 ? 0.1 : SHOOT_COOLDOWN;
  tank.recoilOffset = 6;

  const muzzleDist = 26;
  const bx = tank.x + Math.cos(tank.turretAngle) * muzzleDist;
  const by = tank.y + Math.sin(tank.turretAngle) * muzzleDist;

  // Prevent instant self-collision if barrel is pressed right into a wall
  if (positionHitsAnyWall(bx, by, BULLET_RADIUS, 3)) {
    explosions.push({
      x: bx,
      y: by,
      radius: 10,
      color: tank.color,
      life: 0.25
    });
    io.emit('game:sfx', { type: 'bounce' });
    return;
  }

  bullets.push({
    ownerId: tank.id,
    color: tank.color,
    x: bx,
    y: by,
    vx: Math.cos(tank.turretAngle) * BULLET_SPEED,
    vy: Math.sin(tank.turretAngle) * BULLET_SPEED,
    radius: BULLET_RADIUS,
    bounces: 0,
    life: BULLET_LIFE
  });

  io.emit('game:sfx', { type: 'shoot' });
}

function executeLaserDischarge(tank) {
  tank.weapon = 'normal';
  emitPlayerStatus(tank);
  tank.recoilOffset = 8;

  let ox = tank.x + Math.cos(tank.laserAimAngle) * 24;
  let oy = tank.y + Math.sin(tank.laserAimAngle) * 24;
  let dx = Math.cos(tank.laserAimAngle);
  let dy = Math.sin(tank.laserAimAngle);
  let remaining = 1200;

  const segments = [];
  const hitTankIds = new Set();

  for (let b = 0; b <= 2 && remaining > 0; b++) {
    let closestDist = Infinity;
    let hitWall = null;

    for (const w of mazeWalls) {
      const dist = rayIntersectSegment(ox, oy, dx, dy, w);
      if (dist !== null && dist > 1 && dist < closestDist) {
        closestDist = dist;
        hitWall = w;
      }
    }

    const segLen = hitWall ? Math.min(closestDist, remaining) : remaining;
    const ex = ox + dx * segLen;
    const ey = oy + dy * segLen;

    segments.push({ x1: ox, y1: oy, x2: ex, y2: ey });

    // Check enemy tanks intersecting this laser segment
    for (const target of players.values()) {
      if (!target.alive || target.id === tank.id || hitTankIds.has(target.id)) continue;
      const d = pointToSegmentDistance(target.x, target.y, ox, oy, ex, ey);
      if (d <= TANK_RADIUS + 6) {
        hitTankIds.add(target.id);
        damageTank(target, 75);
      }
    }

    if (hitWall && closestDist <= remaining) {
      if (hitWall.isHorizontal) dy = -dy;
      else dx = -dx;
      ox = ex;
      oy = ey;
      remaining -= closestDist;
    } else {
      break;
    }
  }

  laserBeams.push({
    segments,
    life: 0.25
  });

  io.emit('game:sfx', { type: 'laser' });
}

function damageTank(tank, amount) {
  if (!tank.alive) return;
  tank.hp = Math.max(0, tank.hp - amount);
  
  if (!tank.isBot) {
    io.to(tank.id).emit('player:damaged', { hp: tank.hp });
  }
  emitPlayerStatus(tank);

  if (tank.hp <= 0) {
    tank.alive = false;
    explosions.push({
      x: tank.x,
      y: tank.y,
      radius: 34,
      color: tank.color,
      life: 0.4
    });
    io.emit('game:sfx', { type: 'explosion' });
    checkRoundEndCondition();
  } else {
    explosions.push({
      x: tank.x,
      y: tank.y,
      radius: 14,
      color: tank.color,
      life: 0.3
    });
    io.emit('game:sfx', { type: 'hit' });
  }
}

function spawnSupplyCrate() {
  if (crates.length >= 3) return;
  const occupied = Array.from(players.values())
    .filter(p => p.alive)
    .map(p => ({ x: p.x, y: p.y }));
  crates.forEach(c => occupied.push({ x: c.x, y: c.y }));

  const pt = findSafeSpawnPoint(occupied);
  const roll = Math.random();
  const type = roll < 0.36 ? 'laser' : (roll < 0.72 ? 'rapid' : 'repair');

  crates.push({
    id: `crate_${Date.now()}_${Math.random()}`,
    x: pt.x,
    y: pt.y,
    type
  });
}

function checkRoundEndCondition() {
  if (gameState !== 'playing') return;

  const aliveTanks = Array.from(players.values()).filter(p => p.alive);
  if (aliveTanks.length <= 1) {
    gameState = 'round_over';

    let roundWinner = { name: 'DRAW', color: '#ffd166' };
    if (aliveTanks.length === 1) {
      const winner = aliveTanks[0];
      winner.score += 1;
      roundWinner = { name: winner.name, color: winner.color };
    }

    io.emit('game:round_over', {
      roundWinner,
      players: getLobbyPlayersPayload()
    });

    roundOverTimeout = setTimeout(() => {
      if (players.size >= 2) {
        startNewRound();
      } else {
        returnToLobby();
      }
    }, 3500);
  }
}

// ============================================================================
// PHYSICS & AI TICK LOOP
// ============================================================================

function normalizeAngleDiff(diff) {
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function updateBotAI(bot, dt) {
  if (!bot.alive) return;

  // Find nearest alive enemy
  let nearestEnemy = null;
  let nearestDist = Infinity;
  for (const other of players.values()) {
    if (other.id === bot.id || !other.alive) continue;
    const d = Math.hypot(other.x - bot.x, other.y - bot.y);
    if (d < nearestDist) {
      nearestDist = d;
      nearestEnemy = other;
    }
  }

  // Movement wandering + obstacle avoidance
  bot.ai.changeDirTimer -= dt;
  const lookAheadX = bot.x + Math.cos(bot.ai.wanderAngle) * 44;
  const lookAheadY = bot.y + Math.sin(bot.ai.wanderAngle) * 44;

  if (bot.ai.changeDirTimer <= 0 || positionHitsAnyWall(lookAheadX, lookAheadY, TANK_RADIUS, 12)) {
    bot.ai.wanderAngle = Math.random() * Math.PI * 2;
    bot.ai.changeDirTimer = 0.9 + Math.random() * 1.4;
  }

  // Steer toward nearby crate if injured or unarmed
  let moveTargetAngle = bot.ai.wanderAngle;
  if (crates.length > 0 && (bot.hp < 70 || bot.weapon === 'normal')) {
    const c = crates[0];
    if (Math.hypot(c.x - bot.x, c.y - bot.y) < 280) {
      moveTargetAngle = Math.atan2(c.y - bot.y, c.x - bot.x);
    }
  }

  bot.input.moveX = Math.cos(moveTargetAngle) * 0.85;
  bot.input.moveY = Math.sin(moveTargetAngle) * 0.85;

  // Aim & shoot at enemy
  if (nearestEnemy) {
    const aimAngle = Math.atan2(nearestEnemy.y - bot.y, nearestEnemy.x - bot.x);
    const diff = normalizeAngleDiff(aimAngle - bot.turretAngle);
    bot.turretAngle += Math.sign(diff) * Math.min(Math.abs(diff), 3.6 * dt);

    bot.ai.fireDelay -= dt;
    if (
      bot.ai.fireDelay <= 0 &&
      Math.abs(diff) < 0.25 &&
      nearestDist < 540 &&
      hasLineOfSight(bot.x, bot.y, nearestEnemy.x, nearestEnemy.y)
    ) {
      fireTankWeapon(bot);
      bot.ai.fireDelay = 0.65 + Math.random() * 0.6;
    }
  }
}

function moveTankWithSlide(tank, vx, vy, dt) {
  const nextX = tank.x + vx * dt;
  if (!positionHitsAnyWall(nextX, tank.y, TANK_RADIUS, 7)) {
    tank.x = nextX;
  }

  const nextY = tank.y + vy * dt;
  if (!positionHitsAnyWall(tank.x, nextY, TANK_RADIUS, 7)) {
    tank.y = nextY;
  }

  // Soft separation between tanks
  for (const other of players.values()) {
    if (other.id === tank.id || !other.alive) continue;
    const dx = tank.x - other.x;
    const dy = tank.y - other.y;
    const dist = Math.hypot(dx, dy);
    const minDist = TANK_RADIUS * 2.05;
    if (dist > 0.01 && dist < minDist) {
      const push = (minDist - dist) * 0.5;
      const px = tank.x + (dx / dist) * push;
      const py = tank.y + (dy / dist) * push;
      if (!positionHitsAnyWall(px, py, TANK_RADIUS, 7)) {
        tank.x = px;
        tank.y = py;
      }
    }
  }
}

let lastTickTime = Date.now();

setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.05, (now - lastTickTime) / 1000);
  lastTickTime = now;

  if (gameState === 'playing') {
    // Spawn supply crates periodically
    crateSpawnTimer -= dt;
    if (crateSpawnTimer <= 0) {
      spawnSupplyCrate();
      crateSpawnTimer = 6.5;
    }

    // Update tanks
    for (const tank of players.values()) {
      if (!tank.alive) continue;

      if (tank.isBot) {
        updateBotAI(tank, dt);
      }

      // Timers
      if (tank.shootCooldown > 0) tank.shootCooldown = Math.max(0, tank.shootCooldown - dt);
      if (tank.rapidTimer > 0) tank.rapidTimer = Math.max(0, tank.rapidTimer - dt);
      if (tank.recoilOffset > 0) tank.recoilOffset = Math.max(0, tank.recoilOffset - 28 * dt);

      // Magazine reload (1 shell at a time, existing arena shells stay active)
      if (tank.ammo < tank.maxAmmo) {
        const reloadSpeed = tank.rapidTimer > 0 ? 2.5 : 1;
        tank.reloadTimer -= dt * reloadSpeed;

        if (tank.reloadTimer <= 0) {
          tank.ammo += 1;
          if (tank.ammo < tank.maxAmmo) {
            tank.reloadTimer = tank.reloadDuration;
          } else {
            tank.reloadTimer = 0;
          }
        }
      } else {
        tank.reloadTimer = 0;
      }

      // Laser charge countdown
      if (tank.laserChargeTimer > 0) {
        tank.laserChargeTimer -= dt;
        if (tank.laserChargeTimer <= 0) {
          tank.laserChargeTimer = 0;
          executeLaserDischarge(tank);
        }
      }

      // Tank hull movement
      const mag = Math.hypot(tank.input.moveX, tank.input.moveY);
      if (mag > 0.08) {
        const desiredAngle = Math.atan2(tank.input.moveY, tank.input.moveX);
        const angleDiff = normalizeAngleDiff(desiredAngle - tank.angle);
        tank.angle += Math.sign(angleDiff) * Math.min(Math.abs(angleDiff), TANK_TURN_SPEED * 2.2 * dt);

        const clampedMag = Math.min(1, mag);
        const vx = (tank.input.moveX / mag) * TANK_SPEED * clampedMag;
        const vy = (tank.input.moveY / mag) * TANK_SPEED * clampedMag;
        moveTankWithSlide(tank, vx, vy, dt);
      }

      // Human turret aim
      if (!tank.isBot && tank.input.hasAim) {
        tank.turretAngle = Math.atan2(tank.input.aimY, tank.input.aimX);
      }

      // Human fire button held
      if (!tank.isBot && tank.input.firing) {
        fireTankWeapon(tank);
      }

      // Crate pickup check
      for (let i = crates.length - 1; i >= 0; i--) {
        const c = crates[i];
        if (Math.hypot(tank.x - c.x, tank.y - c.y) <= TANK_RADIUS + 16) {
          if (c.type === 'laser') {
            tank.weapon = 'laser';
          } else if (c.type === 'rapid') {
            tank.rapidTimer = 7.5;
          } else if (c.type === 'repair') {
            tank.hp = Math.min(tank.maxHp, tank.hp + 40);
            explosions.push({
              x: tank.x,
              y: tank.y,
              radius: 26,
              color: '#06d6a0',
              life: 0.4
            });
          }
          crates.splice(i, 1);
          emitPlayerStatus(tank);
          io.emit('game:sfx', { type: 'pickup' });
        }
      }
    }

    // Update cannon bullets
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.life -= dt;
      if (b.life <= 0) {
        bullets.splice(i, 1);
        continue;
      }

      // Move X & bounce on vertical walls
      const nextX = b.x + b.vx * dt;
      let hitX = false;
      for (const w of mazeWalls) {
        if (circleHitsWall(nextX, b.y, b.radius, w, 6)) {
          hitX = true;
          break;
        }
      }
      if (hitX) {
        b.vx = -b.vx;
        b.bounces += 1;
        io.emit('game:sfx', { type: 'bounce' });
      } else {
        b.x = nextX;
      }

      // Move Y & bounce on horizontal walls
      const nextY = b.y + b.vy * dt;
      let hitY = false;
      for (const w of mazeWalls) {
        if (circleHitsWall(b.x, nextY, b.radius, w, 6)) {
          hitY = true;
          break;
        }
      }
      if (hitY) {
        b.vy = -b.vy;
        b.bounces += 1;
        io.emit('game:sfx', { type: 'bounce' });
      } else {
        b.y = nextY;
      }

      if (b.bounces > BULLET_MAX_BOUNCES) {
        explosions.push({
          x: b.x,
          y: b.y,
          radius: 10,
          color: b.color,
          life: 0.25
        });
        bullets.splice(i, 1);
        continue;
      }

      // Check tank hit (grace period on own shell before first bounce)
      let hitTank = false;
      for (const t of players.values()) {
        if (!t.alive) continue;
        if (t.id === b.ownerId && b.bounces === 0 && b.life > BULLET_LIFE - 0.18) continue;

        if (Math.hypot(t.x - b.x, t.y - b.y) <= TANK_RADIUS + b.radius) {
          damageTank(t, BULLET_DAMAGE);
          hitTank = true;
          break;
        }
      }

      if (hitTank) {
        bullets.splice(i, 1);
      }
    }
  }

  // Decay visual beams & explosions
  for (let i = laserBeams.length - 1; i >= 0; i--) {
    laserBeams[i].life -= dt;
    if (laserBeams[i].life <= 0) laserBeams.splice(i, 1);
  }
  for (let i = explosions.length - 1; i >= 0; i--) {
    explosions[i].life -= dt;
    if (explosions[i].life <= 0) explosions.splice(i, 1);
  }

  // Broadcast snapshot to host
  if (gameState === 'playing' || gameState === 'round_over') {
    io.emit('game:snapshot', {
      gameState,
      tanks: Array.from(players.values()).map(t => ({
        id: t.id,
        name: t.name,
        color: t.color,
        x: t.x,
        y: t.y,
        angle: t.angle,
        turretAngle: t.turretAngle,
        alive: t.alive,
        hp: t.hp,
        maxHp: t.maxHp,
        ammo: t.ammo,
        maxAmmo: t.maxAmmo,
        reloadTimer: t.reloadTimer,
        reloadDuration: t.reloadDuration,
        weapon: t.weapon,
        rapidTimer: t.rapidTimer,
        laserChargeTimer: t.laserChargeTimer,
        laserAimAngle: t.laserAimAngle,
        recoilOffset: t.recoilOffset
      })),
      bullets,
      crates,
      laserBeams,
      explosions
    });
  }
}, 1000 / 45);

// ============================================================================
// SOCKET.IO CONNECTION HANDLERS
// ============================================================================

io.on('connection', (socket) => {
  io.emit('lobby:colors', { palette: TANK_COLORS, used: getUsedColorsPayload() });

  // Host PC events
  socket.on('host:join', () => {
    socket.emit('host:joined', {
      qrDataUrl: qrDataUrlCache,
      joinUrl: joinUrlCache,
      players: getLobbyPlayersPayload(),
      gameState
    });
    if (gameState !== 'lobby') {
      socket.emit('game:started', { mazeWalls });
    }
  });

  socket.on('host:add_bot', () => {
    if (gameState !== 'lobby' || players.size >= 8) return;
    botCounter += 1;
    const botId = `bot_${Date.now()}_${botCounter}`;
    const bot = createTankUnit({
      id: botId,
      name: `Bot ${botCounter}`,
      isBot: true
    });
    players.set(botId, bot);
    io.emit('host:update_players', { players: getLobbyPlayersPayload() });
    io.emit('lobby:colors', { palette: TANK_COLORS, used: getUsedColorsPayload() });
  });

  socket.on('host:remove_bot', () => {
    if (gameState !== 'lobby') return;
    const bots = Array.from(players.values()).filter(p => p.isBot);
    if (bots.length === 0) return;
    const lastBot = bots[bots.length - 1];
    players.delete(lastBot.id);
    if (bots.length === 1) botCounter = 0;
    io.emit('host:update_players', { players: getLobbyPlayersPayload() });
    io.emit('lobby:colors', { palette: TANK_COLORS, used: getUsedColorsPayload() });
  });

  socket.on('host:start_match', () => {
    if (players.size < 2) return;
    for (const p of players.values()) {
      p.score = 0;
    }
    startNewRound();
  });

  socket.on('host:back_to_lobby', () => {
    returnToLobby();
  });

  // Mobile controller events
  socket.on('player:join', (data, callback) => {
    if (players.size >= 8 && !players.has(socket.id)) {
      const errPayload = { ok: false, success: false, error: 'Lobby penuh (maks 8 unit).', message: 'Lobby penuh (maks 8 unit).' };
      if (typeof callback === 'function') callback(errPayload);
      return;
    }

    const rawName = (data && typeof data.name === 'string') ? data.name.trim() : '';
    const cleanName = rawName.slice(0, 14) || `Tank ${players.size + 1}`;
    const requestedColor = (data && typeof data.color === 'string') ? data.color.trim().toLowerCase() : '';

    const usedByOthers = new Set(
      Array.from(players.values())
        .filter(p => p.id !== socket.id)
        .map(p => p.color.toLowerCase())
    );

    if (requestedColor && usedByOthers.has(requestedColor)) {
      const errPayload = {
        ok: false,
        success: false,
        error: 'Warna sudah dipakai unit lain, pilih warna lain.',
        message: 'Warna sudah dipakai unit lain, pilih warna lain.'
      };
      if (typeof callback === 'function') callback(errPayload);
      return;
    }

    let player = players.get(socket.id);
    if (!player) {
      player = createTankUnit({
        id: socket.id,
        name: cleanName,
        isBot: false,
        preferredColor: requestedColor
      });
      players.set(socket.id, player);
    } else {
      player.name = cleanName;
      const matchedPalette = TANK_COLORS.find(c => c.toLowerCase() === requestedColor);
      if (matchedPalette) {
        player.color = matchedPalette;
      }
    }

    const playerSummary = {
      id: player.id,
      name: player.name,
      color: player.color
    };

    const joinedInfo = {
      ok: true,
      success: true,
      id: player.id,
      name: player.name,
      color: player.color,
      player: playerSummary
    };

    socket.emit('player:joined', joinedInfo);
    if (typeof callback === 'function') callback(joinedInfo);

    io.emit('host:update_players', { players: getLobbyPlayersPayload() });
    io.emit('lobby:colors', { palette: TANK_COLORS, used: getUsedColorsPayload() });
  });

  socket.on('player:input', (data) => {
    const player = players.get(socket.id);
    if (!player || !data) return;

    if (typeof data.angle === 'number' && !Number.isNaN(data.angle)) {
      const throttle = Math.max(0, Math.min(1, Number(data.throttle ?? 0) || 0));
      player.input.moveX = Math.cos(data.angle) * throttle;
      player.input.moveY = Math.sin(data.angle) * throttle;

      if (throttle > 0.08) {
        player.input.aimX = Math.cos(data.angle);
        player.input.aimY = Math.sin(data.angle);
        player.input.hasAim = true;
      }
    } else {
      const mx = Number(data.moveX ?? data.dx ?? 0) || 0;
      const my = Number(data.moveY ?? data.dy ?? 0) || 0;
      player.input.moveX = Math.max(-1, Math.min(1, mx));
      player.input.moveY = Math.max(-1, Math.min(1, my));

      if (typeof data.turretAngle === 'number' && !Number.isNaN(data.turretAngle)) {
        player.input.aimX = Math.cos(data.turretAngle);
        player.input.aimY = Math.sin(data.turretAngle);
        player.input.hasAim = true;
      } else if (data.aimX !== undefined || data.aimY !== undefined) {
        const ax = Number(data.aimX ?? 0) || 0;
        const ay = Number(data.aimY ?? 0) || 0;
        if (Math.hypot(ax, ay) > 0.15) {
          player.input.aimX = ax;
          player.input.aimY = ay;
          player.input.hasAim = true;
        }
      }
    }

    if (typeof data.firing === 'boolean') {
      player.input.firing = data.firing;
    }
  });

  socket.on('player:shoot', () => {
    const player = players.get(socket.id);
    if (!player) return;
    fireTankWeapon(player);
  });

  socket.on('disconnect', () => {
    if (players.has(socket.id)) {
      players.delete(socket.id);
      io.emit('host:update_players', { players: getLobbyPlayersPayload() });
      io.emit('lobby:colors', { palette: TANK_COLORS, used: getUsedColorsPayload() });

      if (gameState === 'playing') {
        checkRoundEndCondition();
      }
    }
  });
});

// ============================================================================
// START SERVER
// ============================================================================

async function initJoinInfo() {
  const baseUrl = process.env.PUBLIC_URL
    ? process.env.PUBLIC_URL.replace(/\/$/, '')
    : `http://${getLocalIpAddress()}:${PORT}`;

  joinUrlCache = `${baseUrl}/controller`;
  try {
    qrDataUrlCache = await QRCode.toDataURL(joinUrlCache, {
      margin: 1,
      width: 220,
      color: { dark: '#181d11', light: '#f4ebd9' }
    });
  } catch (err) {
    console.error('QR generation failed:', err);
  }
}
initJoinInfo().then(() => {
  server.listen(PORT, () => {
    console.log(`Tank Brawl server running on http://localhost:${PORT}`);
    console.log(`Mobile controller URL: ${joinUrlCache}`);
  });
});