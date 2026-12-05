const socket = io();

const joinView = document.getElementById('join-view');
const controllerView = document.getElementById('controller-view');
const nicknameInput = document.getElementById('nickname-input');
const joinBtn = document.getElementById('join-btn');
const joinError = document.getElementById('join-error');

const colorPickerGrid = document.getElementById('color-picker-grid');

const DEFAULT_PALETTE = [
  '#06d6a0', '#ef476f', '#3a86ff', '#ffd166',
  '#9b5de5', '#f77f00', '#00bbf9', '#8ac926'
];
let availablePalette = [...DEFAULT_PALETTE];
let takenColors = new Set();
let selectedColor = DEFAULT_PALETTE[0];

function renderColorPicker() {
  if (!colorPickerGrid) return;

  // Kalau warna yang sedang dipilih tiba-tiba diambil orang lain, pindah ke yang kosong
  if (takenColors.has(selectedColor.toLowerCase())) {
    const firstFree = availablePalette.find(c => !takenColors.has(c.toLowerCase()));
    selectedColor = firstFree || '';
  }

  colorPickerGrid.innerHTML = '';
  availablePalette.forEach((hex) => {
    const isTaken = takenColors.has(hex.toLowerCase());
    const isSelected = !isTaken && selectedColor.toLowerCase() === hex.toLowerCase();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'color-swatch-btn';
    btn.style.backgroundColor = hex;
    if (isTaken) {
      btn.classList.add('taken');
      btn.disabled = true;
    }
    if (isSelected) {
      btn.classList.add('selected');
    }

    btn.addEventListener('click', () => {
      if (isTaken) return;
      selectedColor = hex;
      joinError.textContent = '';
      renderColorPicker();
    });

    colorPickerGrid.appendChild(btn);
  });

  if (joinBtn) {
    joinBtn.style.backgroundColor = selectedColor || '#ffd166';
  }
}

socket.on('lobby:colors', (data) => {
  if (data && Array.isArray(data.palette) && data.palette.length > 0) {
    availablePalette = data.palette;
  }
  const usedList = (data && Array.isArray(data.used)) ? data.used : [];
  takenColors = new Set(
    usedList
      .filter(u => u.id !== socket.id)
      .map(u => String(u.color).toLowerCase())
  );
  renderColorPicker();
});

renderColorPicker();

const hudColorBadge = document.getElementById('hud-color-badge');
const hudNickname = document.getElementById('hud-nickname');
const hpFill = document.getElementById('hp-fill');
const hpText = document.getElementById('hp-text');
const hudWeaponBadge = document.getElementById('hud-weapon-badge');

const joystickZone = document.getElementById('joystick-zone');
const joystickBase = document.getElementById('joystick-base');
const joystickKnob = document.getElementById('joystick-knob');

const fireZone = document.getElementById('fire-zone');
const fireBtn = document.getElementById('fire-btn');

let playerInfo = null;
let inputInterval = null;
let joystickTouchId = null;
let joystickCenter = { x: 0, y: 0 };
let currentAngle = 0;
let currentThrottle = 0;
let isFiring = false;
let fireTouchId = null;

document.addEventListener('touchmove', (e) => { e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', (e) => { e.preventDefault(); });

joinBtn.addEventListener('click', attemptJoin);
nicknameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') attemptJoin(); });

function safeVibrate(ms) {
  if (navigator.vibrate) {
    try {
      navigator.vibrate(ms);
    } catch (e) {
      // Ignore iOS / permission blocks
    }
  }
}

function updateHpHud(hp) {
  const clamped = Math.max(0, Math.min(100, Math.round(hp)));
  if (hpFill) {
    hpFill.style.width = `${clamped}%`;
    if (clamped > 50) {
      hpFill.style.backgroundColor = '#52b788';
    } else if (clamped > 25) {
      hpFill.style.backgroundColor = '#e09f3e';
    } else {
      hpFill.style.backgroundColor = '#d62828';
    }
  }
  if (hpText) {
    hpText.textContent = `${clamped} / 100`;
  }
}

function updateWeaponHud(weapon, weaponAmmo, rapidTimer) {
  if (!hudWeaponBadge) return;
  hudWeaponBadge.classList.remove('laser', 'rapid');

  if (weapon === 'laser') {
    hudWeaponBadge.textContent = `LASER [${weaponAmmo}]`;
    hudWeaponBadge.classList.add('laser');
  } else if (rapidTimer > 0) {
    hudWeaponBadge.textContent = 'RAPID FIRE';
    hudWeaponBadge.classList.add('rapid');
  } else {
    hudWeaponBadge.textContent = 'STANDARD';
  }
}

function attemptJoin() {
  const name = nicknameInput.value.trim() || 'Tanker';
  socket.emit('player:join', { name, color: selectedColor }, (response) => {
    if (response && response.success) {
      playerInfo = response;
      joinView.classList.remove('active');
      controllerView.classList.add('active');

      hudNickname.textContent = playerInfo.name;
      hudColorBadge.style.backgroundColor = playerInfo.color;
      joystickKnob.style.backgroundColor = playerInfo.color;
      updateHpHud(100);
      updateWeaponHud('normal', 0, 0);

      if (inputInterval) clearInterval(inputInterval);
      inputInterval = setInterval(() => {
        if (!playerInfo) return;
        socket.emit('player:input', {
          angle: currentAngle,
          throttle: currentThrottle,
          firing: isFiring
        });
      }, 33);
    } else {
      joinError.textContent = (response && response.error) || 'Failed to join.';
    }
  });
}

socket.on('game:started', () => {
  updateHpHud(100);
  updateWeaponHud('normal', 0, 0);
});

socket.on('game:back_to_lobby', () => {
  updateHpHud(100);
  updateWeaponHud('normal', 0, 0);
});

socket.on('player:damaged', (data) => {
  updateHpHud(data.hp);
  safeVibrate(60);
});

socket.on('player:status', (data) => {
  if (typeof data.hp === 'number') {
    updateHpHud(data.hp);
  }
  const prevText = hudWeaponBadge ? hudWeaponBadge.textContent : 'STANDARD';
  updateWeaponHud(data.weapon, data.weaponAmmo, data.rapidTimer);
  const nextText = hudWeaponBadge ? hudWeaponBadge.textContent : 'STANDARD';

  if (nextText !== 'STANDARD' && nextText !== prevText) {
    safeVibrate(40);
  }
});

joystickZone.addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (joystickTouchId !== null) return;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const touch = e.changedTouches[i];
    const rect = joystickZone.getBoundingClientRect();
    if (touch.clientX >= rect.left && touch.clientX <= rect.right &&
        touch.clientY >= rect.top && touch.clientY <= rect.bottom) {
      joystickTouchId = touch.identifier;
      const baseRect = joystickBase.getBoundingClientRect();
      joystickCenter = {
        x: baseRect.left + baseRect.width / 2,
        y: baseRect.top + baseRect.height / 2
      };
      updateJoystick(touch.clientX, touch.clientY);
      break;
    }
  }
}, { passive: false });

joystickZone.addEventListener('touchmove', (e) => {
  e.preventDefault();
  if (joystickTouchId === null) return;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const touch = e.changedTouches[i];
    if (touch.identifier === joystickTouchId) {
      updateJoystick(touch.clientX, touch.clientY);
      break;
    }
  }
}, { passive: false });

joystickZone.addEventListener('touchend', handleJoystickEnd, { passive: false });
joystickZone.addEventListener('touchcancel', handleJoystickEnd, { passive: false });

function handleJoystickEnd(e) {
  e.preventDefault();
  if (joystickTouchId === null) return;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const touch = e.changedTouches[i];
    if (touch.identifier === joystickTouchId) {
      joystickTouchId = null;
      currentThrottle = 0;
      joystickKnob.style.transform = 'translate(0px, 0px)';
      break;
    }
  }
}

function updateJoystick(clientX, clientY) {
  const maxRadius = 46;
  const dx = clientX - joystickCenter.x;
  const dy = clientY - joystickCenter.y;
  const distance = Math.sqrt(dx * dx + dy * dy);

  currentAngle = Math.atan2(dy, dx);
  let kx = dx;
  let ky = dy;

  if (distance > maxRadius) {
    kx = (dx / distance) * maxRadius;
    ky = (dy / distance) * maxRadius;
    currentThrottle = 1.0;
  } else {
    currentThrottle = distance / maxRadius;
  }
  joystickKnob.style.transform = `translate(${kx}px, ${ky}px)`;
}

fireZone.addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (fireTouchId !== null) return;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const touch = e.changedTouches[i];
    const rect = fireZone.getBoundingClientRect();
    if (touch.clientX >= rect.left && touch.clientX <= rect.right &&
        touch.clientY >= rect.top && touch.clientY <= rect.bottom) {
      fireTouchId = touch.identifier;
      isFiring = true;
      fireBtn.classList.add('active');
      break;
    }
  }
}, { passive: false });

fireZone.addEventListener('touchend', handleFireEnd, { passive: false });
fireZone.addEventListener('touchcancel', handleFireEnd, { passive: false });

function handleFireEnd(e) {
  e.preventDefault();
  if (fireTouchId === null) return;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const touch = e.changedTouches[i];
    if (touch.identifier === fireTouchId) {
      fireTouchId = null;
      isFiring = false;
      fireBtn.classList.remove('active');
      break;
    }
  }
}