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

const players = new Map();
let hostSocketId = null;
let gameState = 'lobby';

function assignAvailableColor() {
  const usedColors = new Set([...players.values()].map(p => p.color));
  for (const c of COLOR_PALETTE) {
    if (!usedColors.has(c.hex)) return c.hex;
  }
  return COLOR_PALETTE[0].hex;
}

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
      id: socket.id, name, color, isBot: false,
      hp: 100, maxHp: 100,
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
    const botId = `bot_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;

    const botData = {
      id: botId, name: botName, color, isBot: true,
      hp: 100, maxHp: 100,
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
      console.log(`[Bot] Removed bot`);
      broadcastPlayersToHost();
    }
  });

  socket.on('host:start_match', () => {
    if (players.size < 2) return;
    gameState = 'playing';
    console.log('[Game] Match started');
    io.emit('game:started', { gameState });
  });

  socket.on('player:input', (inputData) => {
    const player = players.get(socket.id);
    if (player && !player.isBot) {
      player.input = {
        angle: typeof inputData.angle === 'number' ? inputData.angle : 0,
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

function getLocalIP() {
  if (process.env.HOST_IP) return process.env.HOST_IP;

  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, list] of Object.entries(interfaces)) {
    for (const iface of list || []) {
      // Skip IPv6, localhost, dan adapter tunnel/VPN (/32 netmask 255.255.255.255)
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

server.listen(PORT, () => {
  const lanIP = getLocalIP();
  console.log('========================================');
  console.log(`🚀 Tank Brawl! Server is running!`);
  console.log(`- Local Host: http://localhost:${PORT}`);
  console.log(`- LAN URL:    http://${lanIP}:${PORT}`);
  console.log(`- Controller: http://${lanIP}:${PORT}/controller.html`);
  console.log('========================================');
});

