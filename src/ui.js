// ui.js — toolbar, mode badge, legend, FPS, loading/error overlays and toasts.

export const COLORS = [
  { name: 'White', value: '#ffffff' },
  { name: 'Red', value: '#ff4d5e' },
  { name: 'Green', value: '#3ddc84' },
  { name: 'Blue', value: '#4d9dff' },
  { name: 'Yellow', value: '#ffd84d' },
];

const MODE_LABELS = {
  none: 'No hand',
  idle: 'Idle',
  draw: 'Draw',
  move: 'Move',
  erase: 'Erase',
  clear: 'Clear',
};

const $ = (id) => document.getElementById(id);

export class UI {
  /**
   * @param {object} handlers { onUndo, onClear, onSave, onRetry, onBackgroundChange }
   */
  constructor(handlers) {
    this.handlers = handlers;
    this.state = { color: COLORS[0].value, size: 8, background: 'transparent' };

    this.el = {
      stage: $('stage'),
      badge: $('mode-badge'),
      fps: $('fps'),
      loading: $('loading'),
      loadingText: $('loading-text'),
      error: $('error'),
      errorTitle: $('error-title'),
      errorMessage: $('error-message'),
      toast: $('toast'),
      legend: $('legend'),
      legendToggle: $('legend-toggle'),
      swatches: $('swatches'),
      size: $('size'),
      sizeValue: $('size-value'),
      sizePreview: $('size-preview'),
      undo: $('undo'),
    };

    this.#buildSwatches();
    this.#bindControls();
    this.#updateSizePreview();

    // Start with the legend collapsed on small screens.
    if (window.matchMedia('(max-width: 720px)').matches) this.#setLegendOpen(false);
  }

  #buildSwatches() {
    for (const [i, c] of COLORS.entries()) {
      const b = document.createElement('button');
      b.className = 'swatch' + (i === 0 ? ' active' : '');
      b.style.setProperty('--c', c.value);
      b.title = c.name;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', c.name);
      b.setAttribute('aria-checked', String(i === 0));
      b.addEventListener('click', () => this.setColor(c.value));
      this.el.swatches.append(b);
    }
  }

  #bindControls() {
    const { handlers, el } = this;

    el.size.addEventListener('input', () => {
      this.state.size = Number(el.size.value);
      this.#updateSizePreview();
    });

    el.undo.addEventListener('click', () => handlers.onUndo());
    $('clear').addEventListener('click', () => handlers.onClear());
    $('save').addEventListener('click', () => handlers.onSave());
    $('error-retry').addEventListener('click', () => handlers.onRetry());

    for (const btn of document.querySelectorAll('.bg-toggle .seg')) {
      btn.addEventListener('click', () => this.setBackground(btn.dataset.bg));
    }

    el.legendToggle.addEventListener('click', () =>
      this.#setLegendOpen(el.legendToggle.getAttribute('aria-expanded') !== 'true'),
    );

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handlers.onUndo();
      }
    });
  }

  #setLegendOpen(open) {
    this.el.legend.classList.toggle('collapsed', !open);
    this.el.legendToggle.setAttribute('aria-expanded', String(open));
  }

  #updateSizePreview() {
    const { size, color } = this.state;
    this.el.sizeValue.textContent = size;
    this.el.sizePreview.style.setProperty('--s', `${Math.max(4, Math.min(size, 28))}px`);
    this.el.sizePreview.style.setProperty('--c', color);
  }

  setColor(value) {
    this.state.color = value;
    for (const b of this.el.swatches.children) {
      const on = b.style.getPropertyValue('--c') === value;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    }
    this.#updateSizePreview();
  }

  setBackground(bg) {
    this.state.background = bg;
    this.el.stage.dataset.bg = bg;
    for (const b of document.querySelectorAll('.bg-toggle .seg')) {
      const on = b.dataset.bg === bg;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    }
    this.handlers.onBackgroundChange?.(bg);
  }

  setMode(mode) {
    if (this.el.badge.dataset.mode === mode) return;
    this.el.badge.dataset.mode = mode;
    this.el.badge.textContent = MODE_LABELS[mode] ?? mode;
    for (const li of this.el.legend.querySelectorAll('li')) {
      li.classList.toggle('active', li.dataset.mode === mode);
    }
  }

  setFps(fps) {
    this.el.fps.textContent = `${Math.round(fps)} FPS`;
  }

  setUndoEnabled(enabled) {
    this.el.undo.disabled = !enabled;
  }

  setLoading(text) {
    this.el.error.classList.add('hidden');
    this.el.loading.classList.remove('hidden');
    this.el.loadingText.textContent = text;
  }

  /** Update the loading message without changing which overlay is visible. */
  setLoadingText(text) {
    this.el.loadingText.textContent = text;
  }

  hideLoading() {
    this.el.loading.classList.add('hidden');
  }

  showError(title, message) {
    this.hideLoading();
    this.el.errorTitle.textContent = title;
    this.el.errorMessage.textContent = message;
    this.el.error.classList.remove('hidden');
  }

  toast(message, ms = 1600) {
    const t = this.el.toast;
    t.textContent = message;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }
}
