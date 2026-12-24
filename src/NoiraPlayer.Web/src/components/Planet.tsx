import { memo, useId } from 'react';

const { cos, sin } = Math;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function smooth(n: number) {
  const t = clamp(n);
  return t * t * (3 - 2 * t);
}
const span = (v: number, a: number, b: number) => smooth((v - a) / (b - a));
const cache = new Map<number, string>();

// Keep the seed mapping and noise sequence stable across sign-ins and builds.
function makeNoise(seed: number) {
  let z = seed | 0;
  const next = () => {
    z = (z + 0x6d2b79f5) | 0;
    let u = Math.imul(z ^ (z >>> 15), 1 | z);
    u = (u + Math.imul(u ^ (u >>> 7), 61 | u)) ^ u;
    return ((u ^ (u >>> 14)) >>> 0) / 4294967296;
  };
  const lattice = Float32Array.from({ length: 65536 }, () => next() * 2 - 1);
  const n = (a: number, b: number) => {
    let x = Math.floor(a),
      y = Math.floor(b),
      f = a - x,
      g = b - y;
    f = f * f * f * (f * (f * 6 - 15) + 10);
    g = g * g * g * (g * (g * 6 - 15) + 10);
    x &= 255;
    y &= 255;
    const w = (x + 1) & 255,
      i = y * 256,
      j = ((y + 1) & 255) * 256;
    return mix(mix(lattice[i + x], lattice[i + w], f), mix(lattice[j + x], lattice[j + w], f), g);
  };
  const fb = (a: number, b: number) =>
    n(a, b) * 0.56 +
    n(b * 2.12 + 13, -a * 2.12) * 0.26 +
    n(3.54 * a + 2.2 * b, 3.54 * b - 2.2 * a) * 0.13 +
    n(b * 8.7, a * 8.7) * 0.07;
  return { n, fb, next };
}
function pigment(id: number) {
  const key = id,
    kind = 1 + (id % 3);
  if (cache.has(key)) return cache.get(key);
  if (cache.size >= 24) cache.delete(cache.keys().next().value!);
  const { n, fb, next } = makeNoise(id);
  const size = 176;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!,
    img = ctx.createImageData(size, size),
    out = img.data;
  const tilt = (next() - 0.5) * 1.16,
    ct = cos(tilt),
    st = sin(tilt),
    off = next() * 52,
    axis = (next() - 0.5) * 0.72;
  const freq = 15 + next() * 7;
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) * 2) / size - 1,
        y = ((j + 0.5) * 2) / size - 1,
        r = x * x + y * y;
      if (r > 1) continue;
      const z = Math.sqrt(1 - r),
        a = ct * x - st * y,
        b = ct * y + st * x,
        lon = a * (1 + 0.57 * (1 - z)),
        lat = b + axis * z;
      const u = off + lon,
        v = off + lat;
      let value = 0;
      if (kind === 1) {
        const dust = next() - 0.5;
        const sand = n(u * 43, v * 43),
          patch = fb(6 * u, 6 * v);
        value = dust * 0.64 + patch * 0.31 + sand * 0.23 + (dust > 0.473 ? 0.48 : 0);
      } else if (kind === 2) {
        const turbulence = fb(u * 2.1, v * 4.3),
          drift = fb(u * 0.89 - 5, v * 3.2 + turbulence * 0.68);
        const bend = lat + drift * 0.177 + turbulence * 0.099 + fb(u * 5, v * 7) * 0.018;
        const phase = freq * bend + off;
        value =
          0.27 * sin(phase) +
          0.1 * sin(phase * 2.15 + 0.8) +
          0.12 * sin(phase * 4.19) +
          0.25 * n(u * 0.91, 13 * bend) +
          0.13 * n(u * 2, 27 * bend) +
          0.11 * drift +
          0.16 * Math.pow(Math.max(0, sin(phase * 2 + 0.8)), 10);
      } else {
        const shift = fb(u * 5.5, v * 5.5),
          height =
            fb(u * 3.65 + shift * 0.84, v * 3.65 + fb(v * 6, u * 6) * 0.67) +
            shift * 0.24 +
            fb(u * 23, v * 23) * 0.115;
        value =
          span(height, -0.06, 0.02) * 0.34 +
          span(height, 0.21, 0.27) * 0.23 +
          span(height, 0.34, 0.38) * 0.19 -
          0.26 +
          shift * 0.16 +
          (next() - 0.5) * 0.09;
      }
      const k = (j * size + i) * 4,
        bright = value > 0;
      out[k] = bright ? 193 : 6;
      out[k + 1] = bright ? 174 : 2;
      out[k + 2] = bright ? 255 : 32;
      out[k + 3] =
        Math.min(200, Math.abs(value) * (kind === 1 ? 141 : kind === 2 ? 169 : 158)) * smooth(z * 6);
    }
  ctx.putImageData(img, 0, 0);
  const src = canvas.toDataURL();
  cache.set(key, src);
  return src;
}

let light: string | undefined;
// Pre-render the shared diffuse sphere and atmospheric limb once. Only its
// orientation changes as a planet moves. The surface stays in local coordinates.
function radiance() {
  if (light) return light;
  const N = 300,
    canvas = document.createElement('canvas');
  canvas.width = canvas.height = N;
  const ctx = canvas.getContext('2d')!,
    image = ctx.createImageData(N, N),
    px = image.data;
  const depth = -0.1,
    lateral = Math.sqrt(1 - depth * depth);
  const palette = [
    [11, 8, 30],
    [27, 15, 69],
    [54, 30, 118],
    [92, 54, 183],
    [140, 95, 233],
    [191, 157, 255],
  ];
  const vals = [0, 0.13, 0.3, 0.53, 0.77, 1];
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) * 2.5) / N - 1.25,
        y = ((j + 0.5) * 2.5) / N - 1.25,
        r = Math.hypot(x, y),
        p = (j * N + i) * 4;
      const direction = Math.max(0, -x / (r + 0.00001)),
        h = Math.max(0, 1 - r),
        q = Math.max(0, r - 1);
      const angleGlow = Math.pow(direction, 2.25);
      if (r > 1.005) {
        const aura =
          0.32 *
          angleGlow *
          (0.58 * Math.exp(-q * 26) + 0.42 * Math.exp(-q * 12)) *
          smooth((0.25 - q) / 0.14);
        px[p] = 162;
        px[p + 1] = 133;
        px[p + 2] = 255;
        px[p + 3] = 255 * aura;
        continue;
      }
      const z = Math.sqrt(Math.max(0, 1 - r * r)),
        mu = -x * lateral + depth * z;
      const penumbra = 0.155;
      const diffuse = (mu + Math.sqrt(mu * mu + penumbra * penumbra)) * 0.5;
      const reflected = 0.015 + 0.045 * Math.pow(Math.max(0, x), 2.25) + 0.025 * z;
      const twilight = 0.088 * Math.exp(-Math.pow((mu + 0.045) / 0.28, 2));
      const lit = clamp(reflected + twilight + 0.87 * Math.pow(diffuse, 0.88));
      let k = 1;
      while (k < 5 && lit > vals[k]) k++;
      const fraction = (lit - vals[k - 1]) / (vals[k] - vals[k - 1]);
      const limb = Math.pow(direction, 1.6) * (0.58 * Math.exp(-h * 65) + 0.42 * Math.exp(-h * 14));
      const rim = 0.92 * limb + 0.032 * Math.exp(-h * 54);
      const cool = 0.14 * Math.pow(Math.max(0, x), 2) * Math.exp(-h * 8);
      for (let c = 0; c < 3; c++) {
        const shade = mix(palette[k - 1][c], palette[k][c], fraction);
        const edge = mix(shade, [219, 230, 255][c], rim);
        px[p + c] = mix(edge, [114, 101, 235][c], cool);
      }
      const aa = smooth((1.005 - r) * 100);
      px[p + 3] = 255 * mix(0.32 * angleGlow * Math.exp(-q * 20), 1, aa);
    }
  ctx.putImageData(image, 0, 0);
  const src = canvas.toDataURL();
  light = src;
  return src;
}

export const Planet = memo(function Planet({
  seed,
  angle = 4.64,
  active = true,
}: {
  seed: number;
  angle?: number;
  active?: boolean;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const enabled = typeof CanvasRenderingContext2D !== 'undefined';
  return (
    <svg className="server-planet" viewBox="-100 -100 200 200" aria-hidden="true">
      <defs>
        <linearGradient id={'veil' + id}>
          {[
            [0, 0.31],
            [0.12, 0.75],
            [0.26, 0.85],
            [0.5, 0.45],
            [0.78, 0.13],
            [1, 0.04],
          ].map(([pos, opacity]) => (
            <stop key={pos} offset={pos} stopColor="#fff" stopOpacity={opacity} />
          ))}
        </linearGradient>
        <mask id={'surface' + id}>
          <circle r="99.7" fill={'url(#veil' + id + ')'} />
        </mask>
      </defs>
      <g style={{ transform: 'rotate(' + angle + 'deg)' }}>
        {enabled ? (
          <>
            <image href={radiance()} x="-125" y="-125" width="250" height="250" />
            <g mask={'url(#surface' + id + ')'}>
              <image
                href={pigment(seed)}
                opacity={0.75 * (active ? 1 : 0.85)}
                style={{ transform: 'rotate(' + -angle + 'deg)' }}
                x="-100"
                y="-100"
                width="200"
                height="200"
              />
            </g>
          </>
        ) : (
          <circle r="100" fill="#493780" />
        )}
        {!active && <circle r="100" fill="#080617" opacity=".18" />}
      </g>
    </svg>
  );
});
