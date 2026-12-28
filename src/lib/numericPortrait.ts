export const PORTRAIT_SRC = '/images/portrait.png';
export const AUDIO_SRC = '/audio/snowman.mp3';
export const TRACK_DURATION = 22.6;

// Exact anatomical coordinates on the 720x792 high-resolution portrait (aspect = 0.90909)
export const EYE_FOCUS_POINT = { x: 0.034, y: -0.095 };

export interface PortraitParticleSet {
  count: number;
  aspect: number;
  // Interleaved / flat typed arrays ready for direct GPU upload (zero GC)
  tx: Float32Array;
  ty: Float32Array;
  sx: Float32Array;
  sy: Float32Array;
  delay: Float32Array;
  phase: Float32Array;
  lum: Float32Array;
  size: Float32Array;
  digit: Float32Array;
  tone: Float32Array; // 0 = warm pearl ivory, 1 = soft silver, 2 = muted pewter
  isEye: Float32Array; // 1 = eye micro-detail digit (kept extra sharp at zoom)
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * High-DPI single-row sprite strip of numerals 0..9 in pure white alpha for WebGL tinting.
 * 1280 x 128 gives razor-sharp open counters on 0, 4, 6, 8, 9 even at 4x close-up zoom.
 */
export function createDigitStripCanvas(
  fontFamily = '"IBM Plex Mono", ui-monospace, Menlo, monospace',
): HTMLCanvasElement {
  const cell = 128;
  const canvas = document.createElement('canvas');
  canvas.width = cell * 10;
  canvas.height = cell;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = `500 94px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let d = 0; d < 10; d++) {
      ctx.fillText(String(d), d * cell + cell * 0.5, cell * 0.5 + 3);
    }
  }
  return canvas;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

export async function samplePortraitParticles(
  src: string = PORTRAIT_SRC,
  maxParticles = 36000,
): Promise<PortraitParticleSet> {
  const img = await loadImage(src);
  const sampleW = 420;
  const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
  const sampleH = Math.round(sampleW / aspect);

  const offscreen = document.createElement('canvas');
  offscreen.width = sampleW;
  offscreen.height = sampleH;
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not initialize portrait sampling canvas');
  }
  ctx.drawImage(img, 0, 0, sampleW, sampleH);
  const data = ctx.getImageData(0, 0, sampleW, sampleH).data;

  const lumMap = new Float32Array(sampleW * sampleH);
  for (let i = 0; i < sampleW * sampleH; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const a = data[idx + 3] / 255;
    lumMap[i] = ((0.3 * r + 0.56 * g + 0.14 * b) / 255) * a;
  }

  // Sobel edge map for razor-crisp lash lines, iris contours, nostril curve, lips, and hair strands
  const edgeMap = new Float32Array(sampleW * sampleH);
  for (let y = 1; y < sampleH - 1; y++) {
    for (let x = 1; x < sampleW - 1; x++) {
      const i = y * sampleW + x;
      const gx =
        -lumMap[i - sampleW - 1] +
        lumMap[i - sampleW + 1] -
        2 * lumMap[i - 1] +
        2 * lumMap[i + 1] -
        lumMap[i + sampleW - 1] +
        lumMap[i + sampleW + 1];
      const gy =
        -lumMap[i - sampleW - 1] -
        2 * lumMap[i - sampleW] -
        lumMap[i - sampleW + 1] +
        lumMap[i + sampleW - 1] +
        2 * lumMap[i + sampleW] +
        lumMap[i + sampleW + 1];
      edgeMap[i] = Math.min(1, Math.hypot(gx, gy) * 1.9);
    }
  }

  // Spatial occupancy hash keeps stippling crisp and organic (zero muddy white blobs)
  const gridCols = 290;
  const gridRows = Math.round(gridCols / aspect);
  const cellHits = new Uint8Array(gridCols * gridRows);

  const rand = mulberry32(20261228);

  const tmpTx: number[] = [];
  const tmpTy: number[] = [];
  const tmpLum: number[] = [];
  const tmpSize: number[] = [];
  const tmpTone: number[] = [];
  const tmpIsEye: number[] = [];

  const tryPlace = (
    px: number,
    py: number,
    l: number,
    sizeVal: number,
    maxPerCell: number,
    toneVal: number,
    eyeFlag: number,
  ) => {
    const gx = Math.min(gridCols - 1, Math.max(0, Math.floor((px / sampleW) * gridCols)));
    const gy = Math.min(gridRows - 1, Math.max(0, Math.floor((py / sampleH) * gridRows)));
    const gi = gy * gridCols + gx;
    if (cellHits[gi] >= maxPerCell) return false;
    cellHits[gi] += 1;

    const nx = (px / sampleW - 0.5) * aspect;
    const ny = py / sampleH - 0.5;
    tmpTx.push(nx);
    tmpTy.push(ny);
    tmpLum.push(l);
    tmpSize.push(sizeVal);
    tmpTone.push(toneVal);
    tmpIsEye.push(eyeFlag);
    return true;
  };

  // Exact eye ovals (normalized [0..1] image coordinates on 720x792 portrait)
  const eyeZone = (ux: number, uy: number) => {
    const dL = Math.hypot((ux - 0.451) / 0.068, (uy - 0.391) / 0.045);
    const dR = Math.hypot((ux - 0.624) / 0.062, (uy - 0.417) / 0.042);
    return Math.max(Math.max(0, 1 - dL), Math.max(0, 1 - dR));
  };

  const smileZone = (ux: number, uy: number) => {
    const dm = Math.hypot((ux - 0.554) / 0.095, (uy - 0.576) / 0.055);
    return Math.max(0, 1 - dm);
  };

  // Pass 1: Dedicated ultra-high-density crystalline eye micro-pass (sclera, iris ring, lashes, sparkling catchlights!)
  const targetEyes = Math.floor(maxParticles * 0.16);
  let attempts = 0;
  while (tmpTx.length < targetEyes && attempts < targetEyes * 32) {
    attempts++;
    // Sample tightly inside either left or right eye bounding box
    const rightEye = rand() < 0.47;
    const cx = rightEye ? 0.624 : 0.451;
    const cy = rightEye ? 0.417 : 0.391;
    const rx = rightEye ? 0.072 : 0.078;
    const ry = rightEye ? 0.052 : 0.056;
    const ux = cx + (rand() - 0.5) * 2 * rx;
    const uy = cy + (rand() - 0.5) * 2 * ry;
    if (ux < 0 || ux >= 1 || uy < 0 || uy >= 1) continue;

    const px = ux * sampleW;
    const py = uy * sampleH;
    const ix = Math.floor(py) * sampleW + Math.floor(px);
    const l = lumMap[ix];
    const e = edgeMap[ix];

    // Skip deep black pupil core so pupils read razor-black and soulful!
    if (l < 0.06 && e < 0.2) continue;

    // Emphasize bright sparkling catchlights, crisp sclera, and lash edges
    const prob = Math.min(1, l * 1.15 + e * 0.95);
    if (rand() > prob) continue;

    const isSparkle = l > 0.72;
    const size = isSparkle ? 0.0036 + rand() * 0.0012 : 0.0039 + l * 0.0016 + rand() * 0.001;
    const lumBoost = isSparkle ? Math.min(1, l * 1.18) : Math.max(0.24, Math.min(1, l * 1.08 + e * 0.22));
    const tone = l > 0.52 ? 0 : l > 0.26 ? 1 : 2;
    tryPlace(px, py, lumBoost, size, isSparkle ? 4 : 3, tone, 1);
  }

  // Pass 2: Sharp facial contours (brows, nose bridge, nostril rim, lips & radiant smile)
  const targetDetail = Math.floor(maxParticles * 0.32);
  attempts = 0;
  while (tmpTx.length < targetDetail && attempts < targetDetail * 24) {
    attempts++;
    const px = rand() * (sampleW - 2) + 1;
    const py = rand() * (sampleH - 2) + 1;
    const ux = px / sampleW;
    const uy = py / sampleH;
    const ix = Math.floor(py) * sampleW + Math.floor(px);
    const l = lumMap[ix];
    const e = edgeMap[ix];
    const ew = eyeZone(ux, uy);
    const sw = smileZone(ux, uy);

    if (l < 0.04 && e < 0.1) continue;
    const prob = Math.min(1, ew * 0.65 + sw * 0.78 + e * 0.72) * Math.pow(Math.max(l, e * 0.7), 0.7);
    if (rand() > prob) continue;

    const size = 0.0046 + l * 0.002 + rand() * 0.0012;
    const tone = l > 0.56 ? 0 : l > 0.28 ? 1 : 2;
    tryPlace(px, py, Math.max(0.2, Math.min(1, l * 1.08 + e * 0.2)), size, sw > 0.2 ? 3 : 2, tone, ew > 0.1 ? 1 : 0);
  }

  // Pass 3: Global warm halftone portrait stipple cloud (smooth skin gradients & cheekbone glow)
  const targetGlobal = Math.floor(maxParticles * 0.87);
  attempts = 0;
  while (tmpTx.length < targetGlobal && attempts < targetGlobal * 18) {
    attempts++;
    const px = rand() * sampleW;
    const py = rand() * sampleH;
    const ix = Math.min(sampleH - 1, Math.floor(py)) * sampleW + Math.min(sampleW - 1, Math.floor(px));
    const l = lumMap[ix];
    if (l < 0.028) continue;

    if (rand() > Math.pow(l, 1.04)) continue;

    const size = 0.0052 + l * 0.0028 + rand() * 0.0016;
    const tone = l > 0.54 ? 0 : l > 0.26 ? 1 : 2;
    const maxCell = l > 0.64 ? 3 : l > 0.26 ? 2 : 1;
    tryPlace(px, py, Math.max(0.14, Math.min(1, l * 1.02)), size, maxCell, tone, 0);
  }

  // Pass 4: Delicate wavy hair halo dust so her curls shimmer softly into pitch black
  attempts = 0;
  while (tmpTx.length < maxParticles && attempts < maxParticles * 8) {
    attempts++;
    const px = rand() * sampleW;
    const py = rand() * sampleH;
    const ix = Math.min(sampleH - 1, Math.floor(py)) * sampleW + Math.min(sampleW - 1, Math.floor(px));
    const l = lumMap[ix];
    if (l < 0.018 || l > 0.36) continue;
    if (rand() > 0.38 + l) continue;

    const size = 0.0058 + rand() * 0.0024;
    tryPlace(px, py, Math.max(0.09, l * 0.92), size, 2, 2, 0);
  }

  const count = tmpTx.length;
  const tx = new Float32Array(count);
  const ty = new Float32Array(count);
  const sx = new Float32Array(count);
  const sy = new Float32Array(count);
  const delay = new Float32Array(count);
  const phase = new Float32Array(count);
  const lum = new Float32Array(count);
  const size = new Float32Array(count);
  const digit = new Float32Array(count);
  const tone = new Float32Array(count);
  const isEye = new Float32Array(count);

  const halfW = aspect * 0.5;
  for (let i = 0; i < count; i++) {
    const x = tmpTx[i];
    const y = tmpTy[i];
    tx[i] = x;
    ty[i] = y;
    lum[i] = tmpLum[i];
    size[i] = tmpSize[i];
    tone[i] = tmpTone[i];
    isEye[i] = tmpIsEye[i];
    digit[i] = Math.floor(rand() * 10);
    phase[i] = rand() * Math.PI * 2;

    const angle = rand() * Math.PI * 2;
    const dist = 0.42 + Math.pow(rand(), 0.72) * 1.1;
    sx[i] = x * 1.35 + Math.cos(angle) * dist * 0.85;
    sy[i] = y * 1.35 + Math.sin(angle) * dist * 0.62;

    // Exact right-to-left organic sweeping assembly wave (matching 0:02–0:04 of the video)
    const normRightToLeft = 1 - (x + halfW) / Math.max(0.001, aspect);
    const organicJitter = (rand() - 0.5) * 0.44 + Math.sin(y * 7.2 + rand() * 0.5) * 0.08;
    delay[i] = Math.max(0, normRightToLeft * 2.1 + organicJitter * 0.72 + 0.14);
  }

  return { count, aspect, tx, ty, sx, sy, delay, phase, lum, size, digit, tone, isEye };
}

export function easeInOutCubic(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Choreographed camera timeline synced to the 22.6s Snowman track:
 * - 0.0s – 7.2s: Serene full portrait framed centrally on pure black
 * - 7.2s – 21.0s: Silky slow push-in directly toward both sparkling eyes
 * - 21.0s – 22.6s: Poetic close-up hold easing down gently with the fade-out
 */
export function getChoreographedCamera(timeSec: number): {
  zoom: number;
  cx: number;
  cy: number;
  fade: number;
} {
  if (timeSec < 7.2) {
    const subtle = easeInOutCubic(Math.min(1, timeSec / 7.2));
    return {
      zoom: 1.0 + subtle * 0.06,
      cx: subtle * 0.01,
      cy: -0.015 * subtle,
      fade: 1,
    };
  }

  const pushT = Math.min(1, (timeSec - 7.2) / 13.8);
  const eased = Math.pow(easeInOutCubic(pushT), 1.04);
  const zoom = 1.06 + eased * 2.24; // glides cleanly to 3.30x straight onto her sparkling eyes!
  const cx = 0.01 + eased * (EYE_FOCUS_POINT.x - 0.01);
  const cy = -0.015 + eased * (EYE_FOCUS_POINT.y - -0.015);

  let fade = 1;
  if (timeSec > 21.4) {
    fade = Math.max(0.28, 1 - ((timeSec - 21.4) / 1.2) * 0.72);
  }
  return { zoom, cx, cy, fade };
}
