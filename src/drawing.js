// drawing.js — the stroke canvas, with history-based undo.
//
// Every stroke is stored as data, never just as pixels:
//   { type: 'stroke', tool: 'pen' | 'eraser', color, size, points: [{x, y, w}] }
//   { type: 'clear' }
// Undo pops the last entry and repaints everything from the history, so even
// erasing and clearing can be undone.

const MIN_POINT_DISTANCE = 1.5; // px; ignore sub-pixel jitter

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export class DrawingBoard {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.history = [];
    this.current = null; // stroke being drawn right now
    this.onChange = () => {};
  }

  resize(width, height) {
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.redraw();
  }

  get canUndo() {
    return this.history.length > 0 || this.current !== null;
  }

  /** True if nothing visible is on the canvas. */
  get isEmpty() {
    for (let i = this.history.length - 1; i >= 0; i--) {
      const e = this.history[i];
      if (e.type === 'clear') return true;
      if (e.tool === 'pen') return false;
    }
    return true;
  }

  /**
   * Add a point to the current stroke, starting a new stroke if needed.
   * @param {{x:number,y:number}} p canvas pixel coordinates
   * @param {{tool:'pen'|'eraser', color?:string, size:number}} style
   */
  addPoint(p, style) {
    if (!this.current || this.current.tool !== style.tool) {
      this.endStroke();
      this.current = { type: 'stroke', tool: style.tool, color: style.color, size: style.size, points: [] };
    }
    const pts = this.current.points;
    const last = pts[pts.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < MIN_POINT_DISTANCE) return;

    pts.push({ x: p.x, y: p.y, w: style.size });
    this.#renderSegment(this.current, pts.length - 1);
  }

  /** "Lift the pen": finish the current stroke and commit it to history. */
  endStroke() {
    const s = this.current;
    if (!s) return;
    this.current = null;
    if (s.points.length === 0) return;
    this.#renderTail(s);
    this.history.push(s);
    this.onChange();
  }

  clear() {
    this.endStroke();
    if (this.isEmpty) return false;
    this.history.push({ type: 'clear' });
    this.#wipe();
    this.onChange();
    return true;
  }

  undo() {
    this.endStroke();
    if (!this.history.length) return;
    this.history.pop();
    this.redraw();
    this.onChange();
  }

  /** Repaint the canvas from scratch using the history. */
  redraw() {
    this.#wipe();
    // Only strokes after the most recent 'clear' are visible.
    let start = 0;
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].type === 'clear') {
        start = i + 1;
        break;
      }
    }
    for (const entry of this.history.slice(start)) {
      for (let i = 0; i < entry.points.length; i++) this.#renderSegment(entry, i);
      this.#renderTail(entry);
    }
    if (this.current) {
      for (let i = 0; i < this.current.points.length; i++) this.#renderSegment(this.current, i);
    }
  }

  /**
   * Export as a PNG data URL. The canvas holds un-mirrored camera
   * coordinates, so we flip it to match what the user saw on screen.
   */
  toPNG({ background = null, mirror = true } = {}) {
    const out = document.createElement('canvas');
    out.width = this.canvas.width;
    out.height = this.canvas.height;
    const ctx = out.getContext('2d');
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, out.width, out.height);
    }
    if (mirror) {
      ctx.translate(out.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(this.canvas, 0, 0);
    return out.toDataURL('image/png');
  }

  #wipe() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  #applyStyle(stroke, width) {
    const ctx = this.ctx;
    // The eraser "draws" transparency: destination-out removes existing pixels.
    ctx.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = ctx.fillStyle = stroke.tool === 'eraser' ? '#000' : stroke.color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  /**
   * Draw the part of a stroke that point i adds. Pen strokes are smoothed
   * with quadratic curves through segment midpoints, which turns a jagged
   * polyline into a fluid line. Eraser strokes use straight segments so
   * their width can follow the hand size.
   */
  #renderSegment(stroke, i) {
    const ctx = this.ctx;
    const pts = stroke.points;
    const p = pts[i];
    this.#applyStyle(stroke, p.w);

    if (i === 0) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.w / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    const prev = pts[i - 1];
    ctx.beginPath();
    if (stroke.tool === 'eraser') {
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(p.x, p.y);
    } else if (i === 1) {
      const m = mid(prev, p);
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(m.x, m.y);
    } else {
      const start = mid(pts[i - 2], prev);
      const end = mid(prev, p);
      ctx.moveTo(start.x, start.y);
      ctx.quadraticCurveTo(prev.x, prev.y, end.x, end.y);
    }
    ctx.stroke();
  }

  /** Pen segments stop at a midpoint, so close the last half-segment. */
  #renderTail(stroke) {
    const pts = stroke.points;
    if (stroke.tool !== 'pen' || pts.length < 2) return;
    const last = pts[pts.length - 1];
    const m = mid(pts[pts.length - 2], last);
    this.#applyStyle(stroke, last.w);
    this.ctx.beginPath();
    this.ctx.moveTo(m.x, m.y);
    this.ctx.lineTo(last.x, last.y);
    this.ctx.stroke();
  }
}
