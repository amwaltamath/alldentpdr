export function normalizeVin(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

const VIN_TRANSLITERATION = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};

const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

/**
 * North American VIN check digit (position 9).
 * Older and non-North-American VINs may not use this, so manual entry must
 * not call it. Scanning uses it as an auto-accept signal.
 */
export function isValidVinCheckDigit(value) {
  const vin = normalizeVin(value);
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return false;

  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    const char = vin[i];
    const numeric = char >= '0' && char <= '9' ? Number(char) : VIN_TRANSLITERATION[char];
    if (numeric == null) return false;
    sum += numeric * VIN_WEIGHTS[i];
  }

  const remainder = sum % 11;
  const expected = remainder === 10 ? 'X' : String(remainder);
  return vin[8] === expected;
}

function extractVinFromNormalized(normalized) {
  const corrected = normalized.replace(/[IOQ]/g, (char) => (char === 'I' ? '1' : '0'));
  const match = corrected.match(/[A-HJ-NPR-Z0-9]{17}/);
  return match ? match[0] : '';
}

/** Extract a 17-character VIN from barcode, QR, URL, or plain text. */
export function extractVin(value) {
  if (value == null || value === '') return '';

  const raw = String(value).trim();
  if (!raw) return '';

  // QR / barcode URLs (Monroney stickers, manufacturer lookup links)
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      for (const key of ['vin', 'VIN', 'Vin', 'vehicleIdentificationNumber']) {
        const param = url.searchParams.get(key);
        if (param) {
          const fromParam = extractVinFromNormalized(normalizeVin(param));
          if (fromParam) return fromParam;
        }
      }

      const pathMatch = url.pathname.match(/[A-HJ-NPR-Z0-9]{17}/i);
      if (pathMatch) {
        const fromPath = extractVinFromNormalized(normalizeVin(pathMatch[0]));
        if (fromPath) return fromPath;
      }
    } catch {
      // fall through to generic parsing
    }
  }

  // JSON payloads from some QR codes
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      const objects = Array.isArray(parsed) ? parsed : [parsed];
      for (const obj of objects) {
        if (!obj || typeof obj !== 'object') continue;
        for (const key of ['vin', 'VIN', 'Vin', 'vehicleIdentificationNumber', 'VehicleIdentificationNumber']) {
          if (obj[key]) {
            const fromJson = extractVinFromNormalized(normalizeVin(obj[key]));
            if (fromJson) return fromJson;
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // Label formats: VIN: XXXX, VIN=XXXX, VIN# XXXX
  const labelMatch = raw.match(/VIN\s*[:#=]\s*([A-HJ-NPR-Z0-9IOQ]{17})/i);
  if (labelMatch) {
    const fromLabel = extractVinFromNormalized(normalizeVin(labelMatch[1]));
    if (fromLabel) return fromLabel;
  }

  // Code 39 wraps VIN with asterisks — strip noise then find 17 chars
  return extractVinFromNormalized(normalizeVin(raw.replace(/\*/g, '')));
}

/**
 * Map a guide box drawn over an `object-fit: cover` video to raw frame pixels.
 * `guide` is in CSS pixels relative to the video element's border box.
 */
export function mapObjectFitCoverCrop(frameWidth, frameHeight, elementWidth, elementHeight, guide) {
  const fw = Number(frameWidth);
  const fh = Number(frameHeight);
  const ew = Number(elementWidth);
  const eh = Number(elementHeight);
  if (!fw || !fh || !ew || !eh || !guide) return null;

  const scale = Math.max(ew / fw, eh / fh);
  if (!Number.isFinite(scale) || scale <= 0) return null;

  const displayedW = fw * scale;
  const displayedH = fh * scale;
  const offsetX = (displayedW - ew) / 2;
  const offsetY = (displayedH - eh) / 2;

  let x = (Number(guide.x) + offsetX) / scale;
  let y = (Number(guide.y) + offsetY) / scale;
  let w = Number(guide.width) / scale;
  let h = Number(guide.height) / scale;

  if (x < 0) {
    w += x;
    x = 0;
  }
  if (y < 0) {
    h += y;
    y = 0;
  }
  if (x + w > fw) w = fw - x;
  if (y + h > fh) h = fh - y;
  if (w < 1 || h < 1) return null;

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(w),
    height: Math.round(h),
  };
}

function boostContrast(ctx, w, h) {
  const imageData = ctx.getImageData(0, 0, w, h);
  const { data } = imageData;
  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const boosted = Math.min(255, Math.max(0, (gray - 128) * 1.6 + 128));
    data[i] = data[i + 1] = data[i + 2] = boosted;
  }
  ctx.putImageData(imageData, 0, 0);
}

/** Crop a raw frame region (pixels) and boost contrast for OCR. */
export function cropCanvasRegion(sourceCanvas, rect) {
  if (!sourceCanvas || !rect) return sourceCanvas;
  const x = Math.max(0, Math.round(rect.x));
  const y = Math.max(0, Math.round(rect.y));
  const w = Math.max(1, Math.min(sourceCanvas.width - x, Math.round(rect.width)));
  const h = Math.max(1, Math.min(sourceCanvas.height - y, Math.round(rect.height)));
  if (w < 1 || h < 1) return sourceCanvas;

  const cropped = document.createElement('canvas');
  cropped.width = w;
  cropped.height = h;
  const ctx = cropped.getContext('2d', { willReadFrequently: true });
  if (!ctx) return sourceCanvas;

  ctx.drawImage(sourceCanvas, x, y, w, h, 0, 0, w, h);
  boostContrast(ctx, w, h);
  return cropped;
}

let ocrWorkerPromise = null;
let ocrQueue = Promise.resolve();

function tesseractOrigin() {
  if (typeof window === 'undefined' || !window.location?.origin) return '';
  return window.location.origin;
}

async function createVinOcrWorker() {
  const origin = tesseractOrigin();
  const { createWorker, PSM } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    workerPath: `${origin}/tesseract/worker.min.js`,
    corePath: `${origin}/tesseract/core`,
    langPath: `${origin}/tesseract/lang`,
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'refresh',
    logger: () => {},
  });
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789',
  });
  return worker;
}

export function getVinOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = createVinOcrWorker().catch((err) => {
      ocrWorkerPromise = null;
      throw err;
    });
  }
  return ocrWorkerPromise;
}

/** Drop the shared worker. Call when the scanner closes. */
export function terminateVinOcrWorker() {
  const pending = ocrWorkerPromise;
  ocrWorkerPromise = null;
  ocrQueue = Promise.resolve();
  if (!pending) return Promise.resolve();
  return pending.then((worker) => worker.terminate()).catch(() => {});
}

export async function recognizeVinFromImage(image, timeoutMs = 45000) {
  const run = ocrQueue.then(async () => {
    const worker = await getVinOcrWorker();
    const result = await worker.recognize(image);
    return extractVin(result?.data?.text || '');
  });
  ocrQueue = run.then(() => {}, () => {});

  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('VIN text scan timed out')), timeoutMs);
  });

  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function decodeVin(rawVin) {
  const vin = normalizeVin(rawVin);
  if (vin.length !== 17) {
    throw new Error('A full 17-character VIN is required');
  }

  const response = await fetch('/api/vin-decode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vin }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || 'Unable to decode that VIN right now.');
  }

  return {
    vehicle: data.vehicle || {},
    message: data.message || 'Vehicle details loaded from VIN.',
  };
}
