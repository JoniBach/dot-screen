/**
 * dot-ui: components for building whole pages out of dots.
 *
 *   <script type="module" src="./src/dot-ui.js"></script>
 *   <dot-page theme="paper" pitch="3">
 *     <dot-heading>Loch Ness Tours</dot-heading>
 *     <dot-image src="loch.jpg" alt="The loch"></dot-image>
 *     <dot-text>Daily sailings from Fort Augustus.</dot-text>
 *     <dot-button href="#book">Book</dot-button>
 *   </dot-page>
 *
 * The page is ordinary HTML: the browser lays it out, links and buttons are
 * real ones, and the words stay in the page for screen readers and search
 * engines. What you see is drawn by one dot screen that covers the window.
 * Every component paints into the same grid, which is fixed to the document,
 * so the dots line up across the page and scroll with it.
 */
import { dotScreen } from './dot-screen.js';
import { printable, textSource, wrapLines } from './dot-text.js';

/** Theme presets: the dot colour, the page colour, and whether dots are ink. */
export const themes = {
  led: { color: '#ffffff', paper: '#000000', invert: false },
  paper: { color: '#16130f', paper: '#f4efe6', invert: true },
  amber: { color: '#ffb000', paper: '#120900', invert: false },
  terminal: { color: '#7dff9b', paper: '#020f07', invert: false },
};

const GLYPH_ADVANCE = 6; // dots from one character to the next, at scale 1
const LINE_ADVANCE = 10; // dots from one line to the next, at scale 1
const LINE_HEIGHT = 9; // dots a line is tall, with its descenders
const INK = '#fff'; // on the overlay: a full dot
const CLEAR = '#000'; // on the overlay: no dot

const HTMLElementBase = globalThis.HTMLElement ?? class {};
const makeCanvas = (width, height) =>
  typeof OffscreenCanvas === 'function'
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height });
const number = (value, fallback) => {
  const n = Number(value);
  return value !== null && value !== '' && Number.isFinite(n) ? n : fallback;
};

// ---- the page ---------------------------------------------------------------

/**
 * <dot-page>: the root. It owns the dot screen and the theme.
 * Attributes: theme (led, paper, amber, terminal), pitch, pitch-narrow (the
 * pitch on windows under 600 pixels wide), color, paper, mode, color-mode,
 * dot-size, min-size, invert, grid, transition (milliseconds a dot takes to
 * change, which smears movement and softens scrolling).
 *
 * grid="page" (the default) fixes the dots to the document, so they scroll
 * with it like print on paper. grid="window" fixes them to the window, as the
 * pixels of a display are: the page then scrolls through the dots, which grow
 * and shrink as it passes, and settles onto them when it stops.
 */
export class DotPage extends HTMLElementBase {
  static observedAttributes = [
    'theme',
    'pitch',
    'pitch-narrow',
    'color',
    'paper',
    'mode',
    'color-mode',
    'dot-size',
    'min-size',
    'invert',
    'grid',
    'transition',
  ];

  #parts = new Set();
  #scrolledAt = -Infinity;
  #ordered = null;
  #canvas = null;
  #screen = null;
  #base = null; // pictures: shaded by brightness
  #over = null; // text and lines: white is a dot, black is none
  #frameRequest = 0;
  #size = '';
  #pitchDrawn = 0;
  #onChange = () => {
    // Crossing the narrow width changes the pitch, and so every layout.
    if (this.pitch !== this.#pitchDrawn) this.attributeChangedCallback();
    this.#scrolledAt = performance.now();
    this.invalidate();
  };

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>' +
      ':host{display:block;position:relative;box-sizing:border-box;min-height:100vh;' +
      'padding:calc(var(--dot)*8);background:var(--dot-paper);color:var(--dot-color)}' +
      ':host([hidden]){display:none}' +
      '.content{max-width:var(--dot-width,960px);margin:0 auto}' +
      'canvas{position:fixed;left:0;top:0;pointer-events:none;z-index:var(--dot-layer,1)}' +
      '</style><div class="content" part="content"><slot></slot></div>';
  }

  connectedCallback() {
    this.#canvas = document.createElement('canvas');
    this.#canvas.setAttribute('aria-hidden', 'true');
    this.shadowRoot.append(this.#canvas);
    this.#base = makeCanvas(1, 1);
    this.#over = makeCanvas(1, 1);
    this.#applyTheme();
    this.#screen = dotScreen(this.#canvas, {
      ...this.#screenOptions(),
      source: this.#base,
      overlay: this.#over,
      animate: false,
      background: null,
    });
    addEventListener('scroll', this.#onChange, { passive: true });
    addEventListener('resize', this.#onChange);
    this.invalidate();
  }

  disconnectedCallback() {
    removeEventListener('scroll', this.#onChange);
    removeEventListener('resize', this.#onChange);
    cancelAnimationFrame(this.#frameRequest);
    this.#frameRequest = 0;
    this.#screen?.destroy();
    this.#screen = null;
    this.#canvas?.remove();
    this.#size = '';
  }

  attributeChangedCallback() {
    if (!this.#screen) return;
    this.#applyTheme();
    this.#screen.set(this.#screenOptions());
    for (const part of this.#parts) part.layout();
    this.invalidate();
  }

  /** CSS pixels between dot centres. */
  get pitch() {
    const wide = number(this.getAttribute('pitch'), 3);
    const narrow = number(this.getAttribute('pitch-narrow'), wide);
    return Math.max(1.5, innerWidth < 600 ? narrow : wide);
  }

  /** The colours and shading in use, after the preset and the attributes. */
  get theme() {
    const preset = themes[this.getAttribute('theme')] ?? themes.led;
    const invert = this.getAttribute('invert');
    return {
      color: this.getAttribute('color') || preset.color,
      paper: this.getAttribute('paper') || preset.paper,
      invert: invert === null ? preset.invert : invert !== 'false',
      mode: this.getAttribute('mode') || 'size',
      colorMode: this.getAttribute('color-mode') || 'mono',
      dotSize: number(this.getAttribute('dot-size'), 0.9),
      minSize: number(this.getAttribute('min-size'), 0),
      transition: Math.max(0, number(this.getAttribute('transition'), 0)),
    };
  }

  /** The dotScreen() object that draws the page. */
  get screen() {
    return this.#screen;
  }

  /** Components call this when they join the page. */
  register(part) {
    this.#parts.add(part);
    this.#ordered = null;
    this.invalidate();
  }

  unregister(part) {
    this.#parts.delete(part);
    this.#ordered = null;
    this.invalidate();
  }

  /** Ask for the page to be drawn again on the next frame. */
  invalidate() {
    if (this.#frameRequest || !this.#screen) return;
    this.#frameRequest = requestAnimationFrame((now) => {
      this.#frameRequest = 0;
      this.#draw(now);
    });
  }

  #applyTheme() {
    const theme = this.theme;
    this.style.setProperty('--dot', `${this.pitch}px`);
    this.style.setProperty('--dot-color', theme.color);
    this.style.setProperty('--dot-paper', theme.paper);
  }

  #screenOptions() {
    const { color, invert, mode, colorMode, dotSize, minSize, transition } = this.theme;
    return { cell: this.pitch, color, invert, mode, colorMode, dotSize, minSize, transition };
  }

  #draw(now) {
    const screen = this.#screen;
    if (!screen) return;
    const pitch = this.pitch;
    this.#pitchDrawn = pitch;
    const viewWidth = document.documentElement.clientWidth || innerWidth;
    const viewHeight = innerHeight;

    // The canvas is one cell bigger than the window, so it can slide by part
    // of a cell as the page scrolls.
    const size = `${Math.ceil(viewWidth / pitch) + 1}x${Math.ceil(viewHeight / pitch) + 1}@${pitch}`;
    if (size !== this.#size) {
      this.#size = size;
      this.#canvas.style.width = `${(Math.ceil(viewWidth / pitch) + 1) * pitch}px`;
      this.#canvas.style.height = `${(Math.ceil(viewHeight / pitch) + 1) * pitch}px`;
      screen.set({ cell: pitch });
    }
    const { cols, rows } = screen.grid;
    for (const layer of [this.#base, this.#over]) {
      if (layer.width !== cols || layer.height !== rows) {
        layer.width = cols;
        layer.height = rows;
      }
    }

    // Where the window's corner is on the document, in cells.
    let firstCol = Math.floor(scrollX / pitch);
    let firstRow = Math.floor(scrollY / pitch);
    let settling = false;
    if (this.getAttribute('grid') === 'window') {
      // The dots stay put and the page slides through them by parts of a
      // cell. Once scrolling stops, ease it onto the nearest whole cell so
      // that everything at rest is sharp.
      const idle = now - this.#scrolledAt;
      const ease = Math.min(1, Math.max(0, (idle - 120) / 200));
      const settle = ease * ease * (3 - 2 * ease);
      const at = (scroll) => scroll / pitch + (Math.round(scroll / pitch) - scroll / pitch) * settle;
      firstCol = at(scrollX);
      firstRow = at(scrollY);
      settling = ease < 1;
      this.#canvas.style.transform = 'none';
    } else {
      // The dots are fixed to the document: slide the canvas with the page.
      this.#canvas.style.transform = `translate(${firstCol * pitch - scrollX}px,${firstRow * pitch - scrollY}px)`;
    }

    const base = this.#base.getContext('2d');
    const over = this.#over.getContext('2d');
    base.clearRect(0, 0, cols, rows);
    over.clearRect(0, 0, cols, rows);
    this.#ordered ??= [...this.#parts].sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );

    let moving = false;
    for (const part of this.#ordered) {
      const box = part.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      if (box.bottom < 0 || box.top > viewHeight || box.right < 0 || box.left > viewWidth) continue;
      const col = Math.round((box.left + scrollX) / pitch) - firstCol;
      const row = Math.round((box.top + scrollY) / pitch) - firstRow;
      const width = Math.max(1, Math.round(box.width / pitch));
      const height = Math.max(1, Math.round(box.height / pitch));
      for (const layer of [base, over]) {
        layer.save();
        layer.translate(col, row);
        layer.beginPath();
        layer.rect(0, 0, width, height);
        layer.clip();
      }
      part.paintDots({ base, over, cols: width, rows: height, now, pitch });
      base.restore();
      over.restore();
      if (part.animated) moving = true;
    }
    screen.render(now);
    if (moving || settling) this.invalidate();
  }
}

// ---- the base of every component -------------------------------------------

/**
 * A component that paints into the page's dots. Subclasses give:
 *   layout()         set the element's own size from its content
 *   paintDots(area)  draw at one pixel per dot; `area.base` is for pictures,
 *                    `area.over` for ink (white) and gaps (black)
 *   animated         true while it needs a new frame every frame
 */
export class DotPart extends HTMLElementBase {
  page = null;
  #resize = null;

  connectedCallback() {
    this.page = this.closest('dot-page');
    this.page?.register?.(this);
    this.#resize = new ResizeObserver(() => this.refresh());
    this.#resize.observe(this);
    this.layout();
  }

  disconnectedCallback() {
    this.#resize?.disconnect();
    this.page?.unregister?.(this);
    this.page = null;
  }

  attributeChangedCallback() {
    if (this.page) this.refresh();
  }

  /** Lay out again and ask the page for a new frame. */
  refresh() {
    this.layout();
    this.page?.invalidate?.();
  }

  get pitch() {
    return this.page?.pitch ?? 3;
  }

  get animated() {
    return false;
  }

  layout() {}

  paintDots() {}
}

const HOST = ':host([hidden]){display:none!important}';
const SPACE_BELOW = 'margin:0 0 calc(var(--dot,3px)*6)';
// Kept in the page for screen readers and search engines, but not shown.
const UNSEEN =
  '.unseen{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}';

/** Join a paragraph's lines; a blank line starts a new paragraph. */
function tidy(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

// ---- text -------------------------------------------------------------------

/**
 * <dot-text>: a block of text in the dot matrix font.
 * Attributes: scale (the largest size; it shrinks to fit narrow screens),
 * align, speed, cursor, backdrop, margin.
 */
export class DotText extends DotPart {
  static observedAttributes = ['scale', 'align', 'speed', 'cursor', 'backdrop', 'margin', 'level'];

  #source = textSource({ padding: 0, follow: false, backdrop: 'none' });
  #watch = null;
  #cols = 0;
  #rows = 0;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;${SPACE_BELOW}}${HOST}${UNSEEN}</style>` +
      '<span class="unseen"><slot></slot></span>';
  }

  connectedCallback() {
    super.connectedCallback();
    this.#watch = new MutationObserver(() => this.refresh());
    this.#watch.observe(this, { childList: true, characterData: true, subtree: true });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
  }

  /** The largest size the text is set at, in dots per font pixel. */
  get defaultScale() {
    return 1;
  }

  /** The text source behind the block: print(), restart(), printed. */
  get source() {
    return this.#source;
  }

  layout() {
    const pitch = this.pitch;
    const width = this.clientWidth;
    if (!width) return;
    const cols = Math.max(GLYPH_ADVANCE, Math.floor(width / pitch));
    const text = tidy(this.textContent);
    const words = printable(text).split(/\s+/);
    // A line should hold the longest word, and a dozen characters if the text
    // has that many.
    const longest = Math.max(
      Math.min(12, Math.max(1, ...words.map((word) => word.length))),
      Math.min(12, printable(text).length),
    );

    // Use the size asked for, or the largest below it that fits that in.
    let scale = Math.max(1, Math.round(number(this.getAttribute('scale'), this.defaultScale)));
    const perLine = (size) => Math.floor((cols + size) / (GLYPH_ADVANCE * size));
    while (scale > 1 && perLine(scale) < longest) scale--;

    const lines = wrapLines(printable(text), Math.max(1, perLine(scale))).length;
    this.#cols = cols;
    this.#rows = lines * LINE_ADVANCE * scale - scale;
    this.#source.set({
      text,
      scale,
      align: this.getAttribute('align') || 'left',
      speed: number(this.getAttribute('speed'), 0),
      cursor: this.hasAttribute('cursor'),
      backdrop: this.getAttribute('backdrop') || 'none',
      margin: this.getAttribute('margin'),
    });
    this.style.height = `${this.#rows * pitch}px`;
  }

  paintDots({ over, now }) {
    if (!this.#cols) return;
    const picture = this.#source.frame(now, { cols: this.#cols, rows: this.#rows, overlay: true });
    over.drawImage(picture, 0, 0);
  }

  get animated() {
    return this.#source.printing || this.hasAttribute('cursor');
  }
}

/** <dot-heading level="1">: larger text that is a heading to screen readers. */
export class DotHeading extends DotText {
  connectedCallback() {
    this.setAttribute('role', 'heading');
    this.setAttribute('aria-level', String(this.level));
    super.connectedCallback();
  }

  get level() {
    return Math.min(6, Math.max(1, Math.round(number(this.getAttribute('level'), 1))));
  }

  get defaultScale() {
    return { 1: 4, 2: 3, 3: 2 }[this.level] ?? 1;
  }
}

// ---- pictures ----------------------------------------------------------------

const VIDEO = /\.(mp4|webm|mov|m4v|ogv)([?#]|$)/i;

/**
 * <dot-image>: a picture or a video, shaded in dots.
 * Attributes: src, alt, ratio (as "16/9"), fit (cover or contain).
 * The file must be on the same site, or be served with CORS headers.
 */
export class DotImage extends DotPart {
  static observedAttributes = ['src', 'alt', 'ratio', 'fit'];

  #media = null;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;aspect-ratio:16/9;${SPACE_BELOW}}${HOST}` +
      'img,video{position:absolute;inset:0;width:100%;height:100%;opacity:0;object-fit:cover}</style>';
  }

  connectedCallback() {
    super.connectedCallback();
    this.#load();
  }

  attributeChangedCallback(name) {
    if (name === 'src' && this.page) this.#load();
    else if (name === 'alt' && this.#media) this.#media.alt = this.getAttribute('alt') ?? '';
    super.attributeChangedCallback();
  }

  #load() {
    const src = this.getAttribute('src');
    this.#media?.remove();
    this.#media = null;
    if (!src) return;
    const video = VIDEO.test(src);
    const media = document.createElement(video ? 'video' : 'img');
    media.crossOrigin = 'anonymous';
    if (video) {
      Object.assign(media, { muted: true, loop: true, playsInline: true, autoplay: true });
      media.setAttribute('aria-label', this.getAttribute('alt') ?? '');
      media.addEventListener('loadeddata', () => this.page?.invalidate());
    } else {
      media.alt = this.getAttribute('alt') ?? '';
      media.decoding = 'async';
      media.addEventListener('load', () => this.page?.invalidate());
    }
    media.src = src;
    this.shadowRoot.append(media);
    this.#media = media;
  }

  layout() {
    const ratio = this.getAttribute('ratio');
    if (ratio) this.style.aspectRatio = ratio.replace(':', '/');
  }

  paintDots({ base, cols, rows }) {
    const media = this.#media;
    if (!media) return;
    const width = media.videoWidth || media.naturalWidth;
    const height = media.videoHeight || media.naturalHeight;
    if (!width || !height) return;
    base.imageSmoothingQuality = 'high';
    const cover = this.getAttribute('fit') !== 'contain';
    const scale = cover
      ? Math.max(cols / width, rows / height)
      : Math.min(cols / width, rows / height);
    const w = width * scale;
    const h = height * scale;
    base.drawImage(media, (cols - w) / 2, (rows - h) / 2, w, h);
  }

  get animated() {
    return this.#media?.tagName === 'VIDEO' && !this.#media.paused;
  }
}

// ---- buttons and links ---------------------------------------------------------

/**
 * <dot-button>: a button, or with href a link. The label is its text.
 * Attributes: href, target, scale, current (drawn filled, for "you are here"),
 * disabled. It is a real <button> or <a>, so clicks, the keyboard and screen
 * readers work as usual.
 */
export class DotButton extends DotPart {
  static observedAttributes = ['href', 'target', 'scale', 'current', 'disabled'];

  #label = textSource({ padding: 0, follow: false, backdrop: 'none' });
  #control = null;
  #watch = null;
  #hover = false;
  #focus = false;
  #pressed = false;
  #box = { cols: 0, rows: 0, textCols: 0, textRows: 0, padX: 0, padY: 0 };

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:inline-block;position:relative;vertical-align:top;' +
      `margin:0 calc(var(--dot,3px)*4) calc(var(--dot,3px)*4) 0}${HOST}` +
      'a,button{position:absolute;inset:0;display:block;width:100%;height:100%;box-sizing:border-box;' +
      'margin:0;padding:0;border:0;opacity:0;font:inherit;cursor:pointer}' +
      'button:disabled{cursor:default}</style>';
    const state = (name, value) => () => {
      if (name === 'hover') this.#hover = value;
      else if (name === 'pressed') this.#pressed = value;
      else this.#focus = value && Boolean(this.#control?.matches(':focus-visible'));
      this.page?.invalidate();
    };
    this.addEventListener('pointerenter', state('hover', true));
    this.addEventListener('pointerleave', state('hover', false));
    this.addEventListener('pointerdown', state('pressed', true));
    this.addEventListener('pointerup', state('pressed', false));
    this.addEventListener('pointercancel', state('pressed', false));
    this.addEventListener('pointerleave', state('pressed', false));
    this.addEventListener('focusin', state('focus', true));
    this.addEventListener('focusout', state('focus', false));
  }

  connectedCallback() {
    this.#build();
    super.connectedCallback();
    this.#watch = new MutationObserver(() => this.refresh());
    this.#watch.observe(this, { childList: true, characterData: true, subtree: true });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
  }

  attributeChangedCallback(name) {
    if (this.page && name !== 'scale') this.#build();
    super.attributeChangedCallback();
  }

  /** The real <a> or <button> inside. */
  get control() {
    return this.#control;
  }

  #build() {
    const href = this.getAttribute('href');
    const disabled = this.hasAttribute('disabled');
    const tag = href !== null && !disabled ? 'A' : 'BUTTON';
    if (this.#control?.tagName !== tag) {
      this.#control?.remove();
      this.#control = document.createElement(tag);
      this.#control.append(document.createElement('slot'));
      this.shadowRoot.append(this.#control);
    }
    const control = this.#control;
    if (tag === 'A') {
      control.href = href;
      const target = this.getAttribute('target');
      if (target) {
        control.target = target;
        control.rel = 'noopener';
      } else control.removeAttribute('target');
    } else {
      control.type = 'button';
      control.disabled = disabled;
    }
    if (this.hasAttribute('current')) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }

  layout() {
    const pitch = this.pitch;
    const scale = Math.max(1, Math.round(number(this.getAttribute('scale'), 1)));
    const text = tidy(this.textContent).replace(/\n+/g, ' ');
    const length = Math.max(1, printable(text).length);
    const textCols = length * GLYPH_ADVANCE * scale - scale;
    const textRows = LINE_HEIGHT * scale;
    const padX = 4 * scale;
    const padY = 3 * scale;
    this.#box = {
      cols: textCols + padX * 2 + 2,
      rows: 7 * scale + padY * 2 + 2,
      textCols,
      textRows,
      padX,
      padY,
    };
    this.#label.set({ text, scale, wrap: false });
    this.style.width = `${this.#box.cols * pitch}px`;
    this.style.height = `${this.#box.rows * pitch}px`;
  }

  paintDots({ over, now }) {
    const { cols, rows, textCols, textRows, padX, padY } = this.#box;
    if (!cols) return;
    const label = this.#label.frame(now, { cols: textCols, rows: textRows, overlay: true });
    const disabled = this.hasAttribute('disabled');
    const filled =
      !disabled && (this.hasAttribute('current') || this.#hover || this.#focus || this.#pressed);

    over.fillStyle = CLEAR;
    over.fillRect(0, 0, cols, rows);
    if (filled) {
      // A block of dots with the label cut out of it.
      const block = makeCanvas(cols, rows);
      const g = block.getContext('2d');
      g.fillStyle = INK;
      g.fillRect(0, 0, cols, rows);
      g.globalCompositeOperation = 'destination-out';
      g.drawImage(label, 1 + padX, 1 + padY);
      over.drawImage(block, 0, 0);
    } else {
      over.fillStyle = INK;
      const step = disabled ? 2 : 1; // a disabled button has a dotted edge
      for (let x = 0; x < cols; x += step) {
        over.fillRect(x, 0, 1, 1);
        over.fillRect(x, rows - 1, 1, 1);
      }
      for (let y = 0; y < rows; y += step) {
        over.fillRect(0, y, 1, 1);
        over.fillRect(cols - 1, y, 1, 1);
      }
      over.drawImage(label, 1 + padX, 1 + padY);
    }
    // Rounded: leave the four corner dots to whatever is behind.
    for (const [x, y] of [[0, 0], [cols - 1, 0], [0, rows - 1], [cols - 1, rows - 1]]) {
      over.clearRect(x, y, 1, 1);
    }
  }
}

// ---- lines and boxes -----------------------------------------------------------

/** <dot-rule>: a line across. Attributes: dashed, weight (dots thick). */
export class DotRule extends DotPart {
  static observedAttributes = ['dashed', 'weight'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;margin:calc(var(--dot,3px)*6) 0}${HOST}</style>`;
  }

  layout() {
    const weight = Math.max(1, Math.round(number(this.getAttribute('weight'), 1)));
    this.style.height = `${weight * this.pitch}px`;
    this.setAttribute('role', 'separator');
  }

  paintDots({ over, cols, rows }) {
    over.fillStyle = INK;
    const step = this.hasAttribute('dashed') ? 2 : 1;
    for (let x = 0; x < cols; x += step) over.fillRect(x, 0, 1, rows);
  }
}

/** <dot-panel>: a box with a border of dots round its content. */
export class DotPanel extends DotPart {
  static observedAttributes = ['dashed'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:block;box-sizing:border-box;padding:calc(var(--dot,3px)*6);' +
      `${SPACE_BELOW}}${HOST}::slotted(:last-child){margin-bottom:0}</style><slot></slot>`;
  }

  paintDots({ over, cols, rows }) {
    over.fillStyle = INK;
    const step = this.hasAttribute('dashed') ? 2 : 1;
    for (let x = 1; x < cols - 1; x += step) {
      over.fillRect(x, 0, 1, 1);
      over.fillRect(x, rows - 1, 1, 1);
    }
    for (let y = 1; y < rows - 1; y += step) {
      over.fillRect(0, y, 1, 1);
      over.fillRect(cols - 1, y, 1, 1);
    }
  }
}

if (globalThis.customElements) {
  for (const [name, element] of [
    ['dot-page', DotPage], // first, so that it is ready when its parts join
    ['dot-text', DotText],
    ['dot-heading', DotHeading],
    ['dot-image', DotImage],
    ['dot-button', DotButton],
    ['dot-rule', DotRule],
    ['dot-panel', DotPanel],
  ]) {
    if (!customElements.get(name)) customElements.define(name, element);
  }
}
