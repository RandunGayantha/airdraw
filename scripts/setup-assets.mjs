// Copies the MediaPipe WASM runtime out of node_modules and downloads the
// hand landmark model into /public, so the app can be served (and cached)
// entirely from your own origin. Runs automatically after `npm install`.
//
// If the model download fails (e.g. you're offline), the app falls back to
// loading the model from Google's CDN at runtime.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDest = join(root, 'public', 'mediapipe', 'wasm');
const modelDir = join(root, 'public', 'mediapipe', 'models');
const modelPath = join(modelDir, 'hand_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// 1. WASM runtime
if (existsSync(wasmSrc)) {
  mkdirSync(wasmDest, { recursive: true });
  // Only the classic (non-module) loader is used, so skip the ~15 MB module variant.
  for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
    cpSync(join(wasmSrc, file), join(wasmDest, file));
  }
  console.log('[airdraw] Copied MediaPipe WASM to public/mediapipe/wasm');
} else {
  console.warn('[airdraw] @mediapipe/tasks-vision not installed yet; skipping WASM copy');
}

// 2. Hand landmark model (~7.8 MB), downloaded once
if (existsSync(modelPath)) {
  console.log('[airdraw] Model already present');
} else {
  try {
    mkdirSync(modelDir, { recursive: true });
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(modelPath, Buffer.from(await res.arrayBuffer()));
    console.log('[airdraw] Downloaded hand_landmarker.task');
  } catch (err) {
    console.warn(`[airdraw] Could not download model (${err.message}). The app will use the CDN instead.`);
  }
}
