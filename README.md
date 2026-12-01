# AirDraw ✍️

Draw in the air with your webcam and hand gestures. Everything runs in your browser using [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker): no backend, no API keys, and no video ever leaves your device.

## Setup

Requires Node.js 18+.

```bash
npm install     # also copies the MediaPipe WASM and downloads the hand model into public/mediapipe
npm run dev     # open http://localhost:5173 and allow camera access
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run setup-assets` | Re-copy the WASM / re-download the model (e.g. if `npm install` ran offline) |

> **Camera access needs a secure context.** `localhost` counts as secure, but if you open the dev server from another device using your LAN IP, the browser blocks the camera. Use HTTPS (see Deploy) for that.

## Gesture guide

| Gesture | Mode | What happens |
| --- | --- | --- |
| ☝️ Index finger up | **Draw** | Paints with the selected color and size at your fingertip |
| ✌️ Index + middle up | **Move** | Moves the cursor without drawing (lift the pen) |
| 🖐️ Open palm | **Erase** | Erases under your palm; the eraser grows as your hand gets closer |
| ✊ Fist, held 1 s | **Clear** | A ring fills up around your fist; when it completes the canvas clears |

Tips:

- Keep your hand 40–80 cm from the camera, palm facing the camera, in even light.
- Your thumb position doesn't matter. Only the other four fingers are checked.
- A gesture must be held for 3 frames before the mode changes, and the pen lifts on every mode change, so switching gestures never leaves stray lines.
- Undo (or Ctrl/Cmd + Z) also undoes erasing and clearing.

## Toolbar

- **Colors:** white, red, green, blue, yellow
- **Brush size:** 2–40 px (at the camera's resolution)
- **Undo / Clear / Save:** Save downloads a PNG, mirrored to match what you see on screen
- **Transparent / Dark:** Transparent shows the camera behind your drawing and saves a transparent PNG. Dark hides the camera and saves on a dark background.

## How it works

```
camera.js       getUserMedia → <video>, friendly permission/HTTPS errors
handTracker.js  MediaPipe HandLandmarker (VIDEO mode, 1 hand), local assets with CDN fallback
gestures.js     landmarks → finger states → mode, + 3-frame stabilizer and fist-hold timer
filters.js      One Euro filter that smooths the fingertip (low jitter, low lag)
drawing.js      stroke history, smooth quadratic strokes, eraser, undo/clear, PNG export
ui.js           toolbar, mode badge, gesture legend, FPS, overlays, toasts
main.js         ties it together in a requestAnimationFrame loop
```

- The loop runs on `requestAnimationFrame` but only calls the model when `video.currentTime` changes (a new camera frame).
- The video and both canvases sit inside one container flipped with `transform: scaleX(-1)`, so landmark coordinates can be drawn directly without any math to account for the mirror.
- Finger detection compares each fingertip's distance from the wrist with its middle joint's distance. This works whichever way your hand is rotated. See the comments in `src/gestures.js`.

### Offline use

`npm install` copies the MediaPipe WASM runtime into `public/mediapipe/wasm` and downloads `hand_landmarker.task` into `public/mediapipe/models`, so the app is served entirely from your own origin. In production builds, a service worker (`public/sw.js`) pre-caches the page, the build output, the WASM and the model on the first visit, so later visits work without a network connection. If the local assets are missing, the app falls back to jsDelivr and Google's model CDN.

## Deploy to Vercel

The camera only works over HTTPS, which Vercel provides automatically.

**Option A: Git import (recommended)**

1. Push this folder to a GitHub/GitLab/Bitbucket repo.
2. Go to [vercel.com/new](https://vercel.com/new) and import the repo.
3. Vercel detects Vite (also configured in `vercel.json`): build command `npm run build`, output `dist`. Click **Deploy**.

`npm install` on Vercel runs the `postinstall` script, which fetches the model during the build, so `public/mediapipe` doesn't need to be committed (it's in `.gitignore`).

**Option B: CLI**

```bash
npm i -g vercel
vercel          # preview deployment
vercel --prod   # production deployment
```

Open the `https://…vercel.app` URL and allow camera access.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "Camera permission denied" | Click the camera icon in the address bar → Allow → **Try again** |
| "Camera is busy" | Close other apps using the webcam (Zoom, Teams, OBS) |
| "HTTPS required" | Use `localhost` or an HTTPS deployment |
| Low FPS | Close other GPU-heavy tabs. The model uses the GPU when available and falls back to the CPU otherwise |
| Gestures flicker | Improve lighting and keep the whole hand in frame |
