// Mandelbrot kernels: direct double, perturbation, and perturbation + BLA.
//
// Build (no -ffast-math: BLA relies on well-behaved inf/NaN handling):
//
//   emcc mandelbrot.cpp -O3 -ffp-contract=off \
//     -s MODULARIZE=1 -s EXPORT_NAME=MandelbrotModule \
//     -s ALLOW_MEMORY_GROWTH=1 -s ENVIRONMENT=worker,web \
//     -s EXPORTED_FUNCTIONS='["_refBuf","_buildBLA","_tileBuf","_renderDirect","_renderPerturb","_exposeHeap","_blaNodes"]' \
//     -o mandelbrot.js
//
// Output: one float32 per pixel = smooth iteration count mu (>0), or -1 for
// "inside the set". Coloring happens in JS, so palettes change without recompute.
//
// How deep zooms work
//   JS computes ONE reference orbit Z_n in arbitrary precision (BigInt) and uploads
//   it as doubles (refBuf). Each pixel then iterates only its tiny offset d from
//   that orbit:      d' = 2*Z*d + d^2 + dc          (plain doubles are enough)
//   - Rebasing: when |Z+d| < |d| (or the reference ends) restart at Z_0 with
//     d = Z+d. This removes the classic "glitches" with no extra reference orbits.
//   - BLA (bilinear approximation): while |d| is small relative to Z, whole runs
//     of iterations collapse into  d' = A*d + B*dc  . A binary tree of such
//     runs lets a pixel jump 2^k iterations at once. This is the big speedup.
#include <emscripten.h>
#include <cstdint>
#include <cstddef>
#include <vector>
#include <cmath>
#include <algorithm>

namespace
{
    const double BAIL2 = 65536.0; // escape radius 256: gives a very smooth mu

    std::vector<double> refZ; // interleaved re,im for Z_0..Z_L
    int refL = 0;             // number of steps stored (Z_L is the last point)
    std::vector<float> outBuf;

    // ---- BLA table ----
    // Level 0 (single steps) is synthesized from refZ on the fly.
    // Level k >= 1: node i covers reference steps [i*2^k, (i+1)*2^k).
    struct Node
    {
        double ax, ay, bx, by, r;
    };
    struct Level
    {
        size_t off;
        int cnt;
    };
    std::vector<double> bla; // 5 doubles per node
    std::vector<Level> levels;
    int blaK = 0; // highest usable level (0 = BLA disabled)
    double blaEps = 0, blaDcMax = 0;

    inline Node leaf(int n)
    {
        double zx = refZ[2 * n], zy = refZ[2 * n + 1];
        double mag = std::sqrt(zx * zx + zy * zy);
        return {2 * zx, 2 * zy, 1.0, 0.0, blaEps * mag};
    }

    inline Node fetch(int k, int i)
    {
        if (k == 0)
            return leaf(i);
        const double *p = &bla[levels[k].off + 5 * (size_t)i];
        return {p[0], p[1], p[2], p[3], p[4]};
    }

    // x happens first (steps l_x), then y.
    inline Node merge(const Node &x, const Node &y)
    {
        Node o;
        o.ax = y.ax * x.ax - y.ay * x.ay;
        o.ay = y.ax * x.ay + y.ay * x.ax;
        o.bx = y.ax * x.bx - y.ay * x.by + y.bx;
        o.by = y.ax * x.by + y.ay * x.bx + y.by;
        double absAx = std::sqrt(x.ax * x.ax + x.ay * x.ay);
        double absBx = std::sqrt(x.bx * x.bx + x.by * x.by);
        double room = y.r - absBx * blaDcMax; // what's left of y's radius after x
        double r2;
        if (!(room > 0))
            r2 = 0;
        else if (absAx > 0)
            r2 = room / absAx;
        else
            r2 = 1e300;
        if (!(r2 == r2))
            r2 = 0;
        double r = x.r < r2 ? x.r : r2;
        if (!(r > 0))
            r = 0;
        o.r = r;
        return o;
    }

    const double LOG2 = 0.6931471805599453;

    inline float smoothMu(int iter, double zz)
    {
        double log_zn = std::log(zz) / 2.0;
        double nu = std::log(log_zn / LOG2) / LOG2;
        double mu = iter + 1 - nu;
        if (mu < 0.01)
            mu = 0.01;
        return (float)mu;
    }
}

extern "C"
{
    // ------------------------------------------------------------------
    // Memory handed to JS
    // ------------------------------------------------------------------
    EMSCRIPTEN_KEEPALIVE
    double *refBuf(int L)
    {
        refZ.assign(2 * (size_t)(L + 1), 0.0);
        refL = L;
        blaK = 0; // table is stale until buildBLA is called
        return refZ.data();
    }

    EMSCRIPTEN_KEEPALIVE
    float *tileBuf(int nFloats)
    {
        outBuf.resize((size_t)nFloats);
        return outBuf.data();
    }

    EMSCRIPTEN_KEEPALIVE
    void exposeHeap()
    {
        EM_ASM({ Module.HEAPU8 = HEAPU8; });
    }

    // ------------------------------------------------------------------
    // Build the BLA tree. dcMax = largest |dc| any pixel can have (world units).
    // eps ~ 2^-24 is conservative; larger = faster but can band.
    // ------------------------------------------------------------------
    EMSCRIPTEN_KEEPALIVE
    int buildBLA(double dcMax, double eps)
    {
        blaEps = eps;
        blaDcMax = dcMax;
        levels.clear();
        levels.push_back({0, refL}); // level 0 placeholder
        bla.clear();
        int k = 0;
        int cnt = refL;
        while (true)
        {
            int ncnt = cnt / 2;
            if (ncnt < 1 || k >= 24)
                break;
            k++;
            Level lv = {bla.size(), ncnt};
            levels.push_back(lv);
            bla.resize(bla.size() + 5 * (size_t)ncnt);
            for (int i = 0; i < ncnt; i++)
            {
                Node m = merge(fetch(k - 1, 2 * i), fetch(k - 1, 2 * i + 1));
                double *p = &bla[lv.off + 5 * (size_t)i];
                p[0] = m.ax;
                p[1] = m.ay;
                p[2] = m.bx;
                p[3] = m.by;
                p[4] = m.r;
            }
            cnt = ncnt;
        }
        blaK = k;
        return k;
    }

    EMSCRIPTEN_KEEPALIVE
    int blaNodes() { return (int)(bla.size() / 5); }

    // ------------------------------------------------------------------
    // Direct double-precision kernel (shallow views).
    //
    // The tile covers grid rows [yStart,yEnd) of a (gw x gh) grid whose cells are
    // k x k screen pixels (k=1 -> full resolution; k>1 -> fast preview).
    // W,H = full-resolution canvas size. out row r is (gy - yStart).
    // ------------------------------------------------------------------
    EMSCRIPTEN_KEEPALIVE
    void renderDirect(int gw, int gh, int k, int W, int H,
                      double cx, double cy, double scale, int maxIter,
                      int yStart, int yEnd)
    {
        const double sigma = scale / H;
        const double eps = sigma * 1e-3; // periodicity tolerance
        float *out = outBuf.data();

        for (int gy = yStart; gy < yEnd; gy++)
        {
            double y0 = (H * 0.5 - (gy + 0.5) * k) * sigma + cy;
            for (int gx = 0; gx < gw; gx++)
            {
                double x0 = ((gx + 0.5) * k - W * 0.5) * sigma + cx;
                float &res = out[(size_t)(gy - yStart) * gw + gx];

                // main cardioid / period-2 bulb
                double q = (x0 - 0.25) * (x0 - 0.25) + y0 * y0;
                if (q * (q + (x0 - 0.25)) <= 0.25 * y0 * y0 ||
                    (x0 + 1) * (x0 + 1) + y0 * y0 <= 0.0625)
                {
                    res = -1.f;
                    continue;
                }

                double x = 0, y = 0, sx = 0, sy = 0;
                int iter = 0, nextSave = 8;
                bool inside = false;
                while (iter < maxIter)
                {
                    double xx = x * x, yy = y * y;
                    if (xx + yy > BAIL2)
                        break;
                    y = 2 * x * y + y0;
                    x = xx - yy + x0;
                    iter++;
                    // Brent-style periodicity check
                    if (std::fabs(x - sx) < eps && std::fabs(y - sy) < eps)
                    {
                        inside = true;
                        break;
                    }
                    if (iter == nextSave)
                    {
                        sx = x;
                        sy = y;
                        nextSave <<= 1;
                    }
                }
                if (inside || iter >= maxIter)
                    res = -1.f;
                else
                    res = smoothMu(iter, x * x + y * y);
            }
        }
    }

    // ------------------------------------------------------------------
    // Perturbation kernel with rebasing, plus BLA when buildBLA() was called.
    // (rox, roy) = where the reference point sits, in pixels from the view
    // centre (x right, y up). dc for a pixel = (its offset - ref offset) * sigma.
    // ------------------------------------------------------------------
    EMSCRIPTEN_KEEPALIVE
    void renderPerturb(int gw, int gh, int k, int W, int H,
                       double scale, double rox, double roy, int maxIter,
                       int yStart, int yEnd)
    {
        const double sigma = scale / H;
        const int L = refL;
        const double *Z = refZ.data();
        float *out = outBuf.data();
        const bool useBla = blaK >= 1;

        for (int gy = yStart; gy < yEnd; gy++)
        {
            double fy = H * 0.5 - (gy + 0.5) * k;
            double dcy = (fy - roy) * sigma;
            for (int gx = 0; gx < gw; gx++)
            {
                double fx = (gx + 0.5) * k - W * 0.5;
                double dcx = (fx - rox) * sigma;

                double dx = 0, dy = 0, zx = 0, zy = 0;
                int i = 0, j = 0;
                bool escaped = false;

                while (i < maxIter)
                {
                    bool jumped = false;
                    if (useBla)
                    {
                        int kmax = (j == 0) ? blaK : std::min(blaK, __builtin_ctz((unsigned)j));
                        if (kmax >= 1)
                        {
                            // inf-norm * sqrt2 >= 2-norm, so this test is conservative
                            double md = std::max(std::fabs(dx), std::fabs(dy)) * 1.4142135623730951;
                            for (int lv = kmax; lv >= 1; --lv)
                            {
                                int idx = j >> lv;
                                if (idx >= levels[lv].cnt)
                                    continue;
                                int len = 1 << lv;
                                if (i + len > maxIter)
                                    continue;
                                const double *nd = &bla[levels[lv].off + 5 * (size_t)idx];
                                if (md < nd[4])
                                {
                                    double ndx = nd[0] * dx - nd[1] * dy + nd[2] * dcx - nd[3] * dcy;
                                    double ndy = nd[0] * dy + nd[1] * dx + nd[2] * dcy + nd[3] * dcx;
                                    dx = ndx;
                                    dy = ndy;
                                    i += len;
                                    j += len;
                                    jumped = true;
                                    break;
                                }
                            }
                        }
                    }
                    if (!jumped)
                    {
                        double Zx = Z[2 * j], Zy = Z[2 * j + 1];
                        double ndx = 2 * (Zx * dx - Zy * dy) + dcx;
                        double ndy = 2 * (Zx * dy + Zy * dx) + dcy;
                        // d^2 is negligible (and would hit denormals) once |d| is tiny
                        if (std::fabs(dx) > 1e-140 || std::fabs(dy) > 1e-140)
                        {
                            ndx += dx * dx - dy * dy;
                            ndy += 2 * dx * dy;
                        }
                        dx = ndx;
                        dy = ndy;
                        i++;
                        j++;
                    }

                    zx = Z[2 * j] + dx;
                    zy = Z[2 * j + 1] + dy;
                    double zz = zx * zx + zy * zy;
                    if (zz > BAIL2)
                    {
                        escaped = true;
                        break;
                    }
                    // rebase: z got smaller than d (or reference ran out)
                    if (j >= L || std::max(std::fabs(zx), std::fabs(zy)) < std::max(std::fabs(dx), std::fabs(dy)))
                    {
                        dx = zx;
                        dy = zy;
                        j = 0;
                    }
                }

                out[(size_t)(gy - yStart) * gw + gx] =
                    escaped ? smoothMu(i, zx * zx + zy * zy) : -1.f;
            }
        }
    }
}