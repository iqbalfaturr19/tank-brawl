const socket = io();

// Host state elements
const qrCodeImg = document.getElementById('qr-code-img');
const lanUrlLink = document.getElementById('lan-url-link');
const playersGrid = document.getElementById('players-grid');
const playerCountEl = document.getElementById('player-count');
const addBotBtn = document.getElementById('add-bot-btn');
const removeBotBtn = document.getElementById('remove-bot-btn');
const startMatchBtn = document.getElementById('start-match-btn');

// Register as host on connect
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
});

socket.on('host:update_players', (data) => {
    updatePlayersList(data.players);
});

socket.on('game:started', (data) => {
    console.log('[Host] Match started!', data);
    alert('Match started! (Part 3 game rendering will begin here)');
});

function updatePlayersList(players) {
    playerCountEl.textContent = players.length;
    playersGrid.innerHTML = '';

    // Render 8 fixed slots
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
            slotEl.innerHTML = `
                <span class="empty-slot-text">Slot ${i + 1} (Waiting...)</span>
            `;
        }
        playersGrid.appendChild(slotEl);
    }

    // Enable Start Match if at least 2 participants
    if (players.length >= 2) {
        startMatchBtn.removeAttribute('disabled');
    } else {
        startMatchBtn.setAttribute('disabled', 'true');
    }
}

// Host controls
addBotBtn.addEventListener('click', () => {
    socket.emit('host:add_bot');
});

removeBotBtn.addEventListener('click', () => {
    socket.emit('host:remove_bot');
});

startMatchBtn.addEventListener('click', () => {
    if (!startMatchBtn.hasAttribute('disabled')) {
        socket.emit('host:start_match');
    }
});

function escapeHtml(str) {
    return str.replace(/[&<>'"]/g, 
        tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
    );
}

