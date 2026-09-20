(() => {
  "use strict";

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const TWO_PI = Math.PI * 2;

  const TARGET_FPS = 24;
  const MIN_FRAME_MS = 1000 / TARGET_FPS;
  const SKY_RECOMPUTE_MS = 1000;
  const LAYOUT_PING_MS = 1200;
  const VIEW_BROADCAST_MS = 40;
  const LABEL_MAG = 3.6;

  const TIME_SCALES = {
    Realtime: 1,
    "1 min/sec": 60,
    "1 hour/sec": 3600,
    "1 day/sec": 86400,
  };

  const PLANETS = [
    { body: "Mercury", label: "Mercury", color: "#c8b89a", r: 3.2 },
    { body: "Venus", label: "Venus", color: "#f0e6c8", r: 4.5 },
    { body: "Mars", label: "Mars", color: "#e07a4c", r: 3.8 },
    { body: "Jupiter", label: "Jupiter", color: "#e0c48a", r: 5.2 },
    { body: "Saturn", label: "Saturn", color: "#e8d9a8", r: 4.8 },
  ];

  const CON_NAMES = {
    And: "Andromeda", Ant: "Antlia", Aps: "Apus", Aql: "Aquila", Aqr: "Aquarius",
    Ara: "Ara", Ari: "Aries", Aur: "Auriga", Boo: "Boötes", Cae: "Caelum",
    Cam: "Camelopardalis", Cap: "Capricornus", Car: "Carina", Cas: "Cassiopeia",
    Cen: "Centaurus", Cep: "Cepheus", Cet: "Cetus", Cha: "Chamaeleon", Cir: "Circinus",
    CMa: "Canis Major", CMi: "Canis Minor", Cnc: "Cancer", Col: "Columba", Com: "Coma Berenices",
    CrA: "Corona Australis", CrB: "Corona Borealis", Crt: "Crater", Cru: "Crux", Crv: "Corvus",
    CVn: "Canes Venatici", Cyg: "Cygnus", Del: "Delphinus", Dor: "Dorado", Dra: "Draco",
    Equ: "Equuleus", Eri: "Eridanus", For: "Fornax", Gem: "Gemini", Gru: "Grus",
    Her: "Hercules", Hor: "Horologium", Hya: "Hydra", Hyi: "Hydrus", Ind: "Indus",
    Lac: "Lacerta", Leo: "Leo", Lep: "Lepus", Lib: "Libra", LMi: "Leo Minor",
    Lup: "Lupus", Lyn: "Lynx", Lyr: "Lyra", Men: "Mensa", Mic: "Microscopium",
    Mon: "Monoceros", Mus: "Musca", Nor: "Norma", Oct: "Octans", Oph: "Ophiuchus",
    Ori: "Orion", Pav: "Pavo", Peg: "Pegasus", Per: "Perseus", Phe: "Phoenix",
    Pic: "Pictor", PsA: "Piscis Austrinus", Psc: "Pisces", Pup: "Puppis", Pyx: "Pyxis",
    Ret: "Reticulum", Scl: "Sculptor", Sco: "Scorpius", Sct: "Scutum", Ser: "Serpens",
    Sex: "Sextans", Sge: "Sagitta", Sgr: "Sagittarius", Tau: "Taurus", Tel: "Telescopium",
    TrA: "Triangulum Australe", Tri: "Triangulum", Tuc: "Tucana", UMa: "Ursa Major",
    UMi: "Ursa Minor", Vel: "Vela", Vir: "Virgo", Vol: "Volans", Vul: "Vulpecula",
  };

  const state = {
    lat: 50.45,
    lon: 30.52,
    magLimit: 5.8,
    showConstellations: true,
    showLabels: true,
    showPlanets: true,
    timeScale: 1,
    lookAz: 180,
    lookAlt: 60,
    fov: 75,
    spanMonitors: true,
    spanFront: "Primary (availLeft=0)",
    spanFlip: false,
    aimedOverhead: false,
    simEpoch: Date.now(),
    wallEpoch: performance.now(),
    catalog: null,
    starCache: [],
    lineCache: [],
    conLabelCache: [],
    bodies: [],
    sunAlt: -90,
    moonPhase: 0.5,
    pointer: null,
    dragging: false,
    lastPointer: null,
    needsSky: true,
    width: 0,
    height: 0,
    dpr: 1,
    monitorId: null,
    monitors: {},
    bridge: null,
    viewSeq: 0,
    lastRemoteViewT: 0,
    lastViewBroadcast: 0,
    lastLocalInput: 0,
  };

  const canvas = document.getElementById("sky");
  const ctx = canvas.getContext("2d", { alpha: false });
  const tooltipEl = document.getElementById("tooltip");

  let frameCam = null;

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function wrap360(deg) {
    deg %= 360;
    if (deg < 0) deg += 360;
    return deg;
  }

  function normalizeRa(ra) {
    ra %= 360;
    if (ra < 0) ra += 360;
    return ra;
  }

  function bvToRgb(bv) {
    let t = bv;
    if (!Number.isFinite(t)) t = 0.6;
    t = clamp(t, -0.4, 2.0);
    let r, g, b;
    if (t < 0) {
      r = 0.65 + 0.35 * (t + 0.4) / 0.4;
      g = 0.78 + 0.18 * (t + 0.4) / 0.4;
      b = 1;
    } else if (t < 0.4) {
      r = 0.88 + 0.12 * t / 0.4;
      g = 0.92 + 0.05 * t / 0.4;
      b = 1 - 0.12 * t / 0.4;
    } else if (t < 1.2) {
      const u = (t - 0.4) / 0.8;
      r = 1;
      g = 0.95 - 0.35 * u;
      b = 0.85 - 0.55 * u;
    } else {
      const u = (t - 1.2) / 0.8;
      r = 1;
      g = 0.6 - 0.25 * u;
      b = 0.3 - 0.15 * u;
    }
    return [
      Math.round(clamp(r, 0, 1) * 255),
      Math.round(clamp(g, 0, 1) * 255),
      Math.round(clamp(b, 0, 1) * 255),
    ];
  }

  function starAlphaScale(sunAlt) {
    if (sunAlt > 8) return 0.12;
    if (sunAlt > -0.8) return 0.35;
    if (sunAlt > -6) return 0.7;
    if (sunAlt > -12) return 0.9;
    return 1;
  }

  function eqToHor(raDeg, decDeg, rot) {
    const ra = raDeg * DEG2RAD;
    const de = decDeg * DEG2RAD;
    const cosde = Math.cos(de);
    const x = cosde * Math.cos(ra);
    const y = cosde * Math.sin(ra);
    const z = Math.sin(de);
    const m = rot.rot;
    const hx = m[0][0] * x + m[1][0] * y + m[2][0] * z;
    const hy = m[0][1] * x + m[1][1] * y + m[2][1] * z;
    const hz = m[0][2] * x + m[1][2] * y + m[2][2] * z;
    const alt = Math.asin(clamp(hz, -1, 1)) * RAD2DEG;
    let az = Math.atan2(hy, hx) * RAD2DEG;
    az = 360 - az;
    if (az >= 360) az -= 360;
    if (az < 0) az += 360;
    return { az, alt };
  }

  function bodyHorizon(bodyName, date, observer) {
    const equ = Astronomy.Equator(bodyName, date, observer, true, true);
    return Astronomy.Horizon(date, observer, equ.ra, equ.dec, "normal");
  }

  function localBounds() {
    const sw = (window.screen && window.screen.width) || 0;
    const sh = (window.screen && window.screen.height) || 0;
    const w = state.width || window.innerWidth || sw || 1920;
    const h = state.height || window.innerHeight || sh || 1080;
    // Physical desktop position — used only to order left/center/right
    const sx =
      (window.screen && Number.isFinite(window.screen.availLeft) ? window.screen.availLeft : null) ??
      (Number.isFinite(window.screenX) ? window.screenX : null) ??
      (Number.isFinite(window.screenLeft) ? window.screenLeft : null) ??
      0;
    const sy =
      (window.screen && Number.isFinite(window.screen.availTop) ? window.screen.availTop : null) ??
      (Number.isFinite(window.screenY) ? window.screenY : null) ??
      (Number.isFinite(window.screenTop) ? window.screenTop : null) ??
      0;
    return { x: sx, y: sy, w, h, sx, sy };
  }

  function rememberSelfBounds() {
    const b = localBounds();
    const key = state.monitorId || "self";
    state.monitors[key] = { ...b, t: performance.now() };
    return b;
  }

  /**
   * Order monitors on a line and put yaw=0 on the chosen "front" panel.
   */
  function buildMonitorRig() {
    rememberSelfBounds();
    const selfKey = state.monitorId || "self";
    const now = performance.now();
    let parts = [];
    for (const [id, m] of Object.entries(state.monitors)) {
      if (!m || !Number.isFinite(m.w) || !Number.isFinite(m.h)) continue;
      if (now - (m.t || 0) > 12000) continue;
      parts.push({
        _id: id,
        w: Math.max(64, m.w),
        h: Math.max(64, m.h),
        sx: Number.isFinite(m.sx) ? m.sx : Number.isFinite(m.x) ? m.x : 0,
        sy: Number.isFinite(m.sy) ? m.sy : Number.isFinite(m.y) ? m.y : 0,
      });
    }
    if (!parts.some((p) => p._id === selfKey)) {
      const b = localBounds();
      parts.push({ _id: selfKey, w: b.w, h: b.h, sx: b.sx, sy: b.sy });
    }
    if (parts.length === 0) {
      const b = localBounds();
      parts = [{ _id: selfKey, w: b.w, h: b.h, sx: b.sx, sy: b.sy }];
    }

    parts.sort((a, b) => {
      const d = a.sx - b.sx;
      if (Math.abs(d) > 8) return d;
      return String(a._id).localeCompare(String(b._id), undefined, { numeric: true });
    });
    if (state.spanFlip) parts.reverse();

    const fovHalfTan = Math.tan((state.fov * 0.5) * DEG2RAD);
    let cursor = 0;
    for (const p of parts) {
      const half = Math.atan((p.w / p.h) * fovHalfTan);
      p.yaw = cursor + half;
      p.cx = p.sx + p.w * 0.5;
      cursor += 2 * half;
    }

    const front = state.spanFront || "Primary (availLeft=0)";
    let anchor = null;
    if (front === "Leftmost") anchor = parts[0];
    else if (front === "Rightmost") anchor = parts[parts.length - 1];
    else if (front === "Physical middle") {
      anchor = parts[Math.floor((parts.length - 1) / 2)];
    } else {
      // Primary desk monitor usually has availLeft === 0
      anchor = parts.find((p) => Math.abs(p.sx) < 16) || null;
      if (!anchor) {
        anchor = parts[Math.floor((parts.length - 1) / 2)];
      }
    }

    const zero = anchor ? anchor.yaw : 0;
    for (const p of parts) p.yaw -= zero;

    const self = parts.find((p) => p._id === selfKey) || parts[0];
    return {
      parts,
      self,
      count: parts.length,
      yawOffsetDeg: (self.yaw || 0) * RAD2DEG,
      anchorId: anchor ? anchor._id : null,
    };
  }

  function cameraState() {
    const w = state.width || window.innerWidth;
    const h = state.height || window.innerHeight;
    const fov = state.fov;
    const rig = buildMonitorRig();

    // Per-monitor focal from THIS panel height so the panel is always filled
    const focal = (h * 0.5) / Math.tan((fov * 0.5) * DEG2RAD);

    let lookAz = state.lookAz;
    let lookAlt = state.lookAlt;

    if (state.spanMonitors && rig.count > 1) {
      // Abutting yaw offsets (not pixel atan2 — that left side panels empty)
      lookAz = wrap360(state.lookAz + rig.yawOffsetDeg);
    }

    return {
      lookAz,
      lookAlt,
      fov,
      w,
      h,
      focal,
      span: !!(state.spanMonitors && rig.count > 1),
      count: rig.count,
      yawOffsetDeg: rig.yawOffsetDeg,
    };
  }

  /** Local perspective projection (fills this monitor). */
  function project(az, alt) {
    const cam = frameCam || cameraState();
    const useAz = cam.lookAz;
    const useAlt = cam.lookAlt;
    const w = cam.w;
    const h = cam.h;
    const focal = cam.focal;

    const azr = az * DEG2RAD;
    const altr = alt * DEG2RAD;
    const cosAlt = Math.cos(altr);
    const vx = cosAlt * Math.sin(azr);
    const vy = Math.sin(altr);
    const vz = cosAlt * Math.cos(azr);

    const laz = useAz * DEG2RAD;
    const lalt = useAlt * DEG2RAD;
    const cosLa = Math.cos(lalt);
    const sinLa = Math.sin(lalt);
    const cosLz = Math.cos(laz);
    const sinLz = Math.sin(laz);

    const fx = cosLa * sinLz;
    const fy = sinLa;
    const fz = cosLa * cosLz;
    const dx = cosLz;
    const dy = 0;
    const dz = -sinLz;
    const ux = -sinLa * sinLz;
    const uy = cosLa;
    const uz = -sinLa * cosLz;

    const rx = vx * dx + vy * dy + vz * dz;
    const ry = vx * ux + vy * uy + vz * uz;
    const rz = vx * fx + vy * fy + vz * fz;

    if (rz <= 0.02) return null;
    const x = w * 0.5 + (rx / rz) * focal;
    const y = h * 0.5 - (ry / rz) * focal;
    if (x < -120 || y < -120 || x > w + 120 || y > h + 120) return null;
    return { x, y, depth: rz };
  }

  /** Free sphere look (SkyMap-style) — no hard stop at zenith/nadir. */
  function rotateView(dxPx, dyPx) {
    const sens =
      (state.fov * DEG2RAD) / Math.max(1, Math.min(state.width, state.height));
    const dYaw = -dxPx * sens;
    const dPitch = dyPx * sens;

    const az = state.lookAz * DEG2RAD;
    const alt = state.lookAlt * DEG2RAD;
    let fx = Math.cos(alt) * Math.sin(az);
    let fy = Math.sin(alt);
    let fz = Math.cos(alt) * Math.cos(az);

    const rx = Math.cos(az);
    const ry = 0;
    const rz = -Math.sin(az);

    function rotAxis(vx, vy, vz, ax, ay, azA, angle) {
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const dot = vx * ax + vy * ay + vz * azA;
      return {
        x: vx * c + (ay * vz - azA * vy) * s + ax * dot * (1 - c),
        y: vy * c + (azA * vx - ax * vz) * s + ay * dot * (1 - c),
        z: vz * c + (ax * vy - ay * vx) * s + azA * dot * (1 - c),
      };
    }

    let f = rotAxis(fx, fy, fz, rx, ry, rz, dPitch);
    f = rotAxis(f.x, f.y, f.z, 0, 1, 0, dYaw);
    const len = Math.hypot(f.x, f.y, f.z) || 1;
    f.x /= len;
    f.y /= len;
    f.z /= len;

    state.lookAlt = Math.asin(clamp(f.y, -1, 1)) * RAD2DEG;
    state.lookAz = wrap360(Math.atan2(f.x, f.z) * RAD2DEG);
    state.lastLocalInput = performance.now();
  }

  function simDate() {
    // Realtime: always wall clock (WebView may throttle performance.now when hidden)
    if (state.timeScale === 1) {
      return new Date();
    }
    const elapsed = (performance.now() - state.wallEpoch) * state.timeScale;
    return new Date(state.simEpoch + elapsed);
  }

  function resize() {
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = window.innerWidth;
    state.height = window.innerHeight;
    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    canvas.style.width = state.width + "px";
    canvas.style.height = state.height + "px";
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    rememberSelfBounds();
    broadcastLayout();
  }

  function recomputeSky() {
    if (!state.catalog || typeof Astronomy === "undefined") return;

    const date = simDate();
    const observer = new Astronomy.Observer(state.lat, state.lon, 0);
    const rot = Astronomy.Rotation_EQJ_HOR(date, observer);

    const sun = bodyHorizon("Sun", date, observer);
    const moon = bodyHorizon("Moon", date, observer);
    state.sunAlt = sun.altitude;

    const illum = Astronomy.Illumination(Astronomy.Body.Moon, date);
    state.moonPhase = illum.phase_fraction;

    const magLimit = state.magLimit;
    const starCache = [];
    for (const s of state.catalog.stars) {
      if (s.m > magLimit) continue;
      const hor = eqToHor(s.ra, s.de, rot);
      starCache.push({
        az: hor.az,
        alt: hor.alt,
        m: s.m,
        n: s.n || null,
        c: s.c || null,
        rgb: bvToRgb(s.bv),
        size: Math.max(0.55, 5.0 - s.m * 0.75),
      });
    }
    state.starCache = starCache;

    const lineCache = [];
    const conAccum = {};
    if (state.showConstellations) {
      for (const con of state.catalog.lines) {
        for (const path of con.paths) {
          const pts = [];
          for (const [ra, de] of path) {
            pts.push(eqToHor(normalizeRa(ra), de, rot));
          }
          if (pts.length > 1) {
            lineCache.push({ id: con.id, pts });
            if (!conAccum[con.id]) conAccum[con.id] = { az: 0, alt: 0, n: 0 };
            for (const p of pts) {
              conAccum[con.id].az += p.az;
              conAccum[con.id].alt += p.alt;
              conAccum[con.id].n += 1;
            }
          }
        }
      }
    }
    state.lineCache = lineCache;
    state.conLabelCache = Object.entries(conAccum).map(([id, v]) => ({
      id,
      name: CON_NAMES[id] || id,
      az: v.az / v.n,
      alt: v.alt / v.n,
    }));

    const bodies = [];
    if (state.showPlanets) {
      bodies.push({
        az: sun.azimuth,
        alt: sun.altitude,
        label: "Sun",
        color: "#ffe08a",
        r: 14,
        kind: "sun",
      });
      bodies.push({
        az: moon.azimuth,
        alt: moon.altitude,
        label: "Moon",
        color: "#e8eef8",
        r: 9,
        kind: "moon",
        phase: state.moonPhase,
      });
      for (const p of PLANETS) {
        try {
          const h = bodyHorizon(p.body, date, observer);
          bodies.push({
            az: h.azimuth,
            alt: h.altitude,
            label: p.label,
            color: p.color,
            r: p.r,
            kind: "planet",
          });
        } catch (_) {}
      }
    }
    state.bodies = bodies;
    state.needsSky = false;

    if (!state.aimedOverhead) {
      aimAtOverhead();
      state.aimedOverhead = true;
    }
  }

  /** Point primary forward view at the Summer Triangle / brightest overhead sky. */
  function aimAtOverhead() {
    const names = ["Vega", "Deneb", "Altair"];
    let found = state.starCache.filter(
      (s) => s.n && names.includes(s.n) && s.alt > 5
    );
    if (found.length === 0) {
      found = state.starCache
        .filter((s) => s.n && s.alt > 45 && s.m < 2.0)
        .sort((a, b) => b.alt - a.alt)
        .slice(0, 5);
    }
    if (found.length === 0) {
      state.lookAlt = clamp(Math.max(55, state.lat), 25, 85);
      return;
    }

    let sx = 0;
    let sy = 0;
    let altSum = 0;
    for (const s of found) {
      sx += Math.cos(s.az * DEG2RAD);
      sy += Math.sin(s.az * DEG2RAD);
      altSum += s.alt;
    }
    state.lookAz = wrap360(Math.atan2(sy, sx) * RAD2DEG);
    state.lookAlt = clamp(altSum / found.length, 25, 85);
    broadcastView(true);
  }

  function drawBackground() {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, state.width, state.height);
  }

  function drawHorizon() {
    const pts = [];
    for (let i = 0; i <= 96; i++) {
      const az = (i / 96) * 360;
      const p = project(az, 0);
      if (p) pts.push(p);
    }
    if (pts.length < 2) return;
    ctx.beginPath();
    ctx.strokeStyle = "rgba(160,180,200,0.22)";
    ctx.lineWidth = 1;
    let started = false;
    for (const p of pts) {
      if (!started) {
        ctx.moveTo(p.x, p.y);
        started = true;
      } else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();

    const dirs = [[0, "N"], [90, "E"], [180, "S"], [270, "W"]];
    ctx.font = "600 11px " + getComputedStyle(document.body).fontFamily;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const [az, label] of dirs) {
      const p = project(az, 2);
      if (!p) continue;
      ctx.fillStyle = "rgba(200,210,230,0.45)";
      ctx.fillText(label, p.x, p.y);
    }
  }

  function drawLines(alpha) {
    if (!state.lineCache.length) return;
    ctx.strokeStyle = `rgba(150,165,210,${0.28 * alpha})`;
    ctx.lineWidth = 1;
    for (const { pts } of state.lineCache) {
      let started = false;
      ctx.beginPath();
      for (const pt of pts) {
        const p = project(pt.az, pt.alt);
        if (!p) {
          started = false;
          continue;
        }
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
  }

  function drawStars(alpha) {
    if (alpha < 0.04) return;
    ctx.save();
    for (const s of state.starCache) {
      const p = project(s.az, s.alt);
      if (!p) {
        s._x = null;
        s._y = null;
        continue;
      }
      s._x = p.x;
      s._y = p.y;
      let a = alpha * clamp(1.2 - s.m / 7, 0.2, 1);
      if (s.alt < 0) a *= 0.35;
      ctx.fillStyle = `rgba(${s.rgb[0]},${s.rgb[1]},${s.rgb[2]},${a})`;
      const r = s.size * (0.85 + 0.15 * p.depth);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TWO_PI);
      ctx.fill();
      if (s.m < 1.1) {
        ctx.fillStyle = `rgba(255,255,255,${0.14 * a})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 2.5, 0, TWO_PI);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawLabels(alpha) {
    if (!state.showLabels || alpha < 0.25) return;
    const fontFamily = getComputedStyle(document.body).fontFamily;
    const occupied = [];
    const fits = (x, y, tw, th) => {
      for (const b of occupied) {
        if (x < b.x + b.w && x + tw > b.x && y < b.y + b.h && y + th > b.y) return false;
      }
      return true;
    };

    // Constellation names (pink, like SkyMap)
    ctx.font = "12px " + fontFamily;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = `rgba(220,140,190,${0.55 * alpha})`;
    for (const c of state.conLabelCache) {
      const p = project(c.az, c.alt);
      if (!p || c.alt < -8) continue;
      const tw = ctx.measureText(c.name).width;
      if (!fits(p.x - tw / 2, p.y - 7, tw + 8, 16)) continue;
      ctx.fillText(c.name, p.x, p.y);
      occupied.push({ x: p.x - tw / 2, y: p.y - 7, w: tw + 8, h: 16 });
    }

    // Star names — bright first
    const named = state.starCache
      .filter((s) => s.n && s.m <= LABEL_MAG && s._x != null)
      .sort((a, b) => a.m - b.m);

    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    for (const s of named) {
      const size = s.m < 1.5 ? 12 : s.m < 2.5 ? 11 : 10;
      ctx.font = `${size}px ${fontFamily}`;
      const label = s.n;
      const tw = ctx.measureText(label).width;
      const x = s._x + 7;
      const y = s._y - 3;
      if (!fits(x, y - size, tw + 6, size + 4)) continue;
      const a = alpha * (s.alt < 0 ? 0.35 : 0.75);
      ctx.fillStyle = `rgba(230,235,245,${a})`;
      ctx.fillText(label, x, y);
      occupied.push({ x, y: y - size, w: tw + 6, h: size + 4 });
    }
  }

  function drawBodies(alpha) {
    for (const b of state.bodies) {
      const p = project(b.az, b.alt);
      if (!p) {
        b._x = null;
        b._y = null;
        continue;
      }
      b._x = p.x;
      b._y = p.y;
      const dim = b.alt < -1 ? 0.35 : 1;

      if (b.kind === "sun") {
        const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, b.r * 4);
        halo.addColorStop(0, `rgba(255,230,140,${0.85 * dim})`);
        halo.addColorStop(0.4, `rgba(255,180,60,${0.3 * dim})`);
        halo.addColorStop(1, "rgba(255,140,40,0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(p.x, p.y, b.r * 4, 0, TWO_PI);
        ctx.fill();
        ctx.fillStyle = `rgba(255,246,200,${dim})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, b.r, 0, TWO_PI);
        ctx.fill();
      } else if (b.kind === "moon") {
        ctx.fillStyle = `rgba(220,230,245,${dim})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, b.r, 0, TWO_PI);
        ctx.fill();
        ctx.fillStyle = `rgba(0,0,0,${0.75 * dim})`;
        ctx.beginPath();
        const ox = ((b.phase ?? 0.5) - 0.5) * b.r * 1.8;
        ctx.arc(p.x + ox, p.y, b.r * 0.92, 0, TWO_PI);
        ctx.fill();
      } else {
        ctx.fillStyle = b.color;
        ctx.globalAlpha = dim;
        ctx.beginPath();
        ctx.arc(p.x, p.y, b.r, 0, TWO_PI);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      if (state.showLabels) {
        ctx.fillStyle = `rgba(230,235,245,${0.75 * alpha * dim})`;
        ctx.font = "11px " + getComputedStyle(document.body).fontFamily;
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        ctx.fillText(b.label, p.x + b.r + 4, p.y - 2);
      }
    }
  }

  function pickAt(x, y) {
    let best = null;
    let bestD = 14 * 14;
    for (const b of state.bodies) {
      if (b._x == null) continue;
      const d = (b._x - x) ** 2 + (b._y - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = { kind: "body", item: b };
      }
    }
    for (const s of state.starCache) {
      if (s._x == null || (!s.n && s.m > 3.0)) continue;
      const d = (s._x - x) ** 2 + (s._y - y) ** 2;
      const lim = (s.size + 10) ** 2;
      if (d < lim && d < bestD) {
        bestD = d;
        best = { kind: "star", item: s };
      }
    }
    return best;
  }

  function showTooltip(hit, x, y) {
    if (!tooltipEl) return;
    if (!hit) {
      tooltipEl.hidden = true;
      return;
    }
    if (hit.kind === "star") {
      const s = hit.item;
      tooltipEl.innerHTML =
        `<strong>${s.n || "Star"}</strong>` +
        `mag ${s.m.toFixed(2)}` +
        (s.c ? `<br/>${s.c}` : "") +
        `<br/>alt ${s.alt.toFixed(1)}° · az ${s.az.toFixed(1)}°`;
    } else {
      const b = hit.item;
      tooltipEl.innerHTML =
        `<strong>${b.label}</strong>` +
        `alt ${b.alt.toFixed(1)}° · az ${b.az.toFixed(1)}°`;
    }
    tooltipEl.hidden = false;
    const tw = tooltipEl.offsetWidth || 120;
    const th = tooltipEl.offsetHeight || 48;
    tooltipEl.style.left = clamp(x + 14, 8, state.width - tw - 8) + "px";
    tooltipEl.style.top = clamp(y + 14, 8, state.height - th - 8) + "px";
  }

  let lastFrame = 0;
  let lastSkyAt = 0;
  let lastSimMinute = -1;

  function frame(now) {
    requestAnimationFrame(frame);
    if (now - lastFrame < MIN_FRAME_MS) return;
    lastFrame = now;

    // Also poke recompute when the clock minute changes (survives rAF pauses)
    const wall = Date.now();
    const minute = Math.floor(wall / 60000);
    if (minute !== lastSimMinute) {
      lastSimMinute = minute;
      state.needsSky = true;
    }

    if (state.needsSky || now - lastSkyAt > SKY_RECOMPUTE_MS) {
      try {
        recomputeSky();
      } catch (err) {
        console.warn("[SkyMap] recomputeSky failed", err);
      }
      lastSkyAt = now;
    }

    frameCam = cameraState();
    const alpha = starAlphaScale(state.sunAlt);
    drawBackground();
    drawHorizon();
    drawLines(alpha);
    drawStars(alpha);
    drawBodies(alpha);
    drawLabels(alpha);

    if (state.pointer && !state.dragging) {
      showTooltip(pickAt(state.pointer.x, state.pointer.y), state.pointer.x, state.pointer.y);
    }
  }

  function onPointerDown(e) {
    state.dragging = true;
    document.body.classList.add("dragging");
    state.lastPointer = { x: e.clientX, y: e.clientY };
    if (tooltipEl) tooltipEl.hidden = true;
  }

  function onPointerMove(e) {
    state.pointer = { x: e.clientX, y: e.clientY };
    if (!state.dragging || !state.lastPointer) return;
    const dx = e.clientX - state.lastPointer.x;
    const dy = e.clientY - state.lastPointer.y;
    state.lastPointer = { x: e.clientX, y: e.clientY };
    rotateView(dx, dy);
    broadcastView(false);
  }

  function onPointerUp() {
    state.dragging = false;
    document.body.classList.remove("dragging");
    state.lastPointer = null;
    broadcastView(true);
  }

  function onWheel(e) {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.09 : 1 / 1.09;
    state.fov = clamp(state.fov * factor, 20, 150);
    state.lastLocalInput = performance.now();
    broadcastView(true);
  }

  function onDblClick() {
    state.aimedOverhead = false;
    recomputeSky();
    state.lastLocalInput = performance.now();
    broadcastView(true);
  }

  function broadcastToSiblings(payload) {
    const bridge = state.bridge;
    if (!bridge) return;
    bridge.requestSiblingIds().then((ids) => {
      for (const id of ids || []) bridge.send(id, payload);
    }).catch(() => {});
  }

  function broadcastLayout() {
    const bounds = rememberSelfBounds();
    if (!state.bridge || !state.monitorId) return;
    broadcastToSiblings({
      type: "layout",
      id: state.monitorId,
      bounds,
    });
  }

  function broadcastView(force) {
    const now = performance.now();
    if (!force && now - state.lastViewBroadcast < VIEW_BROADCAST_MS) return;
    state.lastViewBroadcast = now;
    state.lastLocalInput = now;
    if (!state.bridge || !state.monitorId) return;
    const t = Date.now();
    state.lastRemoteViewT = Math.max(state.lastRemoteViewT, t);
    broadcastToSiblings({
      type: "view",
      id: state.monitorId,
      lookAz: state.lookAz,
      lookAlt: state.lookAlt,
      fov: state.fov,
      t,
    });
  }

  function onBridgeMessage(e) {
    const msg = e && (e.data !== undefined ? e.data : e.message);
    if (!msg || typeof msg !== "object") return;
    if (msg.id && msg.id === state.monitorId) return;

    if ((msg.type === "layout" || msg.type === "hello") && msg.bounds) {
      state.monitors[msg.id] = { ...msg.bounds, t: performance.now() };
      if (msg.type === "hello") {
        broadcastLayout();
        broadcastView(true);
      }
      // layout never overrides camera look — that was resetting pan
    } else if (msg.type === "view") {
      if (state.dragging) return;
      if (performance.now() - state.lastLocalInput < 500) return;
      if (!Number.isFinite(msg.t) || msg.t <= state.lastRemoteViewT) return;
      applyRemoteView(msg);
    }
  }

  function applyRemoteView(msg) {
    state.lastRemoteViewT = msg.t;
    if (Number.isFinite(msg.lookAz)) state.lookAz = wrap360(msg.lookAz);
    if (Number.isFinite(msg.lookAlt)) state.lookAlt = clamp(msg.lookAlt, -89.5, 89.5);
    if (Number.isFinite(msg.fov)) state.fov = clamp(msg.fov, 20, 150);
  }

  function withTimeout(promise, ms, fallback) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve(fallback);
      }, ms);
      Promise.resolve(promise).then(
        (v) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(v);
        },
        () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      );
    });
  }

  function hasOctosHost() {
    return !!(window.chrome && window.chrome.webview);
  }

  async function bindMonitorBridge() {
    if (typeof octos === "undefined" || !hasOctosHost()) {
      state.bridge = null;
      return;
    }
    try {
      const bridge = new octos.MonitorBridge();
      state.bridge = bridge;
      bridge.on("message", onBridgeMessage);
      const id = await withTimeout(bridge.requestId(), 800, null);
      if (!id) {
        state.bridge = null;
        return;
      }
      state.monitorId = id;
      rememberSelfBounds();
      broadcastToSiblings({
        type: "hello",
        id,
        bounds: localBounds(),
      });
      broadcastLayout();
      setInterval(broadcastLayout, LAYOUT_PING_MS);
    } catch (_) {
      state.bridge = null;
    }
  }

  function applyOption(id, value) {
    switch (id) {
      case "latitude":
        state.lat = clamp(parseFloat(value), -90, 90) || 0;
        state.needsSky = true;
        break;
      case "longitude":
        state.lon = clamp(parseFloat(value), -180, 180) || 0;
        state.needsSky = true;
        break;
      case "magnitudeLimit":
        state.magLimit = parseFloat(value) || 5.8;
        state.needsSky = true;
        break;
      case "showConstellations":
        state.showConstellations = !!value;
        state.needsSky = true;
        break;
      case "showLabels":
        state.showLabels = !!value;
        break;
      case "showPlanets":
        state.showPlanets = !!value;
        state.needsSky = true;
        break;
      case "spanMonitors":
        state.spanMonitors = !!value;
        rememberSelfBounds();
        broadcastLayout();
        break;
      case "spanFront":
        state.spanFront = String(value || "Primary (availLeft=0)");
        break;
      case "spanFlip":
        state.spanFlip = !!value;
        break;
      case "timeScale": {
        const key = String(value);
        state.timeScale = TIME_SCALES[key] ?? 1;
        state.simEpoch = simDate().getTime();
        state.wallEpoch = performance.now();
        state.needsSky = true;
        break;
      }
      case "resetView":
        if (value) {
          onDblClick();
          if (typeof octos !== "undefined") {
            try {
              new octos.UserOptions().setOption("resetView", false);
            } catch (_) {}
          }
        }
        break;
      default:
        break;
    }
  }

  function bindOptions() {
    if (typeof octos === "undefined") return;
    try {
      const userOptions = new octos.UserOptions();
      const onOpt = ({ id, value }) => applyOption(id, value);
      userOptions.on("change", onOpt);
      userOptions.on("load", onOpt);
      userOptions.requestOptions().then((options) => {
        for (const [id, opt] of Object.entries(options || {})) {
          if (opt && "value" in opt) applyOption(id, opt.value);
        }
      }).catch(() => {});
    } catch (_) {}
  }

  function restoreView() {
    try {
      const raw = localStorage.getItem("skymap-view-v2");
      if (!raw) {
        // Drop stale south-facing view from older builds
        localStorage.removeItem("skymap-view");
        return;
      }
      const v = JSON.parse(raw);
      if (Number.isFinite(v.lookAz)) state.lookAz = v.lookAz;
      if (Number.isFinite(v.lookAlt)) state.lookAlt = clamp(v.lookAlt, -89, 89);
      if (Number.isFinite(v.fov)) state.fov = v.fov;
      state.aimedOverhead = true;
    } catch (_) {}
  }

  function persistView() {
    try {
      localStorage.setItem(
        "skymap-view-v2",
        JSON.stringify({
          lookAz: state.lookAz,
          lookAlt: state.lookAlt,
          fov: state.fov,
        })
      );
    } catch (_) {}
  }

  async function init() {
    restoreView();
    resize();
    bindOptions();

    window.addEventListener("resize", resize);
    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDblClick);
    window.addEventListener("beforeunload", persistView);
    setInterval(persistView, 5000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        state.needsSky = true;
        lastSkyAt = 0;
      }
    });

    // Heartbeat: Octos may throttle rAF while the desktop is covered
    setInterval(() => {
      state.needsSky = true;
    }, 5000);

    requestAnimationFrame(frame);

    try {
      const res = await fetch("data/catalog.json");
      if (!res.ok) throw new Error("catalog HTTP " + res.status);
      state.catalog = await res.json();
      state.needsSky = true;
    } catch (err) {
      console.error(err);
    }

    await bindMonitorBridge();
    state.needsSky = true;
  }

  init().catch((err) => {
    console.error(err);
    requestAnimationFrame(frame);
  });
})();
