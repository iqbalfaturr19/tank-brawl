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

const scoreboardPlayers = document.getElementById('scoreboard-players');
const gameCanvas = document.getElementById('gameCanvas');
const ctx = gameCanvas.getContext('2d');
const roundOverBanner = document.getElementById('round-over-banner');
const winnerTitle = document.getElementById('winner-title');
const winnerName = document.getElementById('winner-name');

let currentMazeWalls = [];
let latestSnapshot = null;

socket.on('connect', () => {
    console.log('[Host] Connected to server, requesting host registration...');
    socket.emit('host:join');
});

socket.on('host:joined', (data) => {
    console.log('[Host] Host joined successfully:', data);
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
    console.log('[Host] Match started!', data);
    currentMazeWalls = data.mazeWalls || [];
    setGameStateUI('playing');
});

socket.on('game:round_over', (data) => {
    console.log('[Host] Round over:', data);
    if (data.roundWinner) {
        winnerTitle.textContent = data.roundWinner.name === 'DRAW' ? 'ROUND DRAW' : 'ROUND WINNER';
        winnerName.textContent = data.roundWinner.name;
        winnerName.style.color = data.roundWinner.color;
        roundOverBanner.style.display = 'block';
    }
    updateScoreboardScores(data.players);
});

socket.on('game:back_to_lobby', (data) => {
    console.log('[Host] Back to lobby');
    roundOverBanner.style.display = 'none';
    setGameStateUI('lobby');
});

socket.on('game:snapshot', (snapshot) => {
    latestSnapshot = snapshot;
    if (snapshot.gameState === 'playing') {
        roundOverBanner.style.display = 'none';
    }
});

function setGameStateUI(state) {
    if (state === 'playing' || state === 'round_over') {
        hostLobbyContainer.style.display = 'none';
        arenaContainer.style.display = 'flex';
    } else {
        arenaContainer.style.display = 'none';
        hostLobbyContainer.style.display = 'flex';
        roundOverBanner.style.display = 'none';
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
    } else {
        startMatchBtn.setAttribute('disabled', 'true');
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
// RETRO PROCEDURAL ARENA RENDERER (Canvas 60fps)
// ============================================================================

function renderGame() {
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, gameCanvas.width, gameCanvas.height);

    // 1. Draw Arcade Grid Floor
    ctx.strokeStyle = 'rgba(48, 54, 61, 0.3)';
    ctx.lineWidth = 1;
    const cellSize = 80;
    for (let x = 0; x <= gameCanvas.width; x += cellSize) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, gameCanvas.height);
        ctx.stroke();
    }
    for (let y = 0; y <= gameCanvas.height; y += cellSize) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(gameCanvas.width, y);
        ctx.stroke();
    }

    // 2. Draw Maze Walls
    ctx.strokeStyle = '#00f5d4';
    ctx.lineWidth = 6;
    ctx.shadowColor = '#00f5d4';
    ctx.shadowBlur = 12;
    currentMazeWalls.forEach(w => {
        ctx.beginPath();
        ctx.moveTo(w.x1, w.y1);
        ctx.lineTo(w.x2, w.y2);
        ctx.stroke();
    });
    ctx.shadowBlur = 0;

    if (!latestSnapshot) {
        requestAnimationFrame(renderGame);
        return;
    }

    // 3. Draw Particle Explosions
    if (latestSnapshot.explosions) {
        latestSnapshot.explosions.forEach(ex => {
            ctx.save();
            ctx.beginPath();
            ctx.arc(ex.x, ex.y, ex.radius * (1 + (0.4 - ex.life)), 0, Math.PI * 2);
            ctx.fillStyle = ex.color;
            ctx.globalAlpha = ex.life * 2.5;
            ctx.shadowColor = ex.color;
            ctx.shadowBlur = 15;
            ctx.fill();
            ctx.restore();
        });
    }

    // 4. Draw Bullets with motion glow
    if (latestSnapshot.bullets) {
        latestSnapshot.bullets.forEach(b => {
            ctx.save();
            ctx.beginPath();
            ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
            ctx.fillStyle = b.color;
            ctx.shadowColor = b.color;
            ctx.shadowBlur = 12;
            ctx.fill();
            ctx.restore();
        });
    }

    // 5. Draw Tanks
    if (latestSnapshot.tanks) {
        latestSnapshot.tanks.forEach(t => {
            ctx.save();
            ctx.translate(t.x, t.y);

            if (!t.alive) {
                // Wrecked tank
                ctx.rotate(t.angle);
                ctx.fillStyle = '#21262d';
                ctx.strokeStyle = '#484f58';
                ctx.lineWidth = 2;
                ctx.fillRect(-20, -14, 40, 28);
                ctx.strokeRect(-20, -14, 40, 28);
                ctx.restore();
                return;
            }

            // Tank Body & Treads
            ctx.rotate(t.angle);
            ctx.fillStyle = '#161b22';
            ctx.strokeStyle = t.color;
            ctx.lineWidth = 3;
            ctx.shadowColor = t.color;
            ctx.shadowBlur = 10;

            ctx.fillRect(-22, -18, 44, 8);
            ctx.strokeRect(-22, -18, 44, 8);
            ctx.fillRect(-22, 10, 44, 8);
            ctx.strokeRect(-22, 10, 44, 8);

            ctx.fillRect(-18, -12, 36, 24);
            ctx.strokeRect(-18, -12, 36, 24);
            ctx.restore();

            // Turret & Barrel with recoil kick
            ctx.save();
            ctx.translate(t.x, t.y);
            ctx.rotate(t.turretAngle);

            const recoil = t.recoilOffset || 0;
            ctx.fillStyle = t.color;
            ctx.fillRect(0 - recoil, -5, 32, 10);

            ctx.beginPath();
            ctx.arc(0, 0, 12, 0, Math.PI * 2);
            ctx.fillStyle = t.color;
            ctx.shadowColor = t.color;
            ctx.shadowBlur = 12;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();

            ctx.restore();

            // Floating mini HP bar + nickname below tank
            ctx.save();
            ctx.translate(t.x, t.y + 26);
            ctx.fillStyle = 'rgba(13, 17, 23, 0.8)';
            ctx.fillRect(-30, 0, 60, 14);
            ctx.strokeStyle = t.color;
            ctx.lineWidth = 1;
            ctx.strokeRect(-30, 0, 60, 14);

            const hpPercent = Math.max(0, t.hp / t.maxHp);
            ctx.fillStyle = hpPercent > 0.5 ? '#3fb950' : (hpPercent > 0.25 ? '#ffbe0b' : '#ff6b6b');
            ctx.fillRect(-28, 2, 56 * hpPercent, 10);

            ctx.font = 'bold 11px sans-serif';
            ctx.fillStyle = '#e6edf3';
            ctx.textAlign = 'center';
            ctx.fillText(t.name, 0, 26);
            ctx.restore();
        });
    }

    requestAnimationFrame(renderGame);
}

requestAnimationFrame(renderGame);

function escapeHtml(str) {
    return str.replace(/[&<>'"]/g, 
        tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
    );
}



