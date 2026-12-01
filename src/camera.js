// camera.js — webcam access via getUserMedia, with friendly error messages.

export class CameraError extends Error {
  constructor(title, message) {
    super(message);
    this.title = title;
  }
}

/** Translate a getUserMedia failure into something a human can act on. */
function toCameraError(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new CameraError(
        'Camera permission denied',
        'AirDraw needs your camera to see your hand. Click the camera icon in the address bar, allow access, then press "Try again". Nothing leaves your device: all processing happens in your browser.',
      );
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new CameraError('No camera found', 'Connect a webcam and press "Try again".');
    case 'NotReadableError':
    case 'AbortError':
      return new CameraError(
        'Camera is busy',
        'Another app (Zoom, Teams, OBS...) may be using the camera. Close it and press "Try again".',
      );
    default:
      return new CameraError('Could not start camera', err?.message || String(err));
  }
}

/**
 * Start the front camera and attach it to the <video> element.
 * Resolves once the video has real dimensions (videoWidth/videoHeight).
 */
export async function startCamera(video) {
  if (!window.isSecureContext) {
    throw new CameraError(
      'HTTPS required',
      'Browsers only allow camera access on https:// pages or on localhost. Open this app over HTTPS.',
    );
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CameraError('Camera not supported', 'This browser does not support camera access. Try a recent Chrome, Edge, Firefox or Safari.');
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      },
    });
  } catch (err) {
    throw toCameraError(err);
  }

  video.srcObject = stream;
  if (video.readyState < 1) {
    await new Promise((resolve) => video.addEventListener('loadedmetadata', resolve, { once: true }));
  }
  await video.play();
  return stream;
}

export function stopCamera(video) {
  const stream = video.srcObject;
  stream?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
}
