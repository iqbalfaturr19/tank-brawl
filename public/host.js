const socket = io();

// Host state elements
const hostLobbyContainer = document.getElementById('host-lobby-container');
const arenaContainer = document.getElementById('arena-container');
const qrCodeImg = document.getElementById('qr-code-img');
const lanUrlLink = document.getElementById('lan-url-link');
const playersGrid = document.getElementById('players-grid');
const playerCountEl = document.getElementById('player-count');
const addBotBtn = document.getElementById('add-bot-btn');
const removeBotBtn = document.getElementById('remove-bot-btn');
const startMatchBtn = document.getElementById('start-match-btn');
const lobbyBtn = document.getElementById('lobby-btn');
const sfxToggleBtn = document.getElementById('sfx-toggle-btn');

const scoreboardPlayers = document.getElementById('scoreboard-players');
const gameCanvas = document.getElementById('gameCanvas');
const ctx = gameCanvas.getContext('2d');
const lobbyBgCanvas = document.getElementById('lobbyBgCanvas');
const lobbyCtx = lobbyBgCanvas ? lobbyBgCanvas.getContext('2d') : null;
const arenaOuterCanvas = document.getElementById('arenaOuterCanvas');
const outerCtx = arenaOuterCanvas ? arenaOuterCanvas.getContext('2d') : null;
const roundOverBanner = document.getElementById('round-over-banner');
const winnerTitle = document.getElementById('winner-title');
const winnerName = document.getElementById('winner-name');
const ammoHudBar = document.getElementById('ammo-hud-bar');
const battleLogList = document.getElementById('battle-log-list');

let currentGameState = 'lobby';
let currentMazeWalls = [];
let latestSnapshot = null;
let shakeTimer = 0;
let animTime = 0;
let fieldProps = [];
const tankTreadPhases = new Map();
const prevTankPositions = new Map();
const lastTrackStampPos = new Map();
const recentCraterStamps = [];
const ammoCardCache = new Map();
const prevAliveState = new Map();
const prevWeaponState = new Map();

// ============================================================================
// COMBAT LOG HELPER
// ============================================================================

function pushBattleLog(text, accentColor = '#ffd166') {
  if (!battleLogList) return;
  const li = document.createElement('li');
  li.className = 'battle-log-item';
  li.style.borderLeftColor = accentColor;
  li.textContent = text;
  battleLogList.prepend(li);

  while (battleLogList.children.length > 7) {
    battleLogList.removeChild(battleLogList.lastChild);
  }
}

function clearBattleLog() {
  if (battleLogList) battleLogList.innerHTML = '';
  prevAliveState.clear();
  prevWeaponState.clear();
}

function trackSnapshotEvents(snapshot) {
  if (!snapshot || !snapshot.tanks) return;

  for (const t of snapshot.tanks) {
    const wasAlive = prevAliveState.get(t.id);
    if (wasAlive === true && !t.alive) {
      pushBattleLog(`${t.name} hancur di arena!`, t.color);
    }
    prevAliveState.set(t.id, t.alive);

    const prevState = prevWeaponState.get(t.id) || { weapon: 'normal', rapid: false };
    const isRapid = (t.rapidTimer || 0) > 0;
    if (t.alive) {
      if (prevState.weapon !== 'laser' && t.weapon === 'laser') {
        pushBattleLog(`${t.name} mengambil LASER!`, '#ff758f');
      }
      if (!prevState.rapid && isRapid) {
        pushBattleLog(`${t.name} mengaktifkan RAPID FIRE!`, '#ffd166');
      }
    }
    prevWeaponState.set(t.id, { weapon: t.weapon, rapid: isRapid });
  }
}

// ============================================================================
// OUTER FOREST PERIMETER RENDERER (AREA DI LUAR CANVAS ARENA)
// ============================================================================

const outerForestBackdrop = (() => {
  if (!arenaOuterCanvas || !outerCtx) return null;

  const buffer = document.createElement('canvas');
  const bctx = buffer.getContext('2d');
  let fireflies = [];

  function build() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    arenaOuterCanvas.width = w;
    arenaOuterCanvas.height = h;
    buffer.width = w;
    buffer.height = h;

    // 1. Deep forest floor base
    const bgGrad = bctx.createRadialGradient(w * 0.5, h * 0.48, 120, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    bgGrad.addColorStop(0, '#374422');
    bgGrad.addColorStop(0.55, '#273118');
    bgGrad.addColorStop(1, '#161d0d');
    bctx.fillStyle = bgGrad;
    bctx.fillRect(0, 0, w, h);

    // 2. Subtle woodland moss & grass patches
    for (let i = 0; i < 95; i++) {
      const px = Math.random() * w;
      const py = Math.random() * h;
      const rx = 38 + Math.random() * 68;
      const ry = rx * (0.55 + Math.random() * 0.35);
      bctx.fillStyle = i % 2 === 0 ? 'rgba(64, 80, 38, 0.32)' : 'rgba(24, 32, 14, 0.35)';
      bctx.beginPath();
      bctx.ellipse(px, py, rx, ry, Math.random() * Math.PI, 0, Math.PI * 2);
      bctx.fill();
    }

    // 3. Dirt perimeter supply paths & tank tread marks leading to arena
    bctx.save();
    bctx.strokeStyle = 'rgba(130, 108, 66, 0.18)';
    bctx.lineWidth = 44;
    bctx.lineCap = 'round';
    bctx.beginPath();
    bctx.moveTo(0, h * 0.5);
    bctx.lineTo(w, h * 0.5);
    bctx.moveTo(w * 0.5, 0);
    bctx.lineTo(w * 0.5, h);
    bctx.stroke();

    // Tread tracks along horizontal & vertical camp roads
    bctx.fillStyle = 'rgba(20, 24, 12, 0.25)';
    for (let tx = 12; tx < w; tx += 14) {
      bctx.fillRect(tx, h * 0.5 - 14, 6, 4);
      bctx.fillRect(tx, h * 0.5 + 10, 6, 4);
    }
    for (let ty = 12; ty < h; ty += 14) {
      bctx.fillRect(w * 0.5 - 14, ty, 4, 6);
      bctx.fillRect(w * 0.5 + 10, ty, 4, 6);
    }
    bctx.restore();

    // 4. Outer perimeter sandbag bunkers & supply crates near screen edges
    const edgeBunkers = [
      { x: 56, y: h * 0.26, horiz: false },
      { x: 56, y: h * 0.74, horiz: false },
      { x: w - 56, y: h * 0.26, horiz: false },
      { x: w - 56, y: h * 0.74, horiz: false }
    ];
    for (const bk of edgeBunkers) {
      for (let k = -1; k <= 1; k++) {
        const bx = bk.x;
        const by = bk.y + k * 22;
        bctx.fillStyle = 'rgba(14, 18, 9, 0.45)';
        bctx.beginPath();
        bctx.roundRect(bx - 6, by - 8, 16, 20, 4);
        bctx.fill();

        bctx.fillStyle = '#8b7143';
        bctx.strokeStyle = '#241c10';
        bctx.lineWidth = 1.5;
        bctx.beginPath();
        bctx.roundRect(bx - 8, by - 11, 16, 20, 4);
        bctx.fill();
        bctx.stroke();
      }
    }

    // 5. Dense perimeter pine/oak canopies framing the screen border
    const safeHalfW = Math.min(w * 0.42, 545);
    const safeHalfH = Math.min(h * 0.43, 355);
    const trees = [];

    for (let attempt = 0; attempt < 260; attempt++) {
      const tx = Math.random() * w;
      const ty = Math.random() * h;

      // Keep center arena zone clear so trees frame the outer edges
      if (Math.abs(tx - w * 0.5) < safeHalfW && Math.abs(ty - h * 0.5) < safeHalfH) {
        continue;
      }

      const scale = 1.05 + Math.random() * 0.65;
      const r = 34 * scale;
      if (trees.some(other => Math.hypot(other.x - tx, other.y - ty) < r + other.r - 12)) {
        continue;
      }
      trees.push({ x: tx, y: ty, scale, r });
    }

    // Sort top-to-bottom for natural canopy overlap
    trees.sort((a, b) => a.y - b.y);

    for (const tr of trees) {
      bctx.save();
      bctx.translate(tr.x, tr.y);
      bctx.scale(tr.scale, tr.scale);

      // Ground shadow
      bctx.fillStyle = 'rgba(12, 16, 8, 0.42)';
      bctx.beginPath();
      bctx.ellipse(8, 12, 28, 20, 0.15, 0, Math.PI * 2);
      bctx.fill();

      // Base dark foliage
      bctx.fillStyle = '#234419';
      bctx.strokeStyle = '#11220b';
      bctx.lineWidth = 2;
      bctx.beginPath();
      bctx.arc(0, 0, 24, 0, Math.PI * 2);
      bctx.arc(-14, 5, 15, 0, Math.PI * 2);
      bctx.arc(14, 5, 15, 0, Math.PI * 2);
      bctx.arc(0, -12, 16, 0, Math.PI * 2);
      bctx.fill();
      bctx.stroke();

      // Mid leaf highlight
      bctx.fillStyle = '#336124';
      bctx.beginPath();
      bctx.arc(-3, -3, 18, 0, Math.PI * 2);
      bctx.arc(-11, 3, 10, 0, Math.PI * 2);
      bctx.arc(11, 2, 10, 0, Math.PI * 2);
      bctx.fill();

      // Top rim highlight
      bctx.fillStyle = '#478033';
      bctx.beginPath();
      bctx.arc(-6, -8, 10, 0, Math.PI * 2);
      bctx.fill();

      bctx.restore();
    }

    // 6. Subtle tactical grid & corner vignette
    bctx.strokeStyle = 'rgba(195, 214, 150, 0.035)';
    bctx.lineWidth = 1;
    for (let gx = 0; gx <= w; gx += 80) {
      bctx.beginPath();
      bctx.moveTo(gx, 0);
      bctx.lineTo(gx, h);
      bctx.stroke();
    }
    for (let gy = 0; gy <= h; gy += 80) {
      bctx.beginPath();
      bctx.moveTo(0, gy);
      bctx.lineTo(w, gy);
      bctx.stroke();
    }

    // Rebuild ambient forest fireflies/spores
    fireflies = Array.from({ length: 28 }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 1.3 + Math.random() * 1.8,
      speedX: (Math.random() - 0.5) * 14,
      speedY: -5 - Math.random() * 10,
      phase: Math.random() * Math.PI * 2
    }));
  }

  function render(dt, time) {
    const w = arenaOuterCanvas.width;
    const h = arenaOuterCanvas.height;
    outerCtx.drawImage(buffer, 0, 0);

    for (const f of fireflies) {
      f.x += f.speedX * dt;
      f.y += f.speedY * dt;
      if (f.y < -10) f.y = h + 10;
      if (f.x < -10) f.x = w + 10;
      if (f.x > w + 10) f.x = -10;

      const glow = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(time * 2.4 + f.phase));
      outerCtx.save();
      outerCtx.fillStyle = `rgba(255, 232, 133, ${glow.toFixed(2)})`;
      outerCtx.beginPath();
      outerCtx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      outerCtx.fill();
      outerCtx.restore();
    }
  }

  build();
  window.addEventListener('resize', build);
  return { build, render };
})();

// ============================================================================
// WEB AUDIO API SYNTH SFX
// ============================================================================

// ============================================================================
// WEB AUDIO API SYNTH SFX & BGM
// ============================================================================

const SoundFX = (() => {
  let audioCtx = null;
  let enabled = true;
  let bgmTimer = null;
  let bgmStep = 0;
  let desiredMode = 'lobby'; // 'lobby' | 'none'

  const LOBBY_BASS = [
    110.00, 110.00, 130.81, 146.83,
    110.00, 110.00, 164.81, 146.83,
    98.00,  98.00,  123.47, 130.81,
    110.00, 130.81, 146.83, 164.81
  ];

  const LOBBY_LEAD = [
    440.00, 0,      523.25, 587.33,
    659.25, 0,      587.33, 523.25,
    392.00, 0,      493.88, 523.25,
    440.00, 0,      329.63, 0
  ];

  function ensureContext() {
    if (!audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) audioCtx = new AudioCtx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function scheduleLobbyStep() {
    if (!enabled || desiredMode !== 'lobby') return;
    const ac = ensureContext();
    if (!ac || ac.state !== 'running') return;

    const now = ac.currentTime;
    const stepIdx = bgmStep % LOBBY_BASS.length;

    // 1. Tactical marching bass pulse
    const bassFreq = LOBBY_BASS[stepIdx];
    if (bassFreq > 0) {
      const osc = ac.createOscillator();
      const filter = ac.createBiquadFilter();
      const gain = ac.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(bassFreq, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(340, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.065, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    }

    // 2. Subtle military radio synth motif
    const leadFreq = LOBBY_LEAD[stepIdx];
    if (leadFreq > 0) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(leadFreq, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.032, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.29);
    }

    // 3. Soft snare/hat tick on off-beats
    if (stepIdx % 2 === 1) {
      const bufSize = Math.floor(ac.sampleRate * 0.045);
      const buf = ac.createBuffer(1, bufSize, ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / bufSize);
      }

      const noise = ac.createBufferSource();
      noise.buffer = buf;

      const hp = ac.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1800, now);

      const gain = ac.createGain();
      gain.gain.setValueAtTime(stepIdx % 4 === 3 ? 0.024 : 0.012, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

      noise.connect(hp);
      hp.connect(gain);
      gain.connect(ac.destination);
      noise.start(now);
    }

    bgmStep += 1;
  }

  function startLobbyBgm() {
    desiredMode = 'lobby';
    if (!enabled || bgmTimer) return;
    ensureContext();
    bgmTimer = setInterval(scheduleLobbyStep, 280);
  }

  function stopBgm() {
    desiredMode = 'none';
    if (bgmTimer) {
      clearInterval(bgmTimer);
      bgmTimer = null;
    }
  }

  function playVictoryFanfare(isDraw = false) {
    if (!enabled) return;
    const ac = ensureContext();
    if (!ac) return;

    const now = ac.currentTime;
    const notes = isDraw
      ? [
          { freq: 392.00, time: 0.00, dur: 0.16 },
          { freq: 349.23, time: 0.18, dur: 0.16 },
          { freq: 329.63, time: 0.36, dur: 0.38 }
        ]
      : [
          { freq: 523.25, time: 0.00, dur: 0.13 }, // C5
          { freq: 659.25, time: 0.13, dur: 0.13 }, // E5
          { freq: 783.99, time: 0.26, dur: 0.13 }, // G5
          { freq: 1046.50, time: 0.40, dur: 0.46 } // C6
        ];

    for (const n of notes) {
      const osc = ac.createOscillator();
      const filter = ac.createBiquadFilter();
      const gain = ac.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(n.freq, now + n.time);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, now + n.time);

      gain.gain.setValueAtTime(0.001, now + n.time);
      gain.gain.linearRampToValueAtTime(0.11, now + n.time + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.time + n.dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ac.destination);

      osc.start(now + n.time);
      osc.stop(now + n.time + n.dur + 0.02);
    }
  }

  function unlock() {
    ensureContext();
    if (enabled && desiredMode === 'lobby' && !bgmTimer) {
      bgmTimer = setInterval(scheduleLobbyStep, 280);
    }
  }

  function toggle() {
    enabled = !enabled;
    ensureContext();
    if (!enabled) {
      if (bgmTimer) {
        clearInterval(bgmTimer);
        bgmTimer = null;
      }
    } else if (desiredMode === 'lobby' && !bgmTimer) {
      bgmTimer = setInterval(scheduleLobbyStep, 280);
    }
    return enabled;
  }

  function play(type) {
    if (!enabled) return;
    const ac = ensureContext();
    if (!ac) return;

    const now = ac.currentTime;

    if (type === 'shoot') {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.exponentialRampToValueAtTime(75, now + 0.11);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.11);
    } else if (type === 'bounce') {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.05);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    } else if (type === 'laser') {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1150, now);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.24);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    } else if (type === 'pickup') {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(783.99, now + 0.075);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (type === 'hit') {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(50, now + 0.12);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (type === 'explosion') {
      const duration = 0.32;
      const bufferSize = Math.floor(ac.sampleRate * duration);
      const buffer = ac.createBuffer(1, bufferSize, ac.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
      }

      const noise = ac.createBufferSource();
      noise.buffer = buffer;

      const filter = ac.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(340, now);
      filter.frequency.exponentialRampToValueAtTime(65, now + duration);

      const gain = ac.createGain();
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ac.destination);
      noise.start(now);
    }
  }

  return { unlock, toggle, play, startLobbyBgm, stopBgm, playVictoryFanfare };
})();

window.addEventListener('pointerdown', () => SoundFX.unlock(), { once: true });
window.addEventListener('keydown', () => SoundFX.unlock(), { once: true });

if (sfxToggleBtn) {
  sfxToggleBtn.addEventListener('click', () => {
    const isOn = SoundFX.toggle();
    sfxToggleBtn.textContent = isOn ? 'SFX: ON' : 'SFX: OFF';
  });
}

// ============================================================================
// PROCEDURAL TERRAIN BUILDER & PERSISTENT BATTLE MARKS
// ============================================================================

const fieldFloorCanvas = document.createElement('canvas');
fieldFloorCanvas.width = gameCanvas.width;
fieldFloorCanvas.height = gameCanvas.height;

const battleMarksCanvas = document.createElement('canvas');
battleMarksCanvas.width = gameCanvas.width;
battleMarksCanvas.height = gameCanvas.height;
const bmCtx = battleMarksCanvas.getContext('2d');

function clearBattleMarks() {
  bmCtx.clearRect(0, 0, battleMarksCanvas.width, battleMarksCanvas.height);
  lastTrackStampPos.clear();
  recentCraterStamps.length = 0;
}

function stampTreadTracksTo(targetCtx, tank, trackMap = lastTrackStampPos) {
  if (!tank.alive) {
    trackMap.delete(tank.id);
    return;
  }

  const prev = trackMap.get(tank.id);
  if (!prev) {
    trackMap.set(tank.id, { x: tank.x, y: tank.y });
    return;
  }

  const dist = Math.hypot(tank.x - prev.x, tank.y - prev.y);
  if (dist < 5) return;

  trackMap.set(tank.id, { x: tank.x, y: tank.y });

  targetCtx.save();
  targetCtx.translate(tank.x, tank.y);
  targetCtx.rotate(tank.angle);

  targetCtx.fillStyle = 'rgba(54, 48, 28, 0.24)';
  targetCtx.fillRect(-10, -17, 4, 4);
  targetCtx.fillRect(-10, 13, 4, 4);

  targetCtx.restore();
}

function stampExplosionCraterTo(targetCtx, ex, nowSec, stampList = recentCraterStamps) {
  if (ex.color === '#06d6a0') return;

  for (let i = stampList.length - 1; i >= 0; i--) {
    const c = stampList[i];
    if (nowSec - c.time > 0.6) {
      stampList.splice(i, 1);
      continue;
    }
    if (Math.hypot(c.x - ex.x, c.y - ex.y) < 10) {
      return;
    }
  }

  stampList.push({ x: ex.x, y: ex.y, time: nowSec });

  const isTankBlast = ex.radius >= 24;
  const r = isTankBlast ? 26 : (ex.radius >= 12 ? 12 : 6);

  targetCtx.save();
  targetCtx.translate(ex.x, ex.y);

  const grad = targetCtx.createRadialGradient(0, 0, r * 0.15, 0, 0, r);
  grad.addColorStop(0, isTankBlast ? 'rgba(28, 24, 20, 0.68)' : 'rgba(38, 32, 24, 0.42)');
  grad.addColorStop(0.65, isTankBlast ? 'rgba(56, 46, 34, 0.35)' : 'rgba(56, 46, 34, 0.18)');
  grad.addColorStop(1, 'rgba(56, 46, 34, 0)');

  targetCtx.fillStyle = grad;
  targetCtx.beginPath();
  targetCtx.arc(0, 0, r, 0, Math.PI * 2);
  targetCtx.fill();

  if (ex.radius >= 12) {
    targetCtx.strokeStyle = isTankBlast ? 'rgba(26, 22, 18, 0.5)' : 'rgba(36, 30, 22, 0.32)';
    targetCtx.lineWidth = isTankBlast ? 1.8 : 1.1;
    const rays = isTankBlast ? 8 : 5;
    for (let k = 0; k < rays; k++) {
      const ang = (k / rays) * Math.PI * 2 + (ex.x % 1);
      targetCtx.beginPath();
      targetCtx.moveTo(Math.cos(ang) * (r * 0.2), Math.sin(ang) * (r * 0.2));
      targetCtx.lineTo(Math.cos(ang) * (r * 0.92), Math.sin(ang) * (r * 0.92));
      targetCtx.stroke();
    }
  }

  targetCtx.restore();
}

function buildTerrainBuffer(targetCanvas, walls) {
  const fctx = targetCanvas.getContext('2d');
  const w = targetCanvas.width;
  const h = targetCanvas.height;

  fctx.fillStyle = '#849948';
  fctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 80; i++) {
    const px = 40 + Math.random() * (w - 80);
    const py = 40 + Math.random() * (h - 80);
    const pr = 30 + Math.random() * 52;
    const rot = Math.random() * Math.PI;
    fctx.fillStyle = i % 2 === 0 ? 'rgba(114, 136, 56, 0.34)' : 'rgba(154, 174, 86, 0.28)';
    fctx.beginPath();
    fctx.ellipse(px, py, pr, pr * (0.55 + Math.random() * 0.4), rot, 0, Math.PI * 2);
    fctx.fill();
  }

  fctx.save();
  fctx.lineCap = 'round';
  fctx.lineJoin = 'round';

  const roadSamples = [];

  const drawCurvedDirtRoad = (p0, cp1, cp2, p1, width) => {
    const steps = 40;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      const bx =
        mt * mt * mt * p0.x +
        3 * mt * mt * t * cp1.x +
        3 * mt * t * t * cp2.x +
        t * t * t * p1.x;
      const by =
        mt * mt * mt * p0.y +
        3 * mt * mt * t * cp1.y +
        3 * mt * t * t * cp2.y +
        t * t * t * p1.y;
      roadSamples.push({ x: bx, y: by, halfWidth: width / 2 + 12 });
    }

    fctx.strokeStyle = 'rgba(176, 146, 88, 0.55)';
    fctx.lineWidth = width + 18;
    fctx.beginPath();
    fctx.moveTo(p0.x, p0.y);
    fctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, p1.x, p1.y);
    fctx.stroke();

    fctx.strokeStyle = '#dfbe7e';
    fctx.lineWidth = width;
    fctx.stroke();

    fctx.strokeStyle = 'rgba(158, 124, 68, 0.35)';
    fctx.lineWidth = 4;
    fctx.setLineDash([14, 10]);
    fctx.stroke();
    fctx.setLineDash([]);
  };

  const terrainMode = Math.floor(Math.random() * 4);

  if (terrainMode === 0) {
    drawCurvedDirtRoad(
      { x: 40, y: 120 + Math.random() * (h - 240) },
      { x: w * 0.33, y: 80 + Math.random() * (h - 160) },
      { x: w * 0.66, y: 80 + Math.random() * (h - 160) },
      { x: w - 40, y: 120 + Math.random() * (h - 240) },
      52 + Math.random() * 14
    );
  } else if (terrainMode === 1) {
    drawCurvedDirtRoad(
      { x: 160 + Math.random() * (w - 320), y: 40 },
      { x: 140 + Math.random() * (w - 280), y: h * 0.35 },
      { x: 140 + Math.random() * (w - 280), y: h * 0.65 },
      { x: 160 + Math.random() * (w - 320), y: h - 40 },
      50 + Math.random() * 14
    );
  } else if (terrainMode === 2) {
    const fromLeft = Math.random() < 0.5;
    const toTop = Math.random() < 0.5;
    drawCurvedDirtRoad(
      { x: fromLeft ? 40 : w - 40, y: 160 + Math.random() * (h - 320) },
      { x: w * 0.45, y: h * 0.45 },
      { x: w * 0.5, y: toTop ? h * 0.25 : h * 0.75 },
      { x: 220 + Math.random() * (w - 440), y: toTop ? 40 : h - 40 },
      50 + Math.random() * 12
    );
  }

  const placedClearings = [];
  const targetClearings =
    terrainMode === 3
      ? 3 + Math.floor(Math.random() * 2)
      : 1 + Math.floor(Math.random() * 2);

  let clearingAttempts = 0;
  while (placedClearings.length < targetClearings && clearingAttempts < 250) {
    clearingAttempts++;

    const rx = 52 + Math.random() * 40;
    const ry = 40 + Math.random() * 30;
    const maxR = Math.max(rx, ry);
    const cx = 135 + Math.random() * (w - 270);
    const cy = 115 + Math.random() * (h - 230);

    const overlapsClearing = placedClearings.some(
      other => Math.hypot(cx - other.cx, cy - other.cy) < maxR + other.maxR + 42
    );
    if (overlapsClearing) continue;

    const overlapsRoad = roadSamples.some(
      rs => Math.hypot(cx - rs.x, cy - rs.y) < maxR + rs.halfWidth + 24
    );
    if (overlapsRoad) continue;

    const overlapsWall = (walls || []).some(wall => {
      const wx = Math.max(wall.minX, Math.min(cx, wall.maxX));
      const wy = Math.max(wall.minY, Math.min(cy, wall.maxY));
      return Math.hypot(cx - wx, cy - wy) < maxR + 16;
    });
    if (overlapsWall) continue;

    const ang = Math.random() * Math.PI;
    placedClearings.push({ cx, cy, rx, ry, maxR, ang });

    fctx.fillStyle = 'rgba(176, 146, 88, 0.45)';
    fctx.beginPath();
    fctx.ellipse(cx, cy, rx + 12, ry + 10, ang, 0, Math.PI * 2);
    fctx.fill();

    fctx.fillStyle = '#dfbe7e';
    fctx.beginPath();
    fctx.ellipse(cx, cy, rx, ry, ang, 0, Math.PI * 2);
    fctx.fill();
  }

  for (let k = 0; k < 170; k++) {
    const gx = Math.random() * w;
    const gy = Math.random() * h;
    fctx.fillStyle = k % 2 === 0 ? 'rgba(118, 92, 52, 0.34)' : 'rgba(247, 232, 195, 0.4)';
    fctx.fillRect(gx, gy, 3, 2);
  }
  fctx.restore();

  for (let i = 0; i < 400; i++) {
    const gx = Math.random() * w;
    const gy = Math.random() * h;
    fctx.fillStyle = i % 3 === 0 ? 'rgba(92, 112, 42, 0.45)' : 'rgba(176, 196, 102, 0.32)';
    fctx.fillRect(gx, gy, 3, 2);

    if (i % 22 === 0) {
      fctx.fillStyle = i % 44 === 0 ? '#fff3bf' : '#ffffff';
      fctx.fillRect(gx + 2, gy - 2, 2, 2);
    }
  }

  const edgeGradTop = fctx.createLinearGradient(0, 0, 0, 36);
  edgeGradTop.addColorStop(0, 'rgba(34, 46, 16, 0.36)');
  edgeGradTop.addColorStop(1, 'rgba(34, 46, 16, 0)');
  fctx.fillStyle = edgeGradTop;
  fctx.fillRect(0, 0, w, 36);

  const edgeGradBot = fctx.createLinearGradient(0, h - 36, 0, h);
  edgeGradBot.addColorStop(0, 'rgba(34, 46, 16, 0)');
  edgeGradBot.addColorStop(1, 'rgba(34, 46, 16, 0.36)');
  fctx.fillStyle = edgeGradBot;
  fctx.fillRect(0, h - 36, w, 36);

  fctx.strokeStyle = 'rgba(42, 54, 18, 0.07)';
  fctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 80) {
    fctx.beginPath();
    fctx.moveTo(x, 0);
    fctx.lineTo(x, h);
    fctx.stroke();
  }
  for (let y = 0; y <= h; y += 80) {
    fctx.beginPath();
    fctx.moveTo(0, y);
    fctx.lineTo(w, y);
    fctx.stroke();
  }

  const generatedProps = [];
  const targetProps = Math.round((w * h) / 34000);
  let attempts = 0;

  while (generatedProps.length < targetProps && attempts < 650) {
    attempts++;

    const roll = Math.random();
    const kind = roll < 0.4 ? 'tree' : (roll < 0.72 ? 'bush' : 'rock');
    const scale = kind === 'tree' ? (0.85 + Math.random() * 0.35) : 1;
    const propRadius = kind === 'tree' ? 34 * scale : 17;

    const margin = kind === 'tree' ? 54 : 36;
    const px = margin + Math.random() * (w - margin * 2);
    const py = margin + Math.random() * (h - margin * 2);

    const hitsWall = (walls || []).some(wall => {
      const cx = Math.max(wall.minX, Math.min(px, wall.maxX));
      const cy = Math.max(wall.minY, Math.min(py, wall.maxY));
      return Math.hypot(px - cx, py - cy) < propRadius + 24;
    });
    if (hitsWall) continue;

    const hitsRoad = roadSamples.some(
      rs => Math.hypot(px - rs.x, py - rs.y) < propRadius + rs.halfWidth + 10
    );
    if (hitsRoad) continue;

    const hitsClearing = placedClearings.some(
      cl => Math.hypot(px - cl.cx, py - cl.cy) < propRadius + cl.maxR + 14
    );
    if (hitsClearing) continue;

    const hitsProp = generatedProps.some(
      other => Math.hypot(px - other.x, py - other.y) < propRadius + other.radius + 26
    );
    if (hitsProp) continue;

    generatedProps.push({ x: px, y: py, kind, scale, radius: propRadius });
  }

  return generatedProps;
}

function rebuildFieldTerrain(walls) {
  fieldProps = buildTerrainBuffer(fieldFloorCanvas, walls);
}

rebuildFieldTerrain([]);

// ============================================================================
// COLOR SHADING HELPER & BOTTOM AMMO HUD
// ============================================================================

function adjustHexColor(hex, amount) {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const num = parseInt(clean, 16);
  const r = Math.min(255, Math.max(0, ((num >> 16) & 255) + amount));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 255) + amount));
  const b = Math.min(255, Math.max(0, (num & 255) + amount));
  return `rgb(${r}, ${g}, ${b})`;
}

function buildMiniTankSvg(color) {
  const dark = adjustHexColor(color, -50);
  const light = adjustHexColor(color, 40);
  return `
    <svg class="ammo-tank-icon" viewBox="0 0 46 38" xmlns="http://www.w3.org/2000/svg">
      <rect x="3" y="2" width="34" height="7" rx="2.5" fill="#1b1d1a" stroke="#111" stroke-width="1.5"/>
      <rect x="3" y="29" width="34" height="7" rx="2.5" fill="#1b1d1a" stroke="#111" stroke-width="1.5"/>
      <polygon points="6,8 29,8 35,13 35,25 29,30 6,30" fill="${color}" stroke="#181512" stroke-width="2"/>
      <rect x="8" y="10" width="21" height="4" fill="${light}"/>
      <rect x="22" y="15.5" width="19" height="7" rx="1.5" fill="#706c65" stroke="#181512" stroke-width="1.8"/>
      <rect x="39" y="14.5" width="4" height="9" rx="1" fill="#36332f" stroke="#181512" stroke-width="1.5"/>
      <circle cx="19" cy="19" r="9" fill="${dark}" stroke="#181512" stroke-width="1.8"/>
      <circle cx="18.5" cy="19" r="7.2" fill="${color}" stroke="#181512" stroke-width="1.5"/>
      <circle cx="16.5" cy="16.5" r="3" fill="${light}"/>
    </svg>
  `;
}

function updateAmmoHud(tanks) {
  if (!ammoHudBar || !tanks) return;

  const activeIds = new Set(tanks.map(t => t.id));
  for (const [id, entry] of ammoCardCache.entries()) {
    if (!activeIds.has(id)) {
      entry.card.remove();
      ammoCardCache.delete(id);
    }
  }

  for (const t of tanks) {
    const maxAmmo = t.maxAmmo ?? 5;
    const ammo = Math.max(0, Math.min(maxAmmo, t.ammo ?? maxAmmo));
    const reloadDuration = t.reloadDuration || 1.6;
    const reloadTimer = Math.max(0, t.reloadTimer || 0);

    let entry = ammoCardCache.get(t.id);
    if (!entry) {
      const card = document.createElement('div');
      card.className = 'ammo-card';
      card.style.borderColor = t.color;

      let pipsHtml = '';
      for (let i = 0; i < maxAmmo; i++) {
        pipsHtml += '<span class="shell-pip loaded"></span>';
      }

      card.innerHTML = `
        ${buildMiniTankSvg(t.color)}
        <div class="ammo-details">
          <div class="ammo-header">
            <span class="ammo-player-name">${escapeHtml(t.name)}</span>
            <span class="ammo-status-text full">${ammo}/${maxAmmo}</span>
          </div>
          <div class="ammo-shells">${pipsHtml}</div>
          <div class="reload-track">
            <div class="reload-fill"></div>
          </div>
        </div>
      `;

      ammoHudBar.appendChild(card);
      entry = {
        card,
        statusEl: card.querySelector('.ammo-status-text'),
        pips: Array.from(card.querySelectorAll('.shell-pip')),
        fillEl: card.querySelector('.reload-fill')
      };
      ammoCardCache.set(t.id, entry);
    }

    entry.card.classList.toggle('eliminated', !t.alive);

    entry.pips.forEach((pip, idx) => {
      pip.classList.toggle('loaded', idx < ammo);
      pip.classList.toggle('reloading', idx === ammo && ammo < maxAmmo && t.alive);
    });

    if (!t.alive) {
      entry.statusEl.textContent = 'HANCUR';
      entry.statusEl.className = 'ammo-status-text';
      entry.fillEl.style.width = '0%';
      entry.fillEl.classList.remove('active');
    } else if (t.weapon === 'laser') {
      entry.statusEl.textContent = `LASER | ${ammo}/${maxAmmo}`;
      entry.statusEl.className = 'ammo-status-text laser';
      entry.fillEl.style.width = '100%';
      entry.fillEl.classList.remove('active');
    } else if (ammo < maxAmmo) {
      const progress = Math.max(0, Math.min(100, ((reloadDuration - reloadTimer) / reloadDuration) * 100));
      entry.statusEl.textContent = `${ammo}/${maxAmmo} (${reloadTimer.toFixed(1)}s)`;
      entry.statusEl.className = 'ammo-status-text';
      entry.fillEl.style.width = `${progress}%`;
      entry.fillEl.classList.add('active');
    } else {
      entry.statusEl.textContent = `${ammo}/${maxAmmo} SIAP`;
      entry.statusEl.className = 'ammo-status-text full';
      entry.fillEl.style.width = '100%';
      entry.fillEl.classList.remove('active');
    }
  }
}

// ============================================================================
// SOCKET.IO EVENT HANDLERS
// ============================================================================

socket.on('connect', () => {
  socket.emit('host:join');
});

socket.on('host:joined', (data) => {
  qrCodeImg.src = data.qrDataUrl;
  lanUrlLink.href = data.joinUrl;
  lanUrlLink.textContent = data.joinUrl;
  updatePlayersList(data.players);
  setGameStateUI(data.gameState);
});

socket.on('host:update_players', (data) => {
  updatePlayersList(data.players);
});

socket.on('game:started', (data) => {
  currentMazeWalls = data.mazeWalls || [];
  rebuildFieldTerrain(currentMazeWalls);
  clearBattleMarks();
  clearBattleLog();
  pushBattleLog('Pertempuran dimulai!', '#80ed99');
  setGameStateUI('playing');
  if (outerForestBackdrop) outerForestBackdrop.build();
});

socket.on('game:round_over', (data) => {
  if (data.roundWinner) {
    const isDraw = data.roundWinner.name === 'DRAW';
    winnerTitle.textContent = isDraw ? 'ROUND DRAW' : 'ROUND WINNER';
    winnerName.textContent = data.roundWinner.name;
    winnerName.style.color = data.roundWinner.color;
    roundOverBanner.style.display = 'block';
    SoundFX.playVictoryFanfare(isDraw);
    pushBattleLog(
      isDraw ? 'Ronde berakhir seri!' : `${data.roundWinner.name} menang ronde ini!`,
      data.roundWinner.color
    );
  }
  updateScoreboardScores(data.players);
});

socket.on('game:back_to_lobby', () => {
  roundOverBanner.style.display = 'none';
  setGameStateUI('lobby');
});

socket.on('game:sfx', (data) => {
  if (!data || !data.type) return;
  SoundFX.play(data.type);
  if (data.type === 'explosion') {
    shakeTimer = 0.25;
  }
});

socket.on('game:snapshot', (snapshot) => {
  latestSnapshot = snapshot;
  if (snapshot.gameState === 'playing') {
    roundOverBanner.style.display = 'none';
  }
  updateAmmoHud(snapshot.tanks);
  trackSnapshotEvents(snapshot);
});

function setGameStateUI(state) {
  currentGameState = state;
  if (state === 'playing' || state === 'round_over') {
    SoundFX.stopBgm();
    hostLobbyContainer.style.display = 'none';
    arenaContainer.style.display = 'flex';
  } else {
    arenaContainer.style.display = 'none';
    hostLobbyContainer.style.display = 'flex';
    roundOverBanner.style.display = 'none';
    SoundFX.startLobbyBgm();
  }
}

function updatePlayersList(players) {
  playerCountEl.textContent = players.length;
  playersGrid.innerHTML = '';

  for (let i = 0; i < 8; i++) {
    const slotEl = document.createElement('div');
    slotEl.className = 'player-slot';

    if (i < players.length) {
      const p = players[i];
      slotEl.classList.add('occupied');
      slotEl.style.borderColor = p.color;

      slotEl.innerHTML = `
        <div class="color-swatch" style="background-color: ${p.color};"></div>
        <div class="player-info">
          <span class="p-name">${escapeHtml(p.name)}</span>
          <span class="p-badge ${p.isBot ? 'badge-bot' : 'badge-player'}">${p.isBot ? 'BOT' : 'PLAYER'}</span>
        </div>
      `;
    } else {
      slotEl.classList.add('empty');
      slotEl.innerHTML = `<span class="empty-slot-text">Slot ${i + 1} (Waiting...)</span>`;
    }
    playersGrid.appendChild(slotEl);
  }

  if (players.length >= 2) {
    startMatchBtn.removeAttribute('disabled');
    startMatchBtn.textContent = 'START MATCH';
  } else {
    startMatchBtn.setAttribute('disabled', 'true');
    startMatchBtn.textContent = 'START MATCH (MIN 2 UNITS)';
  }

  scoreboardPlayers.innerHTML = '';
  players.forEach(p => {
    const card = document.createElement('div');
    card.className = 'score-card';
    card.innerHTML = `
      <div class="score-swatch" style="background-color: ${p.color};"></div>
      <span class="score-name">${escapeHtml(p.name)}</span>
      <span id="score-val-${p.id}" class="score-pts">0</span>
    `;
    scoreboardPlayers.appendChild(card);
  });
}

function updateScoreboardScores(playersData) {
  playersData.forEach(p => {
    const valEl = document.getElementById(`score-val-${p.id}`);
    if (valEl) valEl.textContent = p.score || 0;
  });
}

addBotBtn.addEventListener('click', () => { socket.emit('host:add_bot'); });
removeBotBtn.addEventListener('click', () => { socket.emit('host:remove_bot'); });
startMatchBtn.addEventListener('click', () => {
  if (!startMatchBtn.hasAttribute('disabled')) socket.emit('host:start_match');
});
lobbyBtn.addEventListener('click', () => { socket.emit('host:back_to_lobby'); });

// ============================================================================
// SMOOTH 2-BOUNCE AIM PREDICTION LINE
// ============================================================================

function rayIntersectWall(ox, oy, dx, dy, wall) {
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

function computeRicochetPreview(startX, startY, angle, walls, maxBounces = 2, maxLength = 250) {
  let ox = startX + Math.cos(angle) * 26;
  let oy = startY + Math.sin(angle) * 26;
  let dx = Math.cos(angle);
  let dy = Math.sin(angle);
  let remaining = maxLength;

  const points = [{ x: ox, y: oy }];

  for (let b = 0; b <= maxBounces && remaining > 0; b++) {
    let closestDist = Infinity;
    let hitWall = null;

    for (const w of walls || []) {
      const dist = rayIntersectWall(ox, oy, dx, dy, w);
      if (dist !== null && dist > 1 && dist < closestDist) {
        closestDist = dist;
        hitWall = w;
      }
    }

    if (hitWall && closestDist <= remaining) {
      const hx = ox + dx * closestDist;
      const hy = oy + dy * closestDist;
      points.push({ x: hx, y: hy });

      if (hitWall.isHorizontal) dy = -dy;
      else dx = -dx;

      ox = hx;
      oy = hy;
      remaining -= closestDist;
    } else {
      points.push({
        x: ox + dx * remaining,
        y: oy + dy * remaining
      });
      break;
    }
  }

  return points;
}

function drawAimPredictionLine(c, tank, walls) {
  if (!tank.alive || tank.laserChargeTimer > 0) return;

  const pts = computeRicochetPreview(tank.x, tank.y, tank.turretAngle, walls, 2, 250);
  if (pts.length < 2) return;

  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';

  c.strokeStyle = 'rgba(20, 24, 14, 0.42)';
  c.lineWidth = 3;
  c.setLineDash([5, 6]);
  c.beginPath();
  pts.forEach((p, idx) => {
    if (idx === 0) c.moveTo(p.x, p.y);
    else c.lineTo(p.x, p.y);
  });
  c.stroke();

  c.strokeStyle = tank.color;
  c.globalAlpha = 0.85;
  c.lineWidth = 2;
  c.stroke();

  c.setLineDash([]);
  c.globalAlpha = 0.9;
  for (let i = 1; i < pts.length - 1; i++) {
    c.beginPath();
    c.arc(pts[i].x, pts[i].y, 3, 0, Math.PI * 2);
    c.fillStyle = '#fff8eb';
    c.fill();
    c.strokeStyle = '#181512';
    c.lineWidth = 1.2;
    c.stroke();
  }

  c.restore();
}

// ============================================================================
// SMOOTH 2.5D FIELD BARRICADES (SANDBAGS & STONE WALLS)
// ============================================================================

function drawSmoothSandbagRow(c, x1, y1, x2, y2) {
  const isHoriz = Math.abs(y2 - y1) < 1;
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 1) return;

  const bagStep = 22;
  const count = Math.max(1, Math.round(len / bagStep));

  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const bx = x1 + (x2 - x1) * t;
    const by = y1 + (y2 - y1) * t;

    const bw = isHoriz ? 22 : 16;
    const bh = isHoriz ? 16 : 22;

    c.fillStyle = 'rgba(28, 36, 14, 0.32)';
    c.beginPath();
    c.roundRect(bx - bw / 2 + 4, by - bh / 2 + 5, bw, bh, 5);
    c.fill();

    c.fillStyle = '#85693d';
    c.strokeStyle = '#2c2214';
    c.lineWidth = 1.6;
    c.beginPath();
    c.roundRect(bx - bw / 2, by - bh / 2, bw, bh, 5);
    c.fill();
    c.stroke();

    const topY = by - bh / 2 - 6;
    c.fillStyle = '#c4a468';
    c.beginPath();
    c.roundRect(bx - bw / 2, topY, bw, bh, 5);
    c.fill();

    c.fillStyle = '#dec085';
    c.beginPath();
    c.roundRect(bx - bw / 2 + 2, topY + 2, bw - 4, 3, 2);
    c.fill();

    c.strokeStyle = '#8f7242';
    c.lineWidth = 1.2;
    c.beginPath();
    if (isHoriz) {
      c.moveTo(bx - bw / 2 + 3, topY + bh / 2);
      c.lineTo(bx + bw / 2 - 3, topY + bh / 2);
    } else {
      c.moveTo(bx, topY + 3);
      c.lineTo(bx, topY + bh - 3);
    }
    c.stroke();

    c.strokeStyle = '#2c2214';
    c.lineWidth = 1.6;
    c.beginPath();
    c.roundRect(bx - bw / 2, topY, bw, bh, 5);
    c.stroke();
  }
}

function drawSmoothStoneWall(c, w) {
  const halfThick = 8;
  const extrudeY = 9;
  const minX = Math.min(w.x1, w.x2) - halfThick;
  const minY = Math.min(w.y1, w.y2) - halfThick;
  const width = Math.abs(w.x2 - w.x1) + halfThick * 2;
  const height = Math.abs(w.y2 - w.y1) + halfThick * 2;

  c.fillStyle = 'rgba(28, 36, 14, 0.32)';
  c.beginPath();
  c.roundRect(minX + 5, minY + 7, width, height, 3);
  c.fill();

  c.fillStyle = '#5c6158';
  c.strokeStyle = '#2b2e28';
  c.lineWidth = 1.6;
  c.beginPath();
  c.roundRect(minX, minY, width, height, 3);
  c.fill();
  c.stroke();

  const topY = minY - extrudeY;
  c.fillStyle = '#8d9488';
  c.beginPath();
  c.roundRect(minX, topY, width, height, 3);
  c.fill();

  c.fillStyle = '#adb4a7';
  c.fillRect(minX + 2, topY + 1.5, width - 4, 3);

  c.strokeStyle = '#363a33';
  c.lineWidth = 1.6;
  c.beginPath();
  c.roundRect(minX, topY, width, height, 3);
  c.stroke();
}

function drawFieldBarricades(c, walls) {
  if (!walls || walls.length === 0) return;

  for (const w of walls) {
    if (w.material === 'sandbag') {
      drawSmoothSandbagRow(c, w.x1, w.y1, w.x2, w.y2);
    } else {
      drawSmoothStoneWall(c, w);
    }
  }
}

// ============================================================================
// TWO-LAYER FIELD PROPS (UNDER-TANK TRUNKS/ROCKS/BUSHES + OVER-TANK CANOPIES)
// ============================================================================

function drawFieldGroundProps(c, props) {
  if (!props || props.length === 0) return;

  for (const p of props) {
    c.save();
    c.translate(p.x, p.y);

    if (p.kind === 'tree') {
      const s = p.scale || 1;
      c.scale(s, s);

      c.fillStyle = 'rgba(24, 34, 12, 0.3)';
      c.beginPath();
      c.ellipse(9, 12, 26, 18, 0.1, 0, Math.PI * 2);
      c.fill();

      c.fillStyle = '#6e4726';
      c.strokeStyle = '#2e1d0f';
      c.lineWidth = 1.8;
      c.beginPath();
      c.roundRect(-6, -2, 12, 18, 3);
      c.fill();
      c.stroke();

      c.fillStyle = '#8f5e34';
      c.fillRect(-4, 0, 4, 14);
    } else if (p.kind === 'rock') {
      c.fillStyle = 'rgba(24, 34, 12, 0.28)';
      c.beginPath();
      c.ellipse(3, 5, 13, 8, 0, 0, Math.PI * 2);
      c.fill();

      c.fillStyle = '#7c8278';
      c.strokeStyle = '#2c3029';
      c.lineWidth = 1.6;
      c.beginPath();
      c.ellipse(-2, 0, 10, 7, -0.2, 0, Math.PI * 2);
      c.fill();
      c.stroke();

      c.fillStyle = '#9aa195';
      c.beginPath();
      c.ellipse(-4, -2, 5, 3, -0.2, 0, Math.PI * 2);
      c.fill();

      c.fillStyle = '#6b7067';
      c.beginPath();
      c.ellipse(7, 2, 6, 4.5, 0.3, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    } else {
      c.fillStyle = 'rgba(24, 34, 12, 0.26)';
      c.beginPath();
      c.ellipse(4, 6, 14, 9, 0, 0, Math.PI * 2);
      c.fill();

      c.fillStyle = '#42732d';
      c.strokeStyle = '#203815';
      c.lineWidth = 1.6;
      c.beginPath();
      c.arc(-6, 1, 8, 0, Math.PI * 2);
      c.arc(6, 1, 7.5, 0, Math.PI * 2);
      c.arc(0, -4, 8.5, 0, Math.PI * 2);
      c.fill();
      c.stroke();

      c.fillStyle = '#649e47';
      c.beginPath();
      c.arc(-2, -5, 5, 0, Math.PI * 2);
      c.fill();
    }

    c.restore();
  }
}

function drawTreeCanopies(c, props, tanks) {
  if (!props || props.length === 0) return;

  for (const p of props) {
    if (p.kind !== 'tree') continue;

    const s = p.scale || 1;
    const canopyCenterY = p.y - 12 * s;

    const tankUnderneath = (tanks || []).some(
      t => t.alive && Math.hypot(t.x - p.x, t.y - canopyCenterY) < 46 * s
    );

    c.save();
    c.translate(p.x, canopyCenterY);
    c.scale(s, s);
    if (tankUnderneath) {
      c.globalAlpha = 0.42;
    }

    c.fillStyle = '#336125';
    c.strokeStyle = '#193311';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(0, 0, 23, 0, Math.PI * 2);
    c.arc(-13, 5, 14, 0, Math.PI * 2);
    c.arc(13, 5, 14, 0, Math.PI * 2);
    c.arc(0, -11, 15, 0, Math.PI * 2);
    c.fill();
    c.stroke();

    c.fillStyle = '#4c8737';
    c.beginPath();
    c.arc(-3, -3, 17, 0, Math.PI * 2);
    c.arc(-11, 3, 10, 0, Math.PI * 2);
    c.arc(10, 2, 10, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = '#6eb053';
    c.beginPath();
    c.arc(-6, -8, 10, 0, Math.PI * 2);
    c.arc(-13, -1, 6, 0, Math.PI * 2);
    c.fill();

    c.restore();
  }
}

// ============================================================================
// SMOOTH SUPPLY CRATES
// ============================================================================

function drawSupplyCrate(c, crate, time) {
  const pulse = 1 + Math.sin(time * 5) * 0.05;
  const size = 28;
  const half = size / 2;

  c.save();
  c.translate(crate.x, crate.y);

  c.fillStyle = 'rgba(28, 36, 14, 0.35)';
  c.fillRect(-half + 4, -half + 5, size, size);

  c.scale(pulse, pulse);

  c.fillStyle = '#9c6635';
  c.strokeStyle = '#3b240f';
  c.lineWidth = 2;
  c.fillRect(-half, -half, size, size);
  c.strokeRect(-half, -half, size, size);

  let badgeBg = '#2b3123';
  let label = '?';
  let labelColor = '#ffffff';

  if (crate.type === 'laser') {
    badgeBg = '#b81d48';
    label = 'L';
    labelColor = '#ffe3ec';
  } else if (crate.type === 'rapid') {
    badgeBg = '#c97a0c';
    label = 'R';
    labelColor = '#fff3bf';
  } else if (crate.type === 'repair') {
    badgeBg = '#1f7a4c';
    label = '+';
    labelColor = '#d3f9d8';
  }

  c.fillStyle = badgeBg;
  c.fillRect(-half + 4, -half + 4, size - 8, size - 8);

  c.fillStyle = labelColor;
  c.font = '900 15px sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(label, 0, 1);

  c.restore();
}

// ============================================================================
// SMOOTH 2.5D TANK RENDERER (WITH ANIMATED TREADS & SPINNING WHEELS)
// ============================================================================

function drawToyTank(c, t, time) {
  c.save();
  c.translate(t.x, t.y);

  if (!t.alive) {
    c.rotate(t.angle);
    c.fillStyle = 'rgba(0, 0, 0, 0.25)';
    c.beginPath();
    c.roundRect(-18, -12, 40, 28, 4);
    c.fill();

    c.fillStyle = '#47433e';
    c.strokeStyle = '#24211d';
    c.lineWidth = 2.2;
    c.beginPath();
    c.roundRect(-20, -14, 40, 28, 4);
    c.fill();
    c.stroke();

    c.strokeStyle = '#1c1917';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(-9, -7);
    c.lineTo(9, 7);
    c.moveTo(9, -7);
    c.lineTo(-9, 7);
    c.stroke();
    c.restore();
    return;
  }

  if (t.rapidTimer > 0) {
    c.save();
    c.beginPath();
    c.arc(0, 0, 25 + Math.sin(time * 12) * 2, 0, Math.PI * 2);
    c.strokeStyle = 'rgba(230, 155, 20, 0.88)';
    c.lineWidth = 3;
    c.setLineDash([6, 4]);
    c.stroke();
    c.restore();
  }

  c.save();
  c.translate(4, 6);
  c.rotate(t.angle);
  c.fillStyle = 'rgba(28, 36, 14, 0.35)';
  c.beginPath();
  c.roundRect(-21, -18, 42, 36, 5);
  c.fill();
  c.restore();

  let treadPhase = tankTreadPhases.get(t.id) || 0;
  const prevPos = prevTankPositions.get(t.id);
  if (prevPos && t.alive) {
    const dx = t.x - prevPos.x;
    const dy = t.y - prevPos.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.02) {
      const fx = Math.cos(t.angle);
      const fy = Math.sin(t.angle);
      const dir = (dx * fx + dy * fy) >= 0 ? 1 : -1;
      treadPhase = (treadPhase + dist * 0.9 * dir) % 7;
      if (treadPhase < 0) treadPhase += 7;
    }
  }
  prevTankPositions.set(t.id, { x: t.x, y: t.y });
  tankTreadPhases.set(t.id, treadPhase);

  const hullDark = adjustHexColor(t.color, -55);
  const hullLight = adjustHexColor(t.color, 45);

  c.save();
  c.rotate(t.angle);

  c.fillStyle = '#1b1d1a';
  c.strokeStyle = '#111210';
  c.lineWidth = 2;
  c.beginPath();
  c.roundRect(-21, -19, 42, 8, 3);
  c.roundRect(-21, 11, 42, 8, 3);
  c.fill();
  c.stroke();

  const wheelAngle = (treadPhase / 7) * Math.PI * 2;
  for (let wx = -14; wx <= 14; wx += 7) {
    for (const wy of [-15, 15]) {
      c.save();
      c.translate(wx, wy);
      c.rotate(wheelAngle);

      c.beginPath();
      c.arc(0, 0, 2.8, 0, Math.PI * 2);
      c.fillStyle = '#454942';
      c.fill();

      c.strokeStyle = '#e2e8dc';
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(-2.4, 0);
      c.lineTo(2.4, 0);
      c.stroke();

      c.restore();
    }
  }

  c.save();
  c.beginPath();
  c.rect(-19.5, -18.5, 39, 7);
  c.rect(-19.5, 11.5, 39, 7);
  c.clip();

  const spacing = 7;
  for (let baseX = -24; baseX <= 24; baseX += spacing) {
    const cx = baseX + treadPhase;
    c.fillStyle = '#9aa195';
    c.fillRect(cx, -18.5, 3.6, 7);
    c.fillRect(cx, 11.5, 3.6, 7);

    c.fillStyle = '#d8dfd2';
    c.fillRect(cx, -18.5, 3.6, 2);
    c.fillRect(cx, 11.5, 3.6, 2);
  }
  c.restore();

  c.fillStyle = t.color;
  c.strokeStyle = '#181512';
  c.lineWidth = 2.2;
  c.beginPath();
  c.moveTo(-17, -11);
  c.lineTo(12, -11);
  c.lineTo(18, -6);
  c.lineTo(18, 6);
  c.lineTo(12, 11);
  c.lineTo(-17, 11);
  c.closePath();
  c.fill();
  c.stroke();

  c.fillStyle = hullDark;
  c.fillRect(-15, 4, 31, 5);

  c.fillStyle = hullLight;
  c.fillRect(-15, -9, 29, 4);

  c.strokeStyle = hullDark;
  c.lineWidth = 1.5;
  for (let vx = -14; vx <= -8; vx += 3) {
    c.beginPath();
    c.moveTo(vx, -6);
    c.lineTo(vx, 6);
    c.stroke();
  }

  c.restore();

  if (t.laserChargeTimer > 0) {
    c.save();
    c.rotate(t.laserAimAngle);
    c.strokeStyle = 'rgba(220, 38, 38, 0.88)';
    c.lineWidth = 2;
    c.setLineDash([8, 6]);
    c.beginPath();
    c.moveTo(24, 0);
    c.lineTo(420, 0);
    c.stroke();
    c.restore();
  }

  c.save();
  c.rotate(t.turretAngle);

  const recoil = t.recoilOffset || 0;
  const isLaserArmed = t.weapon === 'laser';

  c.fillStyle = 'rgba(28, 36, 14, 0.28)';
  c.fillRect(6 - recoil, -1.5, 24, 9);

  c.fillStyle = isLaserArmed ? '#d62828' : '#635f59';
  c.strokeStyle = '#181512';
  c.lineWidth = 2;
  c.fillRect(5 - recoil, -4.2, 23, 8.4);
  c.strokeRect(5 - recoil, -4.2, 23, 8.4);

  c.fillStyle = isLaserArmed ? '#ff758f' : '#9c968e';
  c.fillRect(6 - recoil, -3.2, 21, 2.2);

  c.fillStyle = isLaserArmed ? '#ffb3c1' : '#36332f';
  c.fillRect(25 - recoil, -5.5, 5, 11);
  c.strokeRect(25 - recoil, -5.5, 5, 11);

  c.beginPath();
  c.arc(0, 0, 12.2, 0, Math.PI * 2);
  c.fillStyle = hullDark;
  c.fill();
  c.lineWidth = 2;
  c.strokeStyle = '#181512';
  c.stroke();

  c.beginPath();
  c.arc(-0.5, 0, 10.2, 0, Math.PI * 2);
  c.fillStyle = t.color;
  c.fill();
  c.lineWidth = 1.8;
  c.strokeStyle = '#181512';
  c.stroke();

  c.beginPath();
  c.arc(-3, -3, 4.5, 0, Math.PI * 2);
  c.fillStyle = hullLight;
  c.fill();

  c.beginPath();
  c.arc(1.5, 0, 3.2, 0, Math.PI * 2);
  c.fillStyle = hullDark;
  c.fill();
  c.lineWidth = 1.2;
  c.strokeStyle = '#181512';
  c.stroke();

  c.restore();

  if (!t.hideHudTag) {
    c.save();
    c.translate(0, 24);

    c.fillStyle = '#1f1c18';
    c.fillRect(-26, 0, 52, 8);
    c.strokeStyle = '#f7eedc';
    c.lineWidth = 1.2;
    c.strokeRect(-26, 0, 52, 8);

    const hpPercent = Math.max(0, t.hp / t.maxHp);
    c.fillStyle = hpPercent > 0.5 ? '#2b9348' : (hpPercent > 0.25 ? '#e09f3e' : '#d62828');
    c.fillRect(-24.5, 1.5, 49 * hpPercent, 5);

    c.font = '900 11px sans-serif';
    c.textAlign = 'center';
    c.lineWidth = 3;
    c.strokeStyle = '#1f1c18';
    c.strokeText(t.name, 0, 20);
    c.fillStyle = '#fff8eb';
    c.fillText(t.name, 0, 20);

    c.restore();
  }

  c.restore();
}

// ============================================================================
// CLIENT-SIDE LOBBY BACKGROUND ATTRACT-MODE DEMO BATTLE
// ============================================================================

const lobbyDemo = (() => {
  if (!lobbyBgCanvas || !lobbyCtx) return null;

  const W = lobbyBgCanvas.width;
  const H = lobbyBgCanvas.height;

  const floorCanvas = document.createElement('canvas');
  floorCanvas.width = W;
  floorCanvas.height = H;

  const marksCanvas = document.createElement('canvas');
  marksCanvas.width = W;
  marksCanvas.height = H;
  const mCtx = marksCanvas.getContext('2d');

  const trackMap = new Map();
  const craterStamps = [];

  let walls = [];
  let props = [];
  let tanks = [];
  let shells = [];
  let puffs = [];
  let resetTimer = 36;

  const DEMO_UNITS = [
    { id: 'demo_0', name: 'ALPHA', color: '#06d6a0' },
    { id: 'demo_1', name: 'BRAVO', color: '#ef476f' },
    { id: 'demo_2', name: 'CHARLIE', color: '#3a86ff' },
    { id: 'demo_3', name: 'DELTA', color: '#ffd166' }
  ];

  function makeSeg(x1, y1, x2, y2, material) {
    return {
      x1,
      y1,
      x2,
      y2,
      isHorizontal: Math.abs(y2 - y1) < 1,
      material,
      minX: Math.min(x1, x2),
      maxX: Math.max(x1, x2),
      minY: Math.min(y1, y2),
      maxY: Math.max(y1, y2)
    };
  }

  function hitsWall(cx, cy, r, pad = 7) {
    for (const w of walls) {
      const kx = Math.max(w.minX, Math.min(cx, w.maxX));
      const ky = Math.max(w.minY, Math.min(cy, w.maxY));
      if (Math.hypot(cx - kx, cy - ky) < r + pad) return true;
    }
    return false;
  }

  function safeSpot(others) {
    for (let i = 0; i < 200; i++) {
      const x = 90 + Math.random() * (W - 180);
      const y = 90 + Math.random() * (H - 180);
      if (hitsWall(x, y, 18, 18)) continue;
      if (others.some(o => Math.hypot(o.x - x, o.y - y) < 160)) continue;
      return { x, y };
    }
    return { x: W / 2, y: H / 2 };
  }

  function initArena() {
    walls = [
      makeSeg(0, 0, W, 0, 'stone'),
      makeSeg(0, H, W, H, 'stone'),
      makeSeg(0, 0, 0, H, 'stone'),
      makeSeg(W, 0, W, H, 'stone')
    ];

    const anchors = [];
    for (let x = 180; x <= W - 180; x += 150) {
      for (let y = 150; y <= H - 150; y += 140) {
        anchors.push({ x, y });
      }
    }
    for (let i = anchors.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [anchors[i], anchors[j]] = [anchors[j], anchors[i]];
    }

    const placed = [];
    for (const pt of anchors) {
      if (placed.length >= 8) break;
      if (placed.some(p => Math.hypot(p.x - pt.x, p.y - pt.y) < 170)) continue;
      placed.push(pt);

      const mat = Math.random() < 0.5 ? 'sandbag' : 'stone';
      const roll = Math.random();
      if (roll < 0.35) {
        walls.push(makeSeg(pt.x - 45, pt.y, pt.x + 45, pt.y, mat));
      } else if (roll < 0.7) {
        walls.push(makeSeg(pt.x, pt.y - 45, pt.x, pt.y + 45, mat));
      } else {
        const dx = Math.random() < 0.5 ? 80 : -80;
        const dy = Math.random() < 0.5 ? 80 : -80;
        walls.push(makeSeg(pt.x, pt.y, pt.x + dx, pt.y, mat));
        walls.push(makeSeg(pt.x, pt.y, pt.x, pt.y + dy, mat));
      }
    }

    props = buildTerrainBuffer(floorCanvas, walls);
    mCtx.clearRect(0, 0, W, H);
    trackMap.clear();
    craterStamps.length = 0;
    shells = [];
    puffs = [];

    const spots = [];
    tanks = DEMO_UNITS.map(u => {
      const pt = safeSpot(spots);
      spots.push(pt);
      prevTankPositions.delete(u.id);
      const ang = Math.random() * Math.PI * 2;
      return {
        ...u,
        x: pt.x,
        y: pt.y,
        angle: ang,
        turretAngle: ang,
        alive: true,
        hp: 100,
        maxHp: 100,
        weapon: 'normal',
        rapidTimer: 0,
        laserChargeTimer: 0,
        recoilOffset: 0,
        hideHudTag: true,
        wanderAngle: ang,
        dirTimer: 0.8 + Math.random() * 1.4,
        fireTimer: 0.7 + Math.random() * 1.2,
        respawnTimer: 0
      };
    });
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function step(dt, nowSec) {
    resetTimer -= dt;
    if (resetTimer <= 0) {
      resetTimer = 36;
      initArena();
      return;
    }

    for (const t of tanks) {
      if (!t.alive) {
        t.respawnTimer -= dt;
        if (t.respawnTimer <= 0) {
          const others = tanks.filter(o => o.alive).map(o => ({ x: o.x, y: o.y }));
          const pt = safeSpot(others);
          prevTankPositions.delete(t.id);
          t.x = pt.x;
          t.y = pt.y;
          t.alive = true;
          t.hp = 100;
          t.recoilOffset = 0;
          t.fireTimer = 1.0;
        }
        continue;
      }

      if (t.recoilOffset > 0) {
        t.recoilOffset = Math.max(0, t.recoilOffset - 28 * dt);
      }

      t.dirTimer -= dt;
      const aheadX = t.x + Math.cos(t.wanderAngle) * 52;
      const aheadY = t.y + Math.sin(t.wanderAngle) * 52;
      if (t.dirTimer <= 0 || hitsWall(aheadX, aheadY, 18, 14)) {
        t.wanderAngle = Math.random() * Math.PI * 2;
        t.dirTimer = 1.0 + Math.random() * 1.6;
      }

      const turnDiff = wrapAngle(t.wanderAngle - t.angle);
      t.angle += Math.sign(turnDiff) * Math.min(Math.abs(turnDiff), 5.5 * dt);

      const speed = 115;
      const nx = t.x + Math.cos(t.angle) * speed * dt;
      const ny = t.y + Math.sin(t.angle) * speed * dt;
      if (!hitsWall(nx, t.y, 18, 7)) t.x = nx;
      if (!hitsWall(t.x, ny, 18, 7)) t.y = ny;

      stampTreadTracksTo(mCtx, t, trackMap);

      let target = null;
      let bestDist = Infinity;
      for (const other of tanks) {
        if (other.id === t.id || !other.alive) continue;
        const d = Math.hypot(other.x - t.x, other.y - t.y);
        if (d < bestDist) {
          bestDist = d;
          target = other;
        }
      }

      if (target) {
        const desiredTurret = Math.atan2(target.y - t.y, target.x - t.x);
        const tDiff = wrapAngle(desiredTurret - t.turretAngle);
        t.turretAngle += Math.sign(tDiff) * Math.min(Math.abs(tDiff), 3.2 * dt);

        t.fireTimer -= dt;
        if (t.fireTimer <= 0 && Math.abs(tDiff) < 0.28 && bestDist < 620) {
          t.fireTimer = 1.1 + Math.random() * 1.1;
          t.recoilOffset = 5;
          const bx = t.x + Math.cos(t.turretAngle) * 26;
          const by = t.y + Math.sin(t.turretAngle) * 26;
          if (!hitsWall(bx, by, 5, 3)) {
            shells.push({
              ownerId: t.id,
              color: t.color,
              x: bx,
              y: by,
              vx: Math.cos(t.turretAngle) * 340,
              vy: Math.sin(t.turretAngle) * 340,
              radius: 5,
              bounces: 0,
              life: 4.0
            });
          }
        }
      }
    }

    for (let i = shells.length - 1; i >= 0; i--) {
      const b = shells[i];
      b.life -= dt;
      if (b.life <= 0) {
        shells.splice(i, 1);
        continue;
      }

      const nextX = b.x + b.vx * dt;
      if (hitsWall(nextX, b.y, b.radius, 6)) {
        b.vx = -b.vx;
        b.bounces += 1;
      } else {
        b.x = nextX;
      }

      const nextY = b.y + b.vy * dt;
      if (hitsWall(b.x, nextY, b.radius, 6)) {
        b.vy = -b.vy;
        b.bounces += 1;
      } else {
        b.y = nextY;
      }

      if (b.bounces > 3) {
        const puff = { x: b.x, y: b.y, radius: 10, color: b.color, life: 0.25 };
        puffs.push(puff);
        stampExplosionCraterTo(mCtx, puff, nowSec, craterStamps);
        shells.splice(i, 1);
        continue;
      }

      let hit = false;
      for (const t of tanks) {
        if (!t.alive) continue;
        if (t.id === b.ownerId && b.bounces === 0 && b.life > 3.8) continue;
        if (Math.hypot(t.x - b.x, t.y - b.y) <= 23) {
          t.hp -= 35;
          hit = true;
          if (t.hp <= 0) {
            t.alive = false;
            t.respawnTimer = 2.6;
            const blast = { x: t.x, y: t.y, radius: 34, color: t.color, life: 0.4 };
            puffs.push(blast);
            stampExplosionCraterTo(mCtx, blast, nowSec, craterStamps);
          } else {
            const spark = { x: t.x, y: t.y, radius: 14, color: t.color, life: 0.3 };
            puffs.push(spark);
            stampExplosionCraterTo(mCtx, spark, nowSec, craterStamps);
          }
          break;
        }
      }

      if (hit) shells.splice(i, 1);
    }

    for (let i = puffs.length - 1; i >= 0; i--) {
      puffs[i].life -= dt;
      if (puffs[i].life <= 0) puffs.splice(i, 1);
    }
  }

  function render(nowSec) {
    lobbyCtx.drawImage(floorCanvas, 0, 0);
    lobbyCtx.drawImage(marksCanvas, 0, 0);

    drawFieldGroundProps(lobbyCtx, props);
    drawFieldBarricades(lobbyCtx, walls);

    for (const b of shells) {
      lobbyCtx.save();
      const speed = Math.hypot(b.vx, b.vy) || 1;
      lobbyCtx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      lobbyCtx.lineWidth = b.radius * 1.4;
      lobbyCtx.lineCap = 'round';
      lobbyCtx.beginPath();
      lobbyCtx.moveTo(b.x, b.y);
      lobbyCtx.lineTo(b.x - (b.vx / speed) * 14, b.y - (b.vy / speed) * 14);
      lobbyCtx.stroke();

      lobbyCtx.beginPath();
      lobbyCtx.arc(b.x, b.y, b.radius + 1, 0, Math.PI * 2);
      lobbyCtx.fillStyle = b.color;
      lobbyCtx.fill();
      lobbyCtx.lineWidth = 1.8;
      lobbyCtx.strokeStyle = '#1c1915';
      lobbyCtx.stroke();
      lobbyCtx.restore();
    }

    for (const t of tanks) {
      drawToyTank(lobbyCtx, t, nowSec);
    }

    drawTreeCanopies(lobbyCtx, props, tanks);

    for (const ex of puffs) {
      const progress = Math.max(0, Math.min(1, ex.life / 0.4));
      const r = ex.radius * (1.25 - progress * 0.45);
      lobbyCtx.save();
      lobbyCtx.globalAlpha = progress;
      lobbyCtx.beginPath();
      lobbyCtx.arc(ex.x, ex.y, r, 0, Math.PI * 2);
      lobbyCtx.fillStyle = '#3d352e';
      lobbyCtx.fill();
      lobbyCtx.beginPath();
      lobbyCtx.arc(ex.x, ex.y, r * 0.65, 0, Math.PI * 2);
      lobbyCtx.fillStyle = '#f77f00';
      lobbyCtx.fill();
      lobbyCtx.restore();
    }
  }

  initArena();
  return { step, render };
})();

// ============================================================================
// MAIN RENDER LOOP (LOBBY DEMO OR ACTIVE ARENA)
// ============================================================================

function renderGame() {
  const dt = 1 / 60;
  animTime += dt;

  if (currentGameState === 'lobby') {
    if (lobbyDemo) {
      lobbyDemo.step(dt, animTime);
      lobbyDemo.render(animTime);
    }
    requestAnimationFrame(renderGame);
    return;
  }

  if (outerForestBackdrop) {
    outerForestBackdrop.render(dt, animTime);
  }

  ctx.save();

  if (shakeTimer > 0) {
    shakeTimer = Math.max(0, shakeTimer - dt);
    const mag = 6 * (shakeTimer / 0.25);
    ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
  }

  ctx.drawImage(fieldFloorCanvas, 0, 0);

  if (latestSnapshot) {
    if (latestSnapshot.tanks) {
      for (const t of latestSnapshot.tanks) {
        stampTreadTracksTo(bmCtx, t, lastTrackStampPos);
      }
    }
    if (latestSnapshot.explosions) {
      for (const ex of latestSnapshot.explosions) {
        stampExplosionCraterTo(bmCtx, ex, animTime, recentCraterStamps);
      }
    }
  }
  ctx.drawImage(battleMarksCanvas, 0, 0);

  drawFieldGroundProps(ctx, fieldProps);
  drawFieldBarricades(ctx, currentMazeWalls);

  if (!latestSnapshot) {
    drawTreeCanopies(ctx, fieldProps, []);
    ctx.restore();
    requestAnimationFrame(renderGame);
    return;
  }

  if (latestSnapshot.crates) {
    for (const crate of latestSnapshot.crates) {
      drawSupplyCrate(ctx, crate, animTime);
    }
  }

  if (latestSnapshot.bullets) {
    for (const b of latestSnapshot.bullets) {
      ctx.save();

      const speed = Math.hypot(b.vx || 0, b.vy || 0) || 1;
      const nx = (b.vx || 0) / speed;
      const ny = (b.vy || 0) / speed;

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.lineWidth = b.radius * 1.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - nx * 14, b.y - ny * 14);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius + 1, 0, Math.PI * 2);
      ctx.fillStyle = b.color;
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#1c1915';
      ctx.stroke();

      ctx.restore();
    }
  }

  if (latestSnapshot.tanks) {
    for (const t of latestSnapshot.tanks) {
      if (!t.id.startsWith('bot_')) {
        drawAimPredictionLine(ctx, t, currentMazeWalls);
      }
    }
  }

  if (latestSnapshot.laserBeams) {
    for (const beam of latestSnapshot.laserBeams) {
      if (!beam.segments || beam.segments.length === 0) continue;
      const alpha = Math.max(0, Math.min(1, beam.life / 0.25));

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = `rgba(220, 38, 38, ${alpha * 0.55})`;
      ctx.lineWidth = 12 * alpha;
      ctx.beginPath();
      beam.segments.forEach((seg, idx) => {
        if (idx === 0) ctx.moveTo(seg.x1, seg.y1);
        else ctx.lineTo(seg.x2, seg.y2);
      });
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 241, 242, ${alpha})`;
      ctx.lineWidth = 4 * alpha;
      ctx.stroke();

      ctx.restore();
    }
  }

  if (latestSnapshot.tanks) {
    for (const t of latestSnapshot.tanks) {
      drawToyTank(ctx, t, animTime);
    }
  }

  drawTreeCanopies(ctx, fieldProps, latestSnapshot.tanks);

  if (latestSnapshot.explosions) {
    for (const ex of latestSnapshot.explosions) {
      const progress = Math.max(0, Math.min(1, ex.life / 0.4));
      const r = ex.radius * (1.25 - progress * 0.45);

      ctx.save();
      ctx.globalAlpha = progress;

      ctx.beginPath();
      ctx.arc(ex.x, ex.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#3d352e';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(ex.x, ex.y, r * 0.65, 0, Math.PI * 2);
      ctx.fillStyle = ex.color === '#06d6a0' ? '#2b9348' : '#f77f00';
      ctx.fill();

      ctx.restore();
    }
  }

  ctx.restore();
  requestAnimationFrame(renderGame);
}

requestAnimationFrame(renderGame);

function escapeHtml(str) {
  return str.replace(/[&<>'"]/g,
    tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
  );
}