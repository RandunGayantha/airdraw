// main.js — wires camera → hand tracker → gestures → drawing, once per video frame.

import './style.css';
import { startCamera, stopCamera, CameraError } from './camera.js';
import { HandTracker, HAND_CONNECTIONS } from './handTracker.js';
import {
  Mode, LM, getFingerStates, classifyGesture, GestureStabilizer, FistHoldTimer, palmCenter, palmSize,
} from './gestures.js';
import { DrawingBoard } from './drawing.js';
import { OneEuroFilter2D } from './filters.js';
import { UI } from './ui.js';

const DARK_BG = '#0b0d12';
const FIST_HOLD_MS = 1000;
const STABLE_FRAMES = 3;

const video = document.getElementById('video');
const drawCanvas = document.getElementById('draw-canvas');
const overlay = document.getElementById('overlay-canvas');
const overlayCtx = overlay.getContext('2d');
const stage = document.getElementById('stage');

const board = new DrawingBoard(drawCanvas);
const stabilizer = new GestureStabilizer(STABLE_FRAMES);
const fistTimer = new FistHoldTimer(FIST_HOLD_MS);
const tipFilter = new OneEuroFilter2D({ minCutoff: 1.2, beta: 0.008 });
const palmFilter = new OneEuroFilter2D({ minCutoff: 1.0, beta: 0.005 });

let tracker = null;
let trackerPromise = null;
let running = false;
let lastVideoTime = -1;
let currentMode = Mode.NONE;
let lastTimestamp = 0;
const fpsCounter = { frames: 0, since: performance.now() };

const ui = new UI({
  onUndo: () => board.undo(),
  onClear: () => clearCanvas(),
  onSave: () => saveDrawing(),
  onRetry: () => boot(),
});
board.onChange = () => ui.setUndoEnabled(board.canUndo);
ui.setUndoEnabled(false);

function clearCanvas() {
  if (board.clear()) ui.toast('Canvas cleared');
}

function saveDrawing() {
  board.endStroke();
  const url = board.toPNG({ background: ui.state.background === 'dark' ? DARK_BG : null });
  const a = document.createElement('a');
  a.href = url;
  a.download = `airdraw-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`;
  a.click();
  ui.toast('Saved PNG');
}

/** Size both canvases to the camera's native resolution and the stage to its aspect ratio. */
function fitToVideo() {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return;
  board.resize(w, h);
  overlay.width = w;
  overlay.height = h;
  stage.style.setProperty('--ar', String(w / h));
}

// ─── Startup ───────────────────────────────────────────────────────────────

async function boot() {
  running = false;
  stopCamera(video);
  try {
    // Start loading the model while the user answers the camera prompt.
    trackerPromise ??= HandTracker.create((msg) => ui.setLoadingText(msg));
    ui.setLoading('Waiting for camera permission...');
    await startCamera(video);
    fitToVideo();

    ui.setLoading('Loading hand model...');
    tracker = await trackerPromise;
    console.info(`[AirDraw] Hand tracker ready (${tracker.info})`);
  } catch (err) {
    if (err instanceof CameraError) {
      ui.showError(err.title, err.message);
    } else {
      trackerPromise = null; // allow a fresh attempt on retry
      ui.showError('Could not load hand tracking', `${err?.message || err}. Check your connection and try again.`);
    }
    console.error(err);
    return;
  }

  ui.hideLoading();
  ui.toast('Raise your index finger to draw ☝️', 2500);
  running = true;
  lastVideoTime = -1;
  requestAnimationFrame(loop);
}

video.addEventListener('resize', fitToVideo);

// ─── Main loop ─────────────────────────────────────────────────────────────

function loop() {
  if (!running) return;
  requestAnimationFrame(loop);

  // Only run detection when the camera has delivered a new frame. rAF runs at
  // the display rate (often 60-144 Hz) but webcams usually deliver 30 fps.
  if (video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;

  // Some cameras report a placeholder size until the first real frame arrives.
  if (video.videoWidth !== overlay.width || video.videoHeight !== overlay.height) fitToVideo();

  // VIDEO mode requires strictly increasing timestamps.
  const now = Math.max(performance.now(), lastTimestamp + 1);
  lastTimestamp = now;

  const landmarks = tracker.detect(video, now);
  processHand(landmarks, now);
  tickFps(now);
}

function tickFps(now) {
  fpsCounter.frames++;
  const elapsed = now - fpsCounter.since;
  if (elapsed >= 500) {
    ui.setFps((fpsCounter.frames * 1000) / elapsed);
    fpsCounter.frames = 0;
    fpsCounter.since = now;
  }
}

function processHand(lm, now) {
  const W = overlay.width;
  const H = overlay.height;
  overlayCtx.clearRect(0, 0, W, H);

  if (!lm) {
    // Hand lost: lift the pen and forget everything about the previous hand.
    board.endStroke();
    stabilizer.reset();
    fistTimer.reset();
    tipFilter.reset();
    palmFilter.reset();
    setMode(Mode.NONE, true);
    return;
  }

  const aspect = W / H;
  const fingers = getFingerStates(lm, aspect);
  const raw = classifyGesture(fingers);
  const mode = stabilizer.update(raw);
  setMode(mode);

  // Smoothed positions in canvas pixels.
  const tipRaw = lm[LM.INDEX_TIP];
  const tip = tipFilter.filter(tipRaw.x * W, tipRaw.y * H, now);
  const pc = palmCenter(lm);
  const palm = palmFilter.filter(pc.x * W, pc.y * H, now);
  const palmPx = palmSize(lm, aspect) * H; // dist() is in units of frame height

  const { color, size } = ui.state;
  let fistProgress = 0;

  switch (mode) {
    case Mode.DRAW:
      board.addPoint(tip, { tool: 'pen', color, size });
      break;
    case Mode.ERASE:
      board.addPoint(palm, { tool: 'eraser', size: palmPx * 1.3 });
      break;
    case Mode.CLEAR: {
      const { progress, fired } = fistTimer.update(true, now);
      fistProgress = progress;
      if (fired) clearCanvas();
      break;
    }
    default:
      break; // MOVE and NONE only show the cursor
  }
  if (mode !== Mode.CLEAR) fistTimer.reset();

  drawSkeleton(lm, W, H);
  drawCursor(mode, tip, palm, palmPx, fistProgress);
}

/**
 * Switch modes. Any change lifts the pen (ends the stroke) so we never draw a
 * stray line connecting where one gesture ended and the next one began.
 */
function setMode(mode, handLost = false) {
  if (mode !== currentMode) {
    board.endStroke();
    currentMode = mode;
  }
  ui.setMode(handLost ? 'none' : mode === Mode.NONE ? 'idle' : mode);
}

// ─── Overlay rendering ─────────────────────────────────────────────────────

function drawSkeleton(lm, W, H) {
  const ctx = overlayCtx;
  const scale = W / 1280;
  ctx.lineWidth = Math.max(1.5, 2.5 * scale);
  ctx.strokeStyle = 'rgba(160, 180, 255, 0.35)';
  ctx.beginPath();
  for (const { start, end } of HAND_CONNECTIONS) {
    ctx.moveTo(lm[start].x * W, lm[start].y * H);
    ctx.lineTo(lm[end].x * W, lm[end].y * H);
  }
  ctx.stroke();

  ctx.fillStyle = 'rgba(200, 215, 255, 0.55)';
  const r = Math.max(2, 3.5 * scale);
  for (const p of lm) {
    ctx.beginPath();
    ctx.arc(p.x * W, p.y * H, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawCursor(mode, tip, palm, palmPx, fistProgress) {
  const ctx = overlayCtx;
  const { color, size } = ui.state;
  ctx.setLineDash([]);

  switch (mode) {
    case Mode.DRAW:
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, Math.max(size / 2, 3), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, Math.max(size / 2, 3) + 5, 0, Math.PI * 2);
      ctx.stroke();
      break;

    case Mode.MOVE:
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 3, 0, Math.PI * 2);
      ctx.fill();
      break;

    case Mode.ERASE:
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(palm.x, palm.y, (palmPx * 1.3) / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      break;

    case Mode.CLEAR: {
      // Progress ring around the fist. The canvas is mirrored on screen, so
      // we sweep counter-clockwise here for it to *look* clockwise.
      const r = Math.max(palmPx * 0.75, 30);
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath();
      ctx.arc(palm.x, palm.y, r, 0, Math.PI * 2);
      ctx.stroke();
      if (fistProgress > 0) {
        ctx.strokeStyle = fistProgress >= 1 ? '#3ddc84' : '#ff6b6b';
        ctx.beginPath();
        ctx.arc(palm.x, palm.y, r, -Math.PI / 2, -Math.PI / 2 - fistProgress * Math.PI * 2, true);
        ctx.stroke();
      }
      ctx.lineCap = 'butt';
      break;
    }
    default:
      break;
  }
}

// ─── Go ────────────────────────────────────────────────────────────────────

boot();

// Cache the app + model for offline use in production builds.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((err) => {
      console.warn('[AirDraw] Service worker registration failed', err);
    });
  });
}
