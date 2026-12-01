# SkyMap — Octos wallpaper

Interactive live star map for [Octos](https://github.com/underpig1/octos): the sky above your coordinates, driven by real time (or accelerated time). Accounts for Earth's daily rotation and seasonal change.

**Default location:** Kyiv, Ukraine (`50.45°N`, `30.52°E`). Change this to your city — see [Set your location](#set-your-location) below.

## Features

- ~5000 naked-eye stars (mag ≤ 6.5) with B−V colors
- Constellation lines and labels; bright star names
- Sun, Moon, Mercury–Saturn
- Black background, no HUD overlay
- Free look: drag to pan, scroll to zoom, double-click to aim at the Summer Triangle / zenith
- Multi-monitor: continuous sky (one camera per display, abutting FOV)
- Configurable which monitor is “front” (primary / physical middle / leftmost / rightmost)
- Time scale: realtime, 1 min/sec, 1 hour/sec, 1 day/sec
- Positions recomputed from the system clock (~1 s + heartbeat)

---

## Quick start (anyone)

### 1. Install Octos

1. Download and install [Octos](https://github.com/underpig1/octos) for Windows.
2. Open the Octos app.

### 2. Install SkyMap

**Option A — from the Octos gallery (easiest)**

1. In Octos, open the gallery / community mods.
2. Find **SkyMap** and install it.
3. Set it as your wallpaper.

**Option B — from a ZIP**

1. Zip the mod files (see [Package for install](#package-for-install)).
2. In Octos: **Install mod from .zip**.
3. Set SkyMap as your wallpaper.

**Option C — from this folder (developers)**

With Octos on your PATH (or use the full path to `octos.exe`, default: `C:\Program Files\Octos\octos.exe`):

```bat
cd path\to\SkyMap
octos run .
```

Useful commands:

```bat
octos reload
octos dev-tools
```

After changing `octos.json`, run `octos run` again (not only `reload`).

### 3. Set your location

The map shows the sky for the configured latitude and longitude. Defaults are Kyiv; set your own values as follows.

#### In the Octos options panel (recommended)

1. Open Octos while SkyMap is the active wallpaper.
2. Open the mod **options** for SkyMap.
3. Set:
   - **Latitude (°)** — north positive, south negative (e.g. `40.71` for New York).
   - **Longitude (°)** — east positive, west negative (e.g. `-74.01` for New York).
4. Changes apply immediately; the sky redraws for the new observer.

You can also tweak magnitude limit, constellation lines, star names, planets, time scale, and multi-monitor settings in the same panel.

#### How to find your coordinates

Use any map or search: *“latitude longitude [your city]”*.

| City | Latitude | Longitude |
|------|----------|-----------|
| Kyiv | 50.45 | 30.52 |
| London | 51.51 | -0.13 |
| New York | 40.71 | -74.01 |
| Tokyo | 35.68 | 139.69 |
| Sydney | -33.87 | 151.21 |

Copy the numbers into **Latitude** and **Longitude** in Octos options.

#### Change the baked-in defaults (optional)

If you distribute your own copy or prefer defaults without opening the options UI, edit `octos.json`:

```json
"latitude": {
  "type": "number",
  "label": "Latitude (°)",
  "value": 50.45,
  ...
},
"longitude": {
  "type": "number",
  "label": "Longitude (°)",
  "value": 30.52,
  ...
}
```

Replace `value` with your coordinates. Matching defaults also live in `js/sky.js` (`state.lat` / `state.lon`) for browser preview without Octos.

Then run `octos run .` again so Octos picks up the new `octos.json`.

---

## Browser preview (no Octos API / multi-monitor)

```bat
npx --yes serve -l 5173 .
```

Open http://localhost:5173  
Do not open as `file://` — the star catalog will not load.

In the browser, location comes from the defaults in `js/sky.js` (there is no Octos options panel). Edit `lat` / `lon` there, then refresh.

## Controls

| Input | Action |
|-------|--------|
| Drag | Look around |
| Scroll | Zoom (FOV) |
| Double-click | Aim at Vega / Deneb / Altair (or brightest near zenith) |
| Octos options | Latitude, longitude, and display settings |

## Options

| Option | Description |
|--------|-------------|
| Latitude / Longitude | Observer location (your city) |
| Magnitude limit | Faintest stars to draw |
| Constellation lines / Star names / Planets | Layers |
| Time scale | Simulation speed |
| Span across monitors | Continuous sky across displays |
| Front view on which monitor | Primary / Physical middle / Leftmost / Rightmost |
| Flip left/right | Reverse monitor order |
| Reset view to zenith | Recenter the view |

## Package for install

Zip these files (exclude `node_modules`, `.git`, and this README if you prefer a minimal mod):

```
SkyMap/
├── index.html
├── octos.json
├── css/
├── js/          (sky.js, octos.min.js, astronomy-engine.js)
└── data/catalog.json
```

```powershell
Compress-Archive -Path index.html, octos.json, css, js, data `
  -DestinationPath SkyMap.zip -Force
```

In Octos: **Install mod from .zip**.

## Data & astronomy

- Star catalog / constellation lines: [d3-celestial](https://github.com/ofrohn/d3-celestial)
- Ephemerides and EQ→AltAz: [astronomy-engine](https://github.com/cosinekitty/astronomy)
- RA/Dec → horizontal coordinates from date/time and lat/lon

## Structure

```
index.html
octos.json
css/sky.css
js/sky.js
js/octos.min.js
js/astronomy-engine.js
data/catalog.json
```
