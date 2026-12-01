// gestures.js — turns 21 hand landmarks into a drawing mode.
//
// ─── The MediaPipe hand model ──────────────────────────────────────────────
// Every frame we get 21 points. x and y are normalized to 0..1 across the
// video frame (x → right, y → down); z is depth relative to the wrist.
//
//                 8   12  16  20        ← fingertips (TIP)
//                 7   11  15  19        ← DIP joints
//            4    6   10  14  18        ← PIP joints
//            3    5    9  13  17        ← knuckles (MCP)
//            2
//            1
//                      0                ← wrist
//
//   thumb: 1-4   index: 5-8   middle: 9-12   ring: 13-16   pinky: 17-20
//
// ─── Pipeline ──────────────────────────────────────────────────────────────
//   landmarks ─► getFingerStates()   which fingers are extended?
//             ─► classifyGesture()   map the finger pattern to a mode
//             ─► GestureStabilizer   ignore modes that last < 3 frames
//             ─► FistHoldTimer       fist must be held 1 s to clear
// ───────────────────────────────────────────────────────────────────────────

export const Mode = Object.freeze({
  NONE: 'none', // no hand, or an unrecognized pose
  DRAW: 'draw',
  MOVE: 'move',
  ERASE: 'erase',
  CLEAR: 'clear', // closed fist (clears after being held)
});

export const LM = Object.freeze({
  WRIST: 0,
  THUMB_IP: 3, THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_PIP: 6, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_TIP: 12,
  RING_MCP: 13, RING_PIP: 14, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_PIP: 18, PINKY_TIP: 20,
});

/** [pip, tip] landmark pairs for the four non-thumb fingers. */
const FINGERS = {
  index: [LM.INDEX_PIP, LM.INDEX_TIP],
  middle: [LM.MIDDLE_PIP, LM.MIDDLE_TIP],
  ring: [LM.RING_PIP, LM.RING_TIP],
  pinky: [LM.PINKY_PIP, LM.PINKY_TIP],
};

/**
 * How much farther from the wrist the tip must be than the PIP joint for the
 * finger to count as "extended". A straight finger scores ~1.3, a curled one
 * < 1.0. 1.1 leaves a margin for slightly bent fingers.
 */
const EXTENDED_RATIO = 1.1;

/**
 * Distance between two landmarks in "square" units.
 * Normalized x and y use different scales (a 16:9 frame is wider than tall),
 * so we multiply x by the aspect ratio to measure real on-screen distances.
 */
function dist(a, b, aspect) {
  const dx = (a.x - b.x) * aspect;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * Decide which fingers are extended.
 *
 * Idea: when a finger is straight, its tip is far from the wrist. When it
 * curls, the tip folds back toward the palm and ends up *closer* to the wrist
 * than its own middle joint (PIP). Comparing distances to the wrist (instead
 * of "is the tip above the knuckle?") works no matter how the hand is rotated.
 *
 * The thumb moves sideways rather than curling, so it gets its own test:
 * it's extended when its tip is far from the index knuckle, relative to the
 * hand's size.
 */
export function getFingerStates(lm, aspect) {
  const wrist = lm[LM.WRIST];
  const states = {};

  for (const [name, [pip, tip]] of Object.entries(FINGERS)) {
    states[name] = dist(wrist, lm[tip], aspect) > dist(wrist, lm[pip], aspect) * EXTENDED_RATIO;
  }

  const palm = palmSize(lm, aspect);
  states.thumb = dist(lm[LM.THUMB_TIP], lm[LM.INDEX_MCP], aspect) > palm * 0.6;

  return states;
}

/**
 * Map a finger pattern to a mode.
 *
 * The thumb is deliberately ignored: people hold it in all sorts of
 * positions while pointing, and it is the least reliable finger to detect.
 *
 *   index middle ring pinky   → mode
 *     ✔     ✘     ✘    ✘     → DRAW   (pointing)
 *     ✔     ✔     ✘    ✘     → MOVE   (peace sign)
 *     ✔     ✔     ✔    ✔     → ERASE  (open palm)
 *     ✘     ✘     ✘    ✘     → CLEAR  (fist)
 *     anything else          → NONE
 */
export function classifyGesture(f) {
  const { index, middle, ring, pinky } = f;
  if (index && !middle && !ring && !pinky) return Mode.DRAW;
  if (index && middle && !ring && !pinky) return Mode.MOVE;
  if (index && middle && ring && pinky) return Mode.ERASE;
  if (!index && !middle && !ring && !pinky) return Mode.CLEAR;
  return Mode.NONE;
}

/**
 * Debounces mode changes: a new gesture must be seen for `requiredFrames`
 * consecutive frames before we switch to it. Without this, a finger
 * hovering at the threshold makes the mode flicker DRAW/MOVE/DRAW..., which
 * would chop strokes into pieces.
 */
export class GestureStabilizer {
  constructor(requiredFrames = 3) {
    this.requiredFrames = requiredFrames;
    this.reset();
  }

  reset() {
    this.stable = Mode.NONE; // the mode we report
    this.candidate = Mode.NONE; // the mode we're considering switching to
    this.count = 0; // how many frames in a row we've seen the candidate
  }

  update(rawMode) {
    if (rawMode === this.stable) {
      this.candidate = rawMode;
      this.count = 0;
    } else if (rawMode === this.candidate) {
      if (++this.count >= this.requiredFrames) {
        this.stable = rawMode;
        this.count = 0;
      }
    } else {
      this.candidate = rawMode;
      this.count = 1;
      if (this.requiredFrames <= 1) this.stable = rawMode;
    }
    return this.stable;
  }
}

/**
 * Tracks how long a fist has been held. Clearing fires once when the hold
 * reaches `holdMs`; you must open your hand before it can fire again, so a
 * long fist doesn't keep wiping new drawings.
 */
export class FistHoldTimer {
  constructor(holdMs = 1000) {
    this.holdMs = holdMs;
    this.reset();
  }

  reset() {
    this.start = null;
    this.fired = false;
  }

  /** @returns {{progress:number, fired:boolean}} progress in 0..1; fired is true only on the triggering frame */
  update(isFist, nowMs) {
    if (!isFist) {
      this.reset();
      return { progress: 0, fired: false };
    }
    if (this.start === null) this.start = nowMs;
    const progress = Math.min((nowMs - this.start) / this.holdMs, 1);
    if (progress >= 1 && !this.fired) {
      this.fired = true;
      return { progress, fired: true };
    }
    return { progress: this.fired ? 1 : progress, fired: false };
  }
}

/** Hand size: wrist to middle-finger knuckle. Used to scale the eraser. */
export function palmSize(lm, aspect) {
  return dist(lm[LM.WRIST], lm[LM.MIDDLE_MCP], aspect);
}

/** Center of the palm: average of the wrist and the four knuckles. */
export function palmCenter(lm) {
  const ids = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];
  let x = 0;
  let y = 0;
  for (const i of ids) {
    x += lm[i].x;
    y += lm[i].y;
  }
  return { x: x / ids.length, y: y / ids.length };
}
