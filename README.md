# Tank Brawl!

A neo-retro local multiplayer tank arena party game inspired by **Tank Trouble**. Host the arena on a PC or TV screen and connect up to 8 players over local Wi-Fi by scanning a QR code to turn smartphones into wireless controllers.

## Features
- **PC Host + Mobile Controller:** Automatic LAN IP detection and QR code generation for instant browser-based joining without app downloads.
- **Multi-Touch Landscape Controls:** Virtual analog joystick for 360° movement and turret aiming paired with a dedicated fire button.
- **Free-For-All Maze Battles:** Randomly generated arenas every round with bouncing bullets, smooth wall-sliding collisions, and round-by-round score tracking.
- **HP & Power-Up System:** Health bars, weapon overrides (Laser Beam), stat buffs (Rapid Fire), and instant Repair Kits.
- **AI Bots:** Add or remove AI bots directly from the lobby for solo practice or larger matches.
- **Zero External Assets:** Pure procedural HTML5 Canvas graphics and synthesized Web Audio API sound effects.

## Project Structure
```text
tank-brawl/
├── package.json
├── server.js              # Express server, Socket.io state sync, 60Hz game loop & AI
└── public/
    ├── index.html         # PC Host lobby & arena screen
    ├── style.css          # Neo-retro styling & mobile landscape lock
    ├── host.js            # Procedural Canvas renderer & Web Audio SFX
    ├── controller.html    # Mobile controller interface
    └── controller.js      # Multi-touch joystick & fire input handler
```

## Getting Started

1. **Clone the repository:**
   ```bash
   git clone https://github.com/iqbalfaturr19/tank-brawl.git
   cd tank-brawl
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Start the server:**
   ```bash
   npm start
   ```

4. **Join & Play:**
   - Open `http://localhost:3000` on your PC browser.
   - Ensure your smartphones are connected to the same Wi-Fi network as the PC.
   - Scan the QR code on the PC screen, rotate your phone to landscape, enter a nickname, and tap **JOIN ARENA**.

## Controls
- **Left Thumb (Virtual Joystick):** Steer the tank and rotate the turret in 360°.
- **Right Thumb (FIRE Button):** Tap or hold to shoot.

## Tech Stack
- **Backend:** Node.js, Express, Socket.io, `qrcode`
- **Frontend:** Vanilla JavaScript, HTML5 Canvas, CSS3, Web Audio API