// ===== core: arbitrary-precision helpers, reference orbit, color engine =====
// Pure functions only (no DOM), shared by the page, the workers and the Node tests.

const CP = 1100;              // fixed-point fraction bits of the stored view centre
const MIN_SCALE = 1e-280;     // smallest view height (scale is a plain double)
const BAIL2 = 65536;          // |z| > 256

const _f64 = new Float64Array(1);
const _u64 = new BigUint64Array(_f64.buffer);

// double -> BigInt fixed point with `bits` fraction bits (exact up to truncation)
function dtoFixed(v, bits) {
    if (v === 0 || !isFinite(v)) return 0n;
    _f64[0] = Math.abs(v);
    const b = _u64[0];
    const e = Number((b >> 52n) & 0x7ffn);
    let m = b & 0xfffffffffffffn;
    let sh;
    if (e === 0) sh = -1074; else { m |= 1n << 52n; sh = e - 1075; }
    const s = bits + sh;
    const r = s >= 0 ? (m << BigInt(s)) : (m >> BigInt(-s));
    return v < 0 ? -r : r;
}

function ldexp(m, e) {
    while (e > 1000) { m *= 2 ** 1000; e -= 1000; }
    while (e < -1000) { m *= 2 ** -1000; e += 1000; }
    return m * 2 ** e;
}

// BigInt fixed point -> double (any magnitude; not for hot loops)
function fixedToD(b, bits) {
    if (b === 0n) return 0;
    const neg = b < 0n; if (neg) b = -b;
    const nb = b.toString(2).length;
    const sh = nb > 64 ? nb - 64 : 0;
    const v = ldexp(Number(b >> BigInt(sh)), sh - bits);
    return neg ? -v : v;
}

// decimal string ("-0.7436438870371587047...") -> fixed point
function decToFixed(str, bits) {
    str = str.trim();
    let neg = false;
    if (str[0] === '-') { neg = true; str = str.slice(1); } else if (str[0] === '+') str = str.slice(1);
    let [ip, fp = ''] = str.split('.');
    const den = 10n ** BigInt(fp.length);
    const num = BigInt((ip || '0') + fp);
    const r = (num << BigInt(bits)) / den;
    return neg ? -r : r;
}

// fixed point -> decimal string with `digits` decimals (for display / sharing)
function fixedToDec(b, bits, digits) {
    const neg = b < 0n; if (neg) b = -b;
    const scaled = (b * 10n ** BigInt(digits)) >> BigInt(bits);
    let s = scaled.toString().padStart(digits + 1, '0');
    const out = s.slice(0, s.length - digits) + (digits ? '.' + s.slice(s.length - digits) : '');
    return (neg ? '-' : '') + out;
}

function precisionBits(scale, H) {
    const sigma = scale / H;
    return Math.min(CP, Math.max(128, Math.ceil(-Math.log2(sigma)) + 128));
}

// Reference orbit of c = (cxP, cyP), both fixed point with P fraction bits.
// Returns Z as interleaved doubles (Z_0 .. Z_L) and L (number of steps). The orbit
// stops when |Z| > 256 (L < maxIter) or after maxIter steps (never escaped).
// `ctl.abort()` is polled so stale jobs stop early; the loop yields to the event loop.
async function computeRefOrbit(cxP, cyP, P, maxIter, ctl) {
    const sh = BigInt(P);
    const shD = BigInt(Math.max(0, P - 1000));
    const scl = 2 ** -Math.min(P, 1000);
    let Z = new Float64Array(2 * (maxIter + 1));
    let x = 0n, y = 0n, L = maxIter;
    let lastYield = Date.now();
    for (let n = 1; n <= maxIter; n++) {
        const xx = (x * x) >> sh, yy = (y * y) >> sh, xy = (x * y) >> sh;
        x = xx - yy + cxP;
        y = (xy << 1n) + cyP;
        const dx = Number(x >> shD) * scl, dy = Number(y >> shD) * scl;
        Z[2 * n] = dx; Z[2 * n + 1] = dy;
        if (dx * dx + dy * dy > BAIL2) { L = n; break; }
        if ((n & 255) === 0 && ctl) {
            if (Date.now() - lastYield > 25) {
                await new Promise(r => setTimeout(r, 0));
                lastYield = Date.now();
                if (ctl.abort()) return null;
            }
        }
    }
    if (L < maxIter) Z = Z.slice(0, 2 * (L + 1));
    return { Z, L, escaped: L < maxIter };
}

// Reference at (centre + offset pixels) -- offsets in pixels, y up, from view centre.
async function computeRefAt(cx, cy, scale, H, offX, offY, maxIter, ctl) {
    const sigma = scale / H;
    const P = precisionBits(scale, H);
    const down = BigInt(CP - P);
    const rx = (cx + dtoFixed(offX * sigma, CP)) >> down;
    const ry = (cy + dtoFixed(offY * sigma, CP)) >> down;
    return computeRefOrbit(rx, ry, P, maxIter, ctl);
}

// Iteration budget grows with depth. `boost` is a user multiplier.
function iterBudget(scale, initialScale, boost) {
    const d = Math.max(0, Math.log2(initialScale / scale));
    return Math.min(400000, Math.round((400 + 80 * d + 0.03 * d * d) * boost));
}

// ---------------------------------------------------------------------------
// Color engine. The kernel returns smooth iteration counts mu; we keep
// lf = log2(mu+1) (or -1 for interior) and colorize from that, so palette,
// cycling and lighting changes never need a recompute.
// ---------------------------------------------------------------------------
const PALETTES = [
    { name: 'Aurora', stops: ['#02040f', '#0a2a6b', '#1f78d1', '#7be0ff', '#fffbe8', '#ffc65a', '#e2582a', '#6b1a3c', '#1a0b2e'] },
    { name: 'Inferno', stops: ['#050008', '#2b0a4a', '#8a1d5c', '#e5472f', '#ff9d1a', '#ffe680', '#fffbe0', '#ff9d1a', '#7a1030'] },
    { name: 'Deep Sea', stops: ['#00060f', '#02263d', '#046a7e', '#10b5a4', '#9af0c8', '#f4fff0', '#58c6e8', '#1a5aa8', '#091a55'] },
    { name: 'Neon', stops: ['#0a0014', '#3a0a7a', '#c21ad0', '#ff5fa8', '#ffe45e', '#5affc0', '#17b9ff', '#4a2bd8', '#16064a'] },
    { name: 'Electric', stops: ['#000000', '#101a8a', '#2f5bff', '#9de4ff', '#ffffff', '#ffd27a', '#ff6a2b', '#8a0f3c', '#190418'] },
    { name: 'Verdant', stops: ['#010b06', '#0b3b1f', '#2f8a2f', '#b4e04a', '#fff6c2', '#f0a63a', '#a8382a', '#4a1a3a', '#0d1a2a'] },
    { name: 'Sunset', stops: ['#0b0420', '#3a1060', '#a3237d', '#f0506e', '#ffa75a', '#ffe9a0', '#ffd0e0', '#9a7ae0', '#2c1a6a'] },
    { name: 'Ice', stops: ['#030814', '#0d2a5a', '#2b6fb8', '#8fd0f2', '#f2fbff', '#b8c8f0', '#6a6ad0', '#2a1a78', '#0a0a30'] },
];

function hexToRgb(h) {
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

// Smooth periodic gradient -> LUT of N packed ABGR ints (little-endian RGBA bytes).
// Interpolated in linear-ish space with a cosine ease so stops blend softly.
function buildLUT(stops, N) {
    N = N || 4096;
    const cols = stops.map(hexToRgb);
    const n = cols.length;
    const lut = new Uint32Array(N);
    for (let i = 0; i < N; i++) {
        const t = (i / N) * n;
        const a = Math.floor(t) % n, b = (a + 1) % n;
        let f = t - Math.floor(t);
        f = f * f * (3 - 2 * f); // smoothstep
        const A = cols[a], B = cols[b];
        const r = A[0] + (B[0] - A[0]) * f, g = A[1] + (B[1] - A[1]) * f, bl = A[2] + (B[2] - A[2]) * f;
        lut[i] = (255 << 24) | (Math.round(bl) << 16) | (Math.round(g) << 8) | Math.round(r);
    }
    return lut;
}

// mu -> lf, applied once when tile data arrives (interior stays -1)
function muToLf(mu, out) {
    for (let i = 0; i < mu.length; i++) {
        const m = mu[i];
        out[i] = m > 0 ? Math.log2(m + 1) : -1;
    }
}

// Colorize rows [y0,y1) of a W x H image from the grid field `lf` (gw x gh, cell size k).
// p = { lut, density, phase, relief, light, interior }
function colorize(lf, gw, gh, k, W, y0, y1, img32, p) {
    const lut = p.lut, N = lut.length, dens = p.density, ph = p.phase;
    const relief = p.relief, interior = p.interior >>> 0;
    const inv = 1 / k;
    // light from the upper-left
    const lx = -0.62, ly = -0.62, strength = relief;
    for (let y = y0; y < y1; y++) {
        const gy = Math.min(gh - 1, (y * inv) | 0);
        const row = gy * gw;
        const up = Math.max(0, gy - 1) * gw, dn = Math.min(gh - 1, gy + 1) * gw;
        let o = y * W;
        for (let x = 0; x < W; x++, o++) {
            const gx = Math.min(gw - 1, (x * inv) | 0);
            const v = lf[row + gx];
            if (v < 0) { img32[o] = interior; continue; }
            let t = v * dens + ph;
            t -= Math.floor(t);
            let c = lut[(t * N) | 0];
            if (strength > 0) {
                const gl = Math.max(0, gx - 1), gr = Math.min(gw - 1, gx + 1);
                let a = lf[row + gl], b = lf[row + gr], u = lf[up + gx], d = lf[dn + gx];
                if (a < 0) a = v; if (b < 0) b = v; if (u < 0) u = v; if (d < 0) d = v;
                // height field slopes (per grid cell); soft-limited so filaments don't blow out
                let sx = (b - a) * 3.0, sy = (d - u) * 3.0;
                const m = Math.sqrt(sx * sx + sy * sy);
                if (m > 1) { sx /= m; sy /= m; }
                const lit = (sx * lx + sy * ly); // -1..1
                const sh = 1 + strength * lit * 0.9;
                const r = (c & 255) * sh, g = ((c >> 8) & 255) * sh, bl = ((c >> 16) & 255) * sh;
                c = (255 << 24) | ((bl > 255 ? 255 : bl < 0 ? 0 : bl) << 16) | ((g > 255 ? 255 : g < 0 ? 0 : g) << 8) | (r > 255 ? 255 : r < 0 ? 0 : r);
            }
            img32[o] = c;
        }
    }
}

if (typeof module !== 'undefined') {
    module.exports = {
        CP, MIN_SCALE, BAIL2, dtoFixed, fixedToD, decToFixed, fixedToDec, ldexp, precisionBits,
        computeRefOrbit, computeRefAt, iterBudget, PALETTES, buildLUT, muToLf, colorize
    };
}