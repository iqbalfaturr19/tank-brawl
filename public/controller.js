const socket = io();

const joinView = document.getElementById('join-view');
const controllerView = document.getElementById('controller-view');
const nicknameInput = document.getElementById('nickname-input');
const joinBtn = document.getElementById('join-btn');
const joinError = document.getElementById('join-error');

const hudColorBadge = document.getElementById('hud-color-badge');
const hudNickname = document.getElementById('hud-nickname');
const hudWeaponBadge = document.getElementById('hud-weapon-badge');
const hpFill = document.getElementById('hp-fill');
const hpText = document.getElementById('hp-text');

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

function resetWeaponBadge() {
    if (hudWeaponBadge) {
        hudWeaponBadge.textContent = 'STANDARD';
        hudWeaponBadge.style.color = '#8b949e';
        hudWeaponBadge.style.borderColor = '#30363d';
        hudWeaponBadge.style.background = 'rgba(22, 27, 34, 0.8)';
    }
}

function updateHpHud(hp) {
    const clamped = Math.max(0, Math.min(100, Math.round(hp)));
    if (hpFill) hpFill.style.width = `${clamped}%`;
    if (hpText) hpText.textContent = `${clamped} / 100`;
}

function attemptJoin() {
    const name = nicknameInput.value.trim() || 'Tanker';
    socket.emit('player:join', { name }, (response) => {
        if (response && response.success) {
            playerInfo = response;
            joinView.classList.remove('active');
            controllerView.classList.add('active');

            hudNickname.textContent = playerInfo.name;
            hudColorBadge.style.backgroundColor = playerInfo.color;
            joystickBase.style.borderColor = playerInfo.color;
            joystickKnob.style.backgroundColor = playerInfo.color;
            fireBtn.style.backgroundColor = playerInfo.color;
            updateHpHud(100);
            resetWeaponBadge();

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
    resetWeaponBadge();
});

socket.on('player:status', (data) => {
    if (!data) return;
    updateHpHud(data.hp);

    if (hudWeaponBadge) {
        if (data.weapon === 'laser') {
            hudWeaponBadge.textContent = `LASER [${data.weaponAmmo}]`;
            hudWeaponBadge.style.color = '#ff2a85';
            hudWeaponBadge.style.borderColor = '#ff2a85';
            hudWeaponBadge.style.background = 'rgba(255, 42, 133, 0.15)';
        } else if (data.rapidTimer > 0) {
            hudWeaponBadge.textContent = 'RAPID FIRE';
            hudWeaponBadge.style.color = '#ffbe0b';
            hudWeaponBadge.style.borderColor = '#ffbe0b';
            hudWeaponBadge.style.background = 'rgba(255, 190, 11, 0.15)';
        } else {
            resetWeaponBadge();
        }
    }

    if (data.weapon === 'laser' || data.rapidTimer > 0) {
        if (navigator.vibrate) {
            try {
                navigator.vibrate(40);
            } catch (e) {
                // ignore vibration permission blocks
            }
        }
    }
});

socket.on('player:damaged', (data) => {
    updateHpHud(data.hp);
    if (navigator.vibrate) {
        try {
            navigator.vibrate(60);
        } catch (e) {
            // ignore vibration permission blocks
        }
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
    const maxRadius = 50;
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