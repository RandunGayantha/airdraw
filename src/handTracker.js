// handTracker.js — loads MediaPipe HandLandmarker and runs it on video frames.
//
// Assets are served from /public/mediapipe (copied there by
// scripts/setup-assets.mjs on `npm install`) so the app works offline once
// cached. If they're missing we fall back to the public CDNs.

import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

const TASKS_VISION_VERSION = '1.2.3'; // keep in sync with package.json for the CDN fallback
const BASE = import.meta.env.BASE_URL;

const SOURCES = [
  {
    name: 'local',
    wasm: `${BASE}mediapipe/wasm`,
    model: `${BASE}mediapipe/models/hand_landmarker.task`,
  },
  {
    name: 'CDN',
    wasm: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm`,
    model:
      'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  },
];

/** The 21-landmark skeleton as [{start, end}] pairs, for drawing. */
export const HAND_CONNECTIONS = HandLandmarker.HAND_CONNECTIONS;

/**
 * Check that a local asset really exists. Vite's dev server answers unknown
 * paths with index.html, so a 200 status alone isn't enough.
 */
async function assetExists(url) {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok && !(res.headers.get('content-type') || '').includes('text/html');
  } catch {
    return false;
  }
}

async function createLandmarker(source, delegate) {
  const fileset = await FilesetResolver.forVisionTasks(source.wasm);
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: source.model, delegate },
    runningMode: 'VIDEO',
    numHands: 1,
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.5,
  });
}

export class HandTracker {
  constructor(landmarker, info) {
    this.landmarker = landmarker;
    this.info = info; // e.g. "local · GPU"
  }

  /** Try local assets then CDN; GPU first, CPU as a fallback. */
  static async create(onStatus = () => {}) {
    const localOk =
      (await assetExists(`${SOURCES[0].wasm}/vision_wasm_internal.js`)) &&
      (await assetExists(SOURCES[0].model));
    const sources = localOk ? SOURCES : SOURCES.slice(1);

    let lastError;
    for (const source of sources) {
      for (const delegate of ['GPU', 'CPU']) {
        try {
          onStatus(`Loading hand model (${source.name}, ${delegate})...`);
          const landmarker = await createLandmarker(source, delegate);
          return new HandTracker(landmarker, `${source.name} · ${delegate}`);
        } catch (err) {
          console.warn(`[HandTracker] ${source.name}/${delegate} failed:`, err);
          lastError = err;
        }
      }
    }
    throw lastError ?? new Error('Could not load the hand model');
  }

  /**
   * Detect landmarks on the current video frame.
   * @param {HTMLVideoElement} video
   * @param {number} timestampMs must increase on every call (VIDEO mode requirement)
   * @returns {Array<{x:number,y:number,z:number}>|null} 21 normalized landmarks, or null if no hand
   */
  detect(video, timestampMs) {
    const result = this.landmarker.detectForVideo(video, timestampMs);
    return result.landmarks?.[0] ?? null;
  }

  close() {
    this.landmarker?.close();
  }
}
