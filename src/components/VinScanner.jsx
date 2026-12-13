import { useEffect, useRef, useState } from 'react';
import {
  cropCanvasRegion,
  extractVin,
  isValidVinCheckDigit,
  mapObjectFitCoverCrop,
  recognizeVinFromImage,
  terminateVinOcrWorker,
} from '../lib/vin';
import { isNativeApp } from '../lib/nativePlatform';

const BARCODE_FORMATS = ['code_39', 'code_128', 'data_matrix', 'qr_code', 'pdf417'];
const ZXING_FORMATS = ['QR_CODE', 'CODE_39', 'CODE_128', 'DATA_MATRIX', 'PDF_417'];
const CONFIRM_GAP_MS = 700;

function stopCamera(videoEl) {
  const stream = videoEl?.srcObject;
  if (stream && typeof stream.getTracks === 'function') {
    stream.getTracks().forEach((track) => track.stop());
  }
  if (videoEl) videoEl.srcObject = null;
}

function truncateText(value, max = 42) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

function prepareVideoElement(video) {
  if (!video) return;
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', 'true');
  video.setAttribute('webkit-playsinline', 'true');
  video.setAttribute('autoplay', '');
}

async function openCamera(video) {
  prepareVideoElement(video);
  const attempts = [
    { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    { facingMode: 'environment' },
    true,
  ];
  let lastError;
  for (const videoConstraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints,
      });
      video.srcObject = stream;
      await video.play();
      return stream;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Camera unavailable');
}

async function enableContinuousFocus(track) {
  const caps = track.getCapabilities?.() || {};
  const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
  if (!modes.includes('continuous')) return caps;
  try {
    await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
  } catch {
    try {
      await track.applyConstraints({ focusMode: 'continuous' });
    } catch {
      // The camera still works without continuous autofocus.
    }
  }
  return caps;
}

async function createBarcodeDetector() {
  if (typeof window === 'undefined' || !('BarcodeDetector' in window)) return null;
  try {
    const supported = typeof BarcodeDetector.getSupportedFormats === 'function'
      ? await BarcodeDetector.getSupportedFormats()
      : BARCODE_FORMATS;
    const missing = BARCODE_FORMATS.filter((format) => !supported.includes(format));
    if (missing.length) return null;
    return new BarcodeDetector({ formats: BARCODE_FORMATS });
  } catch {
    return null;
  }
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that photo.'));
    };
    image.src = url;
  });
}

function drawImageToCanvas(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export default function VinScanner({ onScan, onClose, onManualEntry }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const guideRef = useRef(null);
  const previewRef = useRef(null);
  const fileRef = useRef(null);
  const readerRef = useRef(null);
  const trackRef = useRef(null);
  const activeRef = useRef(true);
  const scannedRef = useRef(false);
  const lastBarcodeRef = useRef({ vin: '', at: 0 });
  const invalidScanRef = useRef({ text: '', at: 0 });
  const nativeMode = useState(() => isNativeApp())[0];

  const [cameraError, setCameraError] = useState('');
  const [scanFeedback, setScanFeedback] = useState('');
  const [ready, setReady] = useState(nativeMode);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrProgress, setOcrProgress] = useState('');
  const [lastFormat, setLastFormat] = useState('');
  const [pendingVin, setPendingVin] = useState('');
  const [torchOn, setTorchOn] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [zoom, setZoom] = useState(null);
  const [focusPoint, setFocusPoint] = useState(null);
  const [focusSupported, setFocusSupported] = useState(false);

  const cleanupScanner = () => {
    activeRef.current = false;
    readerRef.current?.reset?.();
    readerRef.current = null;
    stopCamera(videoRef.current);
    trackRef.current = null;
    terminateVinOcrWorker();
  };

  const returnToManualEntry = (message) => {
    cleanupScanner();
    if (onManualEntry) {
      onManualEntry(message);
      return;
    }
    onClose();
  };

  const acceptVin = (vin) => {
    if (scannedRef.current || !activeRef.current) return;
    scannedRef.current = true;
    cleanupScanner();
    onScan(vin);
  };

  const holdForConfirm = (vin, message) => {
    setPendingVin(vin);
    setScanFeedback(message);
  };

  const considerLiveBarcode = (vin) => {
    if (isValidVinCheckDigit(vin)) {
      acceptVin(vin);
      return;
    }
    const now = Date.now();
    const prev = lastBarcodeRef.current;
    if (prev.vin === vin && now - prev.at >= CONFIRM_GAP_MS) {
      acceptVin(vin);
      return;
    }
    if (prev.vin !== vin) {
      lastBarcodeRef.current = { vin, at: now };
      setPendingVin((current) => current || vin);
      setScanFeedback(`Read ${vin}. The check digit did not match, so scan it once more or confirm it below.`);
    }
  };

  const considerOcrVin = (vin) => {
    if (!vin) return false;
    if (isValidVinCheckDigit(vin)) {
      acceptVin(vin);
      return true;
    }
    holdForConfirm(vin, `Read ${vin}, but the check digit did not match. Confirm or edit it before using it.`);
    return true;
  };

  const handleDecodedText = (rawText, formatName = '', { live = true } = {}) => {
    if (!activeRef.current || scannedRef.current) return;
    if (formatName) setLastFormat(formatName);

    const vin = extractVin(rawText);
    if (vin.length === 17) {
      if (live) considerLiveBarcode(vin);
      else considerOcrVin(vin);
      return;
    }

    const now = Date.now();
    const snippet = truncateText(rawText);
    if (snippet && (snippet !== invalidScanRef.current.text || now - invalidScanRef.current.at > 3500)) {
      invalidScanRef.current = { text: snippet, at: now };
      setScanFeedback(
        formatName
          ? `Scanned ${formatName} but no 17-character VIN was found (${snippet}).`
          : `Scanned "${snippet}" but no 17-character VIN was found.`
      );
    }
  };

  const captureFrame = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const guide = guideRef.current;
    if (!video || !canvas || !video.videoWidth || !video.videoHeight) return null;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    if (!guide) return canvas;
    const videoRect = video.getBoundingClientRect();
    const guideRect = guide.getBoundingClientRect();
    const mapped = mapObjectFitCoverCrop(
      video.videoWidth,
      video.videoHeight,
      videoRect.width,
      videoRect.height,
      {
        x: guideRect.left - videoRect.left,
        y: guideRect.top - videoRect.top,
        width: guideRect.width,
        height: guideRect.height,
      },
    );
    return mapped ? cropCanvasRegion(canvas, mapped) : canvas;
  };

  const runOcrOnCanvas = async (canvas, { fullFrameFallback = false } = {}) => {
    setOcrProgress('Reading VIN text…');
    let vin = await recognizeVinFromImage(canvas);
    if (!vin && fullFrameFallback) {
      const video = videoRef.current;
      const full = canvasRef.current;
      if (video && full && video.videoWidth) {
        setOcrProgress('Trying the full frame…');
        full.width = video.videoWidth;
        full.height = video.videoHeight;
        full.getContext('2d')?.drawImage(video, 0, 0, full.width, full.height);
        vin = await recognizeVinFromImage(full);
      }
    }
    return vin;
  };

  const captureAndReadVinText = async () => {
    if (ocrBusy) return;
    if (nativeMode) {
      await readNativePhoto();
      return;
    }
    const cropped = captureFrame();
    if (!cropped) {
      setScanFeedback('Camera is not ready yet. Wait for the preview, then try again.');
      return;
    }
    setScanFeedback('');
    setOcrProgress('Capturing image…');
    setOcrBusy(true);
    try {
      const vin = await runOcrOnCanvas(cropped, { fullFrameFallback: true });
      if (!considerOcrVin(vin)) {
        setScanFeedback('Could not read a VIN. Try again, take a photo, or enter it manually.');
      }
    } catch (err) {
      console.error('[VinScanner OCR]', err);
      setScanFeedback('VIN text scan failed. Try again, take a photo, or enter it manually.');
    } finally {
      setOcrBusy(false);
      setOcrProgress('');
    }
  };

  const decodeStillCanvas = async (canvas) => {
    const detector = await createBarcodeDetector();
    if (detector) {
      try {
        const codes = await detector.detect(canvas);
        for (const code of codes) {
          const vin = extractVin(code.rawValue || '');
          if (vin.length === 17) return { vin, format: code.format || 'barcode' };
        }
      } catch (err) {
        console.warn('[VinScanner photo barcode]', err);
      }
    }

    try {
      const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
        import('@zxing/browser'),
        import('@zxing/library'),
      ]);
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, ZXING_FORMATS.map((name) => BarcodeFormat[name]));
      hints.set(DecodeHintType.TRY_HARDER, true);
      const reader = new BrowserMultiFormatReader(hints);
      const image = new Image();
      image.src = canvas.toDataURL('image/jpeg', 0.92);
      await image.decode();
      const result = await reader.decodeFromImageElement(image);
      reader.reset?.();
      const vin = extractVin(result?.getText?.() || '');
      if (vin.length === 17) {
        return { vin, format: 'barcode' };
      }
    } catch {
      // No barcode in the still. OCR is next.
    }
    return null;
  };

  const handlePhoto = async (event) => {
    const file = event.target.files?.[0];
    if (fileRef.current) fileRef.current.value = '';
    if (!file || ocrBusy) return;
    setOcrBusy(true);
    setScanFeedback('');
    setOcrProgress('Reading photo…');
    try {
      const image = await loadImageFile(file);
      const canvas = drawImageToCanvas(image);
      const barcode = await decodeStillCanvas(canvas);
      if (barcode) {
        considerOcrVin(barcode.vin);
        if (barcode.format) setLastFormat(barcode.format);
        return;
      }
      setOcrProgress('Reading VIN text…');
      const vin = await recognizeVinFromImage(canvas);
      if (!considerOcrVin(vin)) {
        setScanFeedback('No VIN found in that photo. Try another photo or enter it manually.');
      }
    } catch (err) {
      console.error('[VinScanner photo]', err);
      setScanFeedback(err?.message || 'Could not read that photo. Try again or enter the VIN manually.');
    } finally {
      setOcrBusy(false);
      setOcrProgress('');
    }
  };

  const readNativePhoto = async () => {
    setOcrBusy(true);
    setScanFeedback('');
    setOcrProgress('Opening camera…');
    try {
      const { readVinFromNativePhoto } = await import('../lib/nativeVinScan');
      const result = await readVinFromNativePhoto();
      for (const code of result.barcodes) {
        const vin = extractVin(code.text);
        if (vin.length === 17) {
          setLastFormat(code.format);
          considerOcrVin(vin);
          return;
        }
      }
      const vin = extractVin(result.text);
      if (!considerOcrVin(vin)) {
        setScanFeedback('No VIN found in that photo. Try again or enter it manually.');
      }
    } catch (err) {
      const message = String(err?.message || '');
      if (!/cancel/i.test(message)) {
        setScanFeedback(message || 'Could not read that photo.');
      }
    } finally {
      setOcrBusy(false);
      setOcrProgress('');
    }
  };

  const scanNativeBarcode = async () => {
    if (ocrBusy) return;
    setOcrBusy(true);
    setScanFeedback('');
    try {
      const { scanVinBarcodeNative } = await import('../lib/nativeVinScan');
      const codes = await scanVinBarcodeNative();
      let found = false;
      for (const code of codes) {
        const vin = extractVin(code.text);
        if (vin.length === 17) {
          found = true;
          setLastFormat(code.format);
          considerLiveBarcode(vin);
          break;
        }
      }
      if (!found) {
        setScanFeedback(codes.length
          ? 'That barcode did not contain a 17-character VIN.'
          : 'No barcode found. Try again, read the text, or take a photo.');
      }
    } catch (err) {
      const message = String(err?.message || '');
      if (!/cancel/i.test(message)) {
        setScanFeedback(message || 'Native scan failed. You can take a photo or enter the VIN.');
      }
    } finally {
      setOcrBusy(false);
    }
  };

  const toggleTorch = async () => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch (err) {
      console.warn('[VinScanner torch]', err);
    }
  };

  const changeZoom = async (event) => {
    const track = trackRef.current;
    const value = Number(event.target.value);
    setZoom((current) => (current ? { ...current, value } : current));
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ zoom: value }] });
    } catch (err) {
      console.warn('[VinScanner zoom]', err);
    }
  };

  const focusAt = async (event) => {
    if (!focusSupported) return;
    const track = trackRef.current;
    const preview = previewRef.current;
    if (!track || !preview) return;
    const rect = preview.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    if (x < 0 || y < 0 || x > 1 || y > 1) return;
    setFocusPoint({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    const caps = track.getCapabilities?.() || {};
    const advanced = [];
    if (caps.pointsOfInterest) advanced.push({ pointsOfInterest: [{ x, y }] });
    const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
    if (modes.includes('single-shot')) advanced.push({ focusMode: 'single-shot' });
    else if (modes.includes('manual')) advanced.push({ focusMode: 'manual' });
    if (!advanced.length) return;
    try {
      await track.applyConstraints({ advanced });
      if (modes.includes('continuous')) {
        window.setTimeout(() => {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        }, 1200);
      }
    } catch (err) {
      console.warn('[VinScanner focus]', err);
    }
  };

  const confirmPending = () => {
    const vin = extractVin(pendingVin);
    if (vin.length !== 17) {
      setScanFeedback('Enter all 17 characters, then confirm.');
      return;
    }
    acceptVin(vin);
  };

  useEffect(() => {
    if (nativeMode || typeof window === 'undefined') return undefined;
    activeRef.current = true;
    scannedRef.current = false;
    let timer = 0;

    const start = async () => {
      const video = videoRef.current;
      if (!video) return;
      try {
        const stream = await openCamera(video);
        if (!activeRef.current) {
          stopCamera(video);
          return;
        }
        const track = stream.getVideoTracks()[0];
        trackRef.current = track;
        const caps = await enableContinuousFocus(track);
        setTorchAvailable(Boolean(caps.torch));
        const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
        setFocusSupported(Boolean(caps.pointsOfInterest) || modes.includes('single-shot') || modes.includes('manual'));
        if (caps.zoom && typeof caps.zoom === 'object' && caps.zoom.max > caps.zoom.min) {
          const current = typeof track.getSettings?.().zoom === 'number' ? track.getSettings().zoom : caps.zoom.min;
          setZoom({
            min: caps.zoom.min,
            max: caps.zoom.max,
            step: caps.zoom.step || 0.1,
            value: current,
          });
        }
        setReady(true);

        const detector = await createBarcodeDetector();
        if (!activeRef.current) return;
        if (detector) {
          const tick = async () => {
            if (!activeRef.current || scannedRef.current) return;
            try {
              const codes = await detector.detect(video);
              for (const code of codes || []) {
                handleDecodedText(code.rawValue || '', String(code.format || 'barcode').replace(/_/g, ' '));
              }
            } catch (err) {
              console.warn('[VinScanner]', err);
            }
            if (activeRef.current) timer = window.setTimeout(tick, 140);
          };
          timer = window.setTimeout(tick, 140);
          return;
        }

        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        if (!activeRef.current) return;
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, ZXING_FORMATS.map((name) => BarcodeFormat[name]));
        hints.set(DecodeHintType.TRY_HARDER, true);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 });
        readerRef.current = reader;
        await reader.decodeFromStream(stream, video, (result, err) => {
          if (!activeRef.current) return;
          if (result) {
            const formatEnum = result.getBarcodeFormat?.();
            const formatName = formatEnum != null ? String(formatEnum).replace(/_/g, ' ').toLowerCase() : 'barcode';
            handleDecodedText(result.getText() || '', formatName);
          } else if (err && err.name !== 'NotFoundException') {
            console.warn('[VinScanner]', err);
          }
        });
      } catch (err) {
        console.error('[VinScanner camera]', err);
        if (activeRef.current) {
          setCameraError(err?.name === 'NotAllowedError' ? 'Camera access was denied.' : 'No camera found.');
        }
      }
    };

    start();
    return () => {
      window.clearTimeout(timer);
      cleanupScanner();
    };
  }, [nativeMode]);

  const handleClose = () => {
    cleanupScanner();
    onClose();
  };

  const statusText = ocrProgress
    || (nativeMode ? 'Use the native scanner, or take a photo of the VIN.' : '')
    || (ready ? (lastFormat ? `Scanning (${lastFormat})…` : 'Scanning for a VIN barcode…') : '');

  return (
    <div className="vin-scanner-overlay" onClick={handleClose}>
      <div className="vin-scanner-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="vin-scanner-title">
        <div className="vin-scanner-head">
          <h3 id="vin-scanner-title">Scan VIN</h3>
          <button type="button" className="job-drawer-close" onClick={handleClose} aria-label="Close">✕</button>
        </div>
        <p className="vin-scanner-hint">
          Line up the VIN barcode or the printed VIN. Code 39, Code 128, Data Matrix, QR, and PDF417 are accepted.
        </p>

        {cameraError && !nativeMode ? (
          <div className="vin-scanner-fallback">
            <p className="vin-scanner-error">{cameraError}</p>
            <p className="vin-scanner-error-sub">You can take a photo of the VIN or type it on the form.</p>
          </div>
        ) : (
          <>
            {nativeMode ? (
              <div className="vin-scanner-native">
                <button type="button" className="button primary" onClick={scanNativeBarcode} disabled={ocrBusy}>
                  Scan VIN barcode
                </button>
                <button type="button" className="button ghost" onClick={readNativePhoto} disabled={ocrBusy}>
                  Read VIN text
                </button>
              </div>
            ) : (
              <div
                className="vin-scanner-preview"
                ref={previewRef}
                onClick={focusAt}
              >
                <video
                  ref={videoRef}
                  className="vin-scanner-video"
                  muted
                  playsInline
                  autoPlay
                />
                <div ref={guideRef} className="vin-scan-guide" data-vin-guide aria-hidden="true" />
                {focusPoint ? (
                  <span
                    className="vin-focus-ring"
                    style={{ left: focusPoint.x, top: focusPoint.y }}
                    aria-hidden="true"
                  />
                ) : null}
                {!ready && <p className="vin-scanner-loading">Starting camera…</p>}
                {ready && (torchAvailable || zoom) ? (
                  <div className="vin-scanner-cam-controls" onClick={(event) => event.stopPropagation()}>
                    {torchAvailable ? (
                      <button type="button" className="button ghost sm" onClick={toggleTorch}>
                        {torchOn ? 'Torch on' : 'Torch'}
                      </button>
                    ) : null}
                    {zoom ? (
                      <label className="vin-zoom">
                        Zoom
                        <input
                          type="range"
                          min={zoom.min}
                          max={zoom.max}
                          step={zoom.step}
                          value={zoom.value}
                          onChange={changeZoom}
                          aria-label="Camera zoom"
                        />
                      </label>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
            <canvas ref={canvasRef} hidden />
            <div className="vin-scanner-toolbar">
              {!nativeMode ? (
                <button
                  type="button"
                  className="button ghost btn-scan-vin"
                  onClick={captureAndReadVinText}
                  disabled={ocrBusy || !ready}
                >
                  {ocrBusy ? 'Reading Text…' : 'Read VIN Text'}
                </button>
              ) : null}
              <label className="button ghost btn-scan-vin">
                Take photo of VIN
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={handlePhoto}
                />
              </label>
              <span className="vin-scanner-status">{statusText}</span>
            </div>
            {pendingVin ? (
              <div className="vin-confirm">
                <label htmlFor="vin-confirm-input">Confirm VIN</label>
                <input
                  id="vin-confirm-input"
                  className="quote-vin-input"
                  value={pendingVin}
                  maxLength={17}
                  autoCapitalize="characters"
                  spellCheck={false}
                  onChange={(event) => setPendingVin(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 17))}
                />
                <button type="button" className="button primary sm" onClick={confirmPending}>
                  Use this VIN
                </button>
              </div>
            ) : null}
            {scanFeedback ? (
              <p className="vin-scanner-error vin-scanner-feedback">{scanFeedback}</p>
            ) : null}
          </>
        )}

        <div className="vin-scanner-actions">
          {cameraError && !nativeMode ? (
            <label className="button primary sm">
              Take photo of VIN
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={handlePhoto}
              />
            </label>
          ) : null}
          <button
            type="button"
            className="button primary sm"
            onClick={() => returnToManualEntry('Enter your 17-character VIN in the field below.')}
          >
            Enter VIN manually
          </button>
          <button type="button" className="button ghost sm" onClick={handleClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
