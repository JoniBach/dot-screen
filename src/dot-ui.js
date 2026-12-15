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
 * Inside it, <a href> is a link (underlined; it fills when pointed at or
 * focused) and <b>, <strong>, <em>, <i> and <mark> are emphasis (dots and
 * gaps swapped). A blank line, or <br>, starts a new paragraph.
 */
export class DotText extends DotPart {
  static observedAttributes = ['scale', 'align', 'speed', 'cursor', 'backdrop', 'margin', 'level'];

  #source = textSource({ padding: 0, follow: false, backdrop: 'none' });
  #watch = null;
  #cols = 0;
  #rows = 0;
  #scale = 1;
  #text = '';
  #lines = []; // [start, end) of each line in #text
  #links = []; // { start, end, element } for each <a> inside
  #marks = []; // { start, end } for each <b>, <strong>, <em>, <i>, <mark>
  #hover = -1; // the link under the pointer
  #focus = -1; // the link with keyboard focus

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;${SPACE_BELOW}}${HOST}${UNSEEN}` +
      '.hit{position:absolute;display:block;opacity:0}</style>' +
      '<span class="unseen"><slot></slot></span><span class="hits" aria-hidden="true"></span>';
    this.addEventListener('focusin', (event) => {
      const at = this.#links.findIndex((link) => link.element.contains(event.target));
      this.#focus = at >= 0 && event.target.matches?.(':focus-visible') ? at : -1;
      this.page?.invalidate();
    });
    this.addEventListener('focusout', () => {
      this.#focus = -1;
      this.page?.invalidate();
    });
  }

  connectedCallback() {
    super.connectedCallback();
    this.#watch = new MutationObserver(() => this.refresh());
    this.#watch.observe(this, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['href'],
    });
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

  /**
   * Read the words inside, with where each link and each emphasised run
   * starts and ends once the text is tidied and made printable.
   */
  #read() {
    const OPEN_LINK = '';
    const OPEN_MARK = '';
    const CLOSE = '';
    const elements = [];
    let raw = '';
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) raw += child.data;
        else if (child.nodeType !== Node.ELEMENT_NODE) continue;
        else if (child.localName === 'a') {
          elements.push(child);
          raw += OPEN_LINK;
          walk(child);
          raw += CLOSE;
        } else if (['b', 'strong', 'em', 'i', 'mark'].includes(child.localName)) {
          raw += OPEN_MARK;
          walk(child);
          raw += CLOSE;
        } else if (child.localName === 'br') raw += '\n\n';
        else walk(child);
      }
    };
    walk(this);

    const links = [];
    const marks = [];
    const open = [];
    let text = '';
    let run = '';
    let next = 0;
    for (const char of tidy(raw)) {
      if (char !== OPEN_LINK && char !== OPEN_MARK && char !== CLOSE) {
        run += char;
        continue;
      }
      text += printable(run);
      run = '';
      if (char === OPEN_LINK) open.push({ start: text.length, element: elements[next++] });
      else if (char === OPEN_MARK) open.push({ start: text.length });
      else {
        const range = open.pop();
        if (!range) continue;
        range.end = text.length;
        (range.element ? links : marks).push(range);
      }
    }
    text += printable(run);
    return { text, links, marks };
  }

  layout() {
    const pitch = this.pitch;
    const width = this.clientWidth;
    if (!width) return;
    const cols = Math.max(GLYPH_ADVANCE, Math.floor(width / pitch) - this.inset);
    const { text, links, marks } = this.#read();
    const words = text.split(/\s+/);
    // A line should hold the longest word, and a dozen characters if the text
    // has that many.
    const longest = Math.max(
      Math.min(12, Math.max(1, ...words.map((word) => word.length))),
      Math.min(12, text.length),
    );

    // Use the size asked for, or the largest below it that fits that in.
    let scale = Math.max(1, Math.round(number(this.getAttribute('scale'), this.defaultScale)));
    const perLine = (size) => Math.floor((cols + size) / (GLYPH_ADVANCE * size));
    while (scale > 1 && perLine(scale) < longest) scale--;

    this.#text = text;
    this.#links = links;
    this.#marks = marks;
    this.#lines = wrapLines(text, Math.max(1, perLine(scale)));
    this.#scale = scale;
    this.#cols = cols;
    this.#rows = this.#lines.length * LINE_ADVANCE * scale - scale;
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
    this.#placeLinks(pitch);
  }

  /** The parts of a run of characters, line by line, in dots. */
  #pieces(range, upTo = Infinity) {
    const scale = this.#scale;
    const advance = GLYPH_ADVANCE * scale;
    const align = this.getAttribute('align');
    const pieces = [];
    this.#lines.forEach(([start, end], line) => {
      const from = Math.max(range.start, start);
      const to = Math.min(range.end, end, upTo);
      if (from >= to) return;
      const lineWide = (end - start) * advance - scale;
      let x = this.inset;
      if (align === 'center') x += Math.floor((this.#cols - lineWide) / 2);
      else if (align === 'right') x += this.#cols - lineWide;
      pieces.push({
        x: x + (from - start) * advance,
        y: line * LINE_ADVANCE * scale,
        width: (to - from) * advance - scale,
        height: LINE_HEIGHT * scale,
      });
    });
    return pieces;
  }

  /** Lay an unseen copy of each link over its words, for the pointer. */
  #placeLinks(pitch) {
    const hits = this.shadowRoot.querySelector('.hits');
    hits.replaceChildren();
    this.#links.forEach((link, index) => {
      for (const piece of this.#pieces(link)) {
        const hit = document.createElement('a');
        hit.className = 'hit';
        hit.tabIndex = -1; // the keyboard uses the real link
        for (const name of ['href', 'target', 'rel', 'download']) {
          const value = link.element.getAttribute(name);
          if (value !== null) hit.setAttribute(name, value);
        }
        hit.style.cssText =
          `left:${piece.x * pitch}px;top:${piece.y * pitch}px;` +
          `width:${piece.width * pitch}px;height:${piece.height * pitch}px`;
        hit.addEventListener('pointerenter', () => {
          this.#hover = index;
          this.page?.invalidate();
        });
        hit.addEventListener('pointerleave', () => {
          this.#hover = -1;
          this.page?.invalidate();
        });
        hits.append(hit);
      }
    });
  }

  paintDots({ over, now }) {
    if (!this.#cols) return;
    const picture = this.#source.frame(now, { cols: this.#cols, rows: this.#rows, overlay: true });
    over.drawImage(picture, this.inset, 0);
    if (!this.#links.length && !this.#marks.length) return;

    const scale = this.#scale;
    const printed = this.#source.printed;
    // Swap dots and gaps in a box: the way emphasis and a chosen link show.
    const invert = (piece) => {
      over.globalCompositeOperation = 'difference';
      over.fillStyle = INK;
      over.fillRect(piece.x - scale, piece.y - 1, piece.width + scale * 2, piece.height + 1);
      over.globalCompositeOperation = 'source-over';
    };
    for (const mark of this.#marks) this.#pieces(mark, printed).forEach(invert);
    this.#links.forEach((link, index) => {
      for (const piece of this.#pieces(link, printed)) {
        if (index === this.#hover || index === this.#focus) invert(piece);
        else {
          over.fillStyle = INK; // a link is underlined
          over.fillRect(piece.x, piece.y + 8 * scale, piece.width, scale);
        }
      }
    });
  }

  /** Dots left clear down the left side. */
  get inset() {
    return 0;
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

// ---- shared drawing helpers ---------------------------------------------------

const liner = textSource({ padding: 0, follow: false, backdrop: 'none', wrap: false });

/** How many dots wide a line of text is. */
function lineWidth(text, scale = 1) {
  const length = printable(text).length;
  return length ? length * GLYPH_ADVANCE * scale - scale : 0;
}

/**
 * Draw one line of text as ink at x, y. `strength` below 1 gives smaller
 * dots, for hints and placeholders.
 */
function drawLine(layer, text, x, y, scale = 1, strength = 1) {
  const width = lineWidth(text, scale);
  if (!width) return 0;
  liner.set({ text, scale });
  const picture = liner.frame(0, { cols: width, rows: LINE_HEIGHT * scale, overlay: true });
  layer.globalAlpha = strength;
  layer.drawImage(picture, x, y);
  layer.globalAlpha = 1;
  return width;
}

/** A frame of ink one dot thick, `step` 2 for a dotted one. */
function drawFrame(layer, x, y, cols, rows, step = 1) {
  layer.fillStyle = INK;
  for (let i = 0; i < cols; i += step) {
    layer.fillRect(x + i, y, 1, 1);
    layer.fillRect(x + i, y + rows - 1, 1, 1);
  }
  for (let i = 0; i < rows; i += step) {
    layer.fillRect(x, y + i, 1, 1);
    layer.fillRect(x + cols - 1, y + i, 1, 1);
  }
}

/** A solid block of ink with a line of text cut out of it. */
function drawInverse(layer, text, x, y, cols, rows, textX, textY, scale = 1) {
  const block = makeCanvas(cols, rows);
  const g = block.getContext('2d');
  g.fillStyle = INK;
  g.fillRect(0, 0, cols, rows);
  g.globalCompositeOperation = 'destination-out';
  drawLine(g, text, textX, textY, scale);
  layer.fillStyle = CLEAR;
  layer.fillRect(x, y, cols, rows);
  layer.drawImage(block, x, y);
}

/** Watch an element's own text and children, and refresh when they change. */
function watchContent(part) {
  const watch = new MutationObserver(() => part.refresh());
  watch.observe(part, { childList: true, characterData: true, subtree: true });
  return watch;
}

// ---- layout --------------------------------------------------------------------

/** <dot-row>: its children side by side, wrapping on narrow screens. */
export class DotRow extends HTMLElementBase {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:flex;flex-wrap:wrap;align-items:flex-start;' +
      `gap:calc(var(--dot,3px)*var(--gap,8));${SPACE_BELOW}}${HOST}` +
      '::slotted(*){flex:1 1 calc(var(--dot,3px)*90);min-width:0;margin-bottom:0}' +
      '::slotted(dot-button),::slotted(dot-badge){flex:0 0 auto;margin:0}</style><slot></slot>';
  }

  static observedAttributes = ['gap'];

  attributeChangedCallback() {
    const gap = number(this.getAttribute('gap'), null);
    if (gap === null) this.style.removeProperty('--gap');
    else this.style.setProperty('--gap', gap);
  }
}

/** <dot-spacer size="8">: empty space, measured in dots. */
export class DotSpacer extends HTMLElementBase {
  static observedAttributes = ['size'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;height:calc(var(--dot,3px)*var(--size,8))}${HOST}</style>`;
  }

  attributeChangedCallback() {
    this.style.setProperty('--size', Math.max(0, number(this.getAttribute('size'), 8)));
  }
}

/**
 * <dot-backdrop>: a picture, a video or a moving pattern behind the whole
 * page. Attributes: src, pattern ("drift"), strength (0 to 1), fit.
 * Put it first in the page, so that everything else is drawn over it.
 */
export class DotBackdrop extends DotImage {
  static observedAttributes = ['src', 'alt', 'fit', 'pattern', 'strength'];

  constructor() {
    super();
    const style = document.createElement('style');
    style.textContent =
      ':host{position:fixed;inset:0;aspect-ratio:auto;margin:0;pointer-events:none;z-index:-1}';
    this.shadowRoot.append(style);
  }

  connectedCallback() {
    this.setAttribute('aria-hidden', 'true');
    super.connectedCallback();
  }

  layout() {}

  paintDots(area) {
    const { base, cols, rows, now } = area;
    const strength = Math.min(1, Math.max(0, number(this.getAttribute('strength'), 0.5)));
    base.fillStyle = '#000';
    base.fillRect(0, 0, cols, rows);
    base.globalAlpha = strength;
    if (this.getAttribute('src')) {
      super.paintDots(area);
    } else {
      // Soft lights that drift about, each with its own colour.
      const t = now / 1000;
      base.globalCompositeOperation = 'lighter';
      for (let k = 0; k < 5; k++) {
        const x = cols * (0.5 + 0.45 * Math.sin(t * (0.21 + k * 0.05) + k * 2.1));
        const y = rows * (0.5 + 0.42 * Math.cos(t * (0.17 + k * 0.06) + k));
        const r = Math.max(cols, rows) * (0.22 + 0.06 * Math.sin(t * 0.3 + k));
        const light = base.createRadialGradient(x, y, 0, x, y, r);
        light.addColorStop(0, `hsla(${k * 72 + t * 6},85%,65%,0.9)`);
        light.addColorStop(1, `hsla(${k * 72 + t * 6},85%,65%,0)`);
        base.fillStyle = light;
        base.fillRect(0, 0, cols, rows);
      }
      base.globalCompositeOperation = 'source-over';
    }
    base.globalAlpha = 1;
  }

  get animated() {
    return !this.getAttribute('src') || super.animated;
  }
}

// ---- more text -------------------------------------------------------------------

/** <dot-quote>: text set in from a bar down its left side. */
export class DotQuote extends DotText {
  connectedCallback() {
    this.setAttribute('role', 'blockquote');
    super.connectedCallback();
  }

  get inset() {
    return 4;
  }

  paintDots(area) {
    super.paintDots(area);
    area.over.fillStyle = INK;
    area.over.fillRect(0, 0, 1, area.rows);
  }
}

/**
 * <dot-list>: a list; each child element is one item.
 * Attributes: ordered (numbers in place of bullets), scale.
 */
export class DotList extends DotPart {
  static observedAttributes = ['ordered', 'scale'];

  #source = textSource({ padding: 0, follow: false, backdrop: 'none', wrap: false });
  #watch = null;
  #bullets = []; // the row each bullet sits on
  #cols = 0;
  #rows = 0;
  #scale = 1;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;${SPACE_BELOW}}${HOST}${UNSEEN}</style>` +
      '<span class="unseen"><slot></slot></span>';
  }

  connectedCallback() {
    this.setAttribute('role', 'list');
    super.connectedCallback();
    this.#watch = watchContent(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
  }

  layout() {
    const pitch = this.pitch;
    const width = this.clientWidth;
    if (!width) return;
    const scale = Math.max(1, Math.round(number(this.getAttribute('scale'), 1)));
    const cols = Math.floor(width / pitch);
    const items = [...this.children];
    const ordered = this.hasAttribute('ordered');
    const lead = ordered ? String(items.length).length + 2 : 2; // "12. " or the bullet
    const perLine = Math.max(4, Math.floor((cols + scale) / (GLYPH_ADVANCE * scale)) - lead);
    const lines = [];
    this.#bullets = [];
    items.forEach((item, index) => {
      if (item.getAttribute('role') !== 'listitem') item.setAttribute('role', 'listitem');
      const text = printable(tidy(item.textContent).replace(/\n+/g, ' '));
      const marker = ordered ? `${index + 1}.`.padEnd(lead) : ' '.repeat(lead);
      if (!ordered) this.#bullets.push(lines.length);
      wrapLines(text, perLine).forEach(([start, end], n) => {
        lines.push((n ? ' '.repeat(lead) : marker) + text.slice(start, end));
      });
    });
    this.#scale = scale;
    this.#cols = cols;
    this.#rows = Math.max(1, lines.length * LINE_ADVANCE * scale - scale);
    this.#source.set({ text: lines.join('\n'), scale });
    this.style.height = `${this.#rows * pitch}px`;
  }

  paintDots({ over, now }) {
    if (!this.#cols) return;
    const scale = this.#scale;
    over.drawImage(
      this.#source.frame(now, { cols: this.#cols, rows: this.#rows, overlay: true }),
      0,
      0,
    );
    over.fillStyle = INK;
    for (const line of this.#bullets) {
      over.fillRect(scale, line * LINE_ADVANCE * scale + 2 * scale, 3 * scale, 3 * scale);
    }
  }
}

/** <dot-badge>: a short label on a solid block, for a state or a count. */
export class DotBadge extends DotPart {
  #watch = null;
  #text = '';
  #box = { cols: 0, rows: 0 };

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:inline-block;position:relative;vertical-align:top;' +
      `margin:0 calc(var(--dot,3px)*3) calc(var(--dot,3px)*3) 0}${HOST}${UNSEEN}</style>` +
      '<span class="unseen"><slot></slot></span>';
  }

  connectedCallback() {
    super.connectedCallback();
    this.#watch = watchContent(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
  }

  layout() {
    this.#text = tidy(this.textContent).replace(/\n+/g, ' ');
    this.#box = { cols: Math.max(1, lineWidth(this.#text)) + 6, rows: 11 };
    this.style.width = `${this.#box.cols * this.pitch}px`;
    this.style.height = `${this.#box.rows * this.pitch}px`;
  }

  paintDots({ over }) {
    const { cols, rows } = this.#box;
    drawInverse(over, this.#text, 0, 0, cols, rows, 3, 2);
    for (const [x, y] of [[0, 0], [cols - 1, 0], [0, rows - 1], [cols - 1, rows - 1]]) {
      over.clearRect(x, y, 1, 1);
    }
  }
}

// ---- forms -----------------------------------------------------------------------

const FIELD_ROWS = 15; // the box of a text field
const LABEL_ROWS = 12; // a label above it, with its gap

/**
 * <dot-input>: a one-line text field. Attributes: name, value, label,
 * placeholder, type (text, email, password, number, search, tel, url),
 * required, disabled. Inside is a real <input>, so typing, pasting, the
 * keyboard on a phone and forms all work; `value` reads and sets it.
 */
export class DotInput extends DotPart {
  static formAssociated = true;
  static observedAttributes = ['name', 'value', 'label', 'placeholder', 'type', 'required', 'disabled'];

  #input = document.createElement('input');
  #internals = null;
  #focused = false;

  constructor() {
    super();
    this.attachShadow({ mode: 'open', delegatesFocus: true }).innerHTML =
      `<style>:host{display:block;position:relative;max-width:calc(var(--dot,3px)*160);${SPACE_BELOW}}${HOST}` +
      'input{position:absolute;left:0;bottom:0;width:100%;box-sizing:border-box;margin:0;padding:0;border:0;' +
      `height:calc(var(--dot,3px)*${FIELD_ROWS});opacity:0;font-size:16px}</style>`;
    this.shadowRoot.append(this.#input);
    try {
      this.#internals = this.attachInternals();
    } catch {
      // no form association in this browser: the field still works alone
    }
    const redraw = () => this.page?.invalidate();
    for (const type of ['input', 'keyup', 'pointerup', 'select']) {
      this.#input.addEventListener(type, () => {
        this.#internals?.setFormValue(this.#input.value);
        redraw();
      });
    }
    this.#input.addEventListener('focus', () => {
      this.#focused = true;
      redraw();
    });
    this.#input.addEventListener('blur', () => {
      this.#focused = false;
      redraw();
    });
    // "change" does not leave a shadow root by itself: pass it on.
    this.#input.addEventListener('change', () =>
      this.dispatchEvent(new Event('change', { bubbles: true })),
    );
  }

  attributeChangedCallback(name, before, after) {
    const input = this.#input;
    if (name === 'value') input.value = after ?? '';
    else if (name === 'label') input.setAttribute('aria-label', after ?? '');
    else if (name === 'type') {
      const allowed = ['text', 'email', 'password', 'number', 'search', 'tel', 'url'];
      input.type = allowed.includes(after) ? after : 'text';
    } else if (name === 'required' || name === 'disabled') input[name] = after !== null;
    else if (after === null) input.removeAttribute(name);
    else input.setAttribute(name, after);
    this.#internals?.setFormValue(input.value);
    super.attributeChangedCallback();
  }

  get value() {
    return this.#input.value;
  }

  set value(text) {
    this.#input.value = text ?? '';
    this.#internals?.setFormValue(this.#input.value);
    this.page?.invalidate();
  }

  get name() {
    return this.getAttribute('name') ?? '';
  }

  /** The real <input> inside. */
  get control() {
    return this.#input;
  }

  layout() {
    const rows = FIELD_ROWS + (this.getAttribute('label') ? LABEL_ROWS : 0);
    this.style.height = `${rows * this.pitch}px`;
  }

  paintDots({ over, cols, rows, now }) {
    const label = this.getAttribute('label');
    const top = rows - FIELD_ROWS;
    if (label) drawLine(over, label, 0, 0);

    over.fillStyle = CLEAR;
    over.fillRect(0, top, cols, FIELD_ROWS);
    drawFrame(over, 0, top, cols, FIELD_ROWS, this.hasAttribute('disabled') ? 2 : 1);
    over.fillStyle = INK;
    if (this.#focused) over.fillRect(1, top + FIELD_ROWS - 2, cols - 2, 1); // a heavier foot

    const input = this.#input;
    const secret = input.type === 'password';
    const value = secret ? '*'.repeat(input.value.length) : printable(input.value);
    const room = Math.max(1, Math.floor((cols - 8 + 1) / GLYPH_ADVANCE));
    const caret = this.#focused ? Math.min(value.length, input.selectionEnd ?? value.length) : 0;
    const first = Math.max(0, caret - room + 1); // keep the caret in view
    if (value) {
      drawLine(over, value.slice(first, first + room), 4, top + 4);
    } else if (!this.#focused) {
      drawLine(over, (this.getAttribute('placeholder') ?? '').slice(0, room), 4, top + 4, 1, 0.3);
    }
    if (this.#focused && Math.floor(now / 500) % 2 === 0) {
      over.fillStyle = INK;
      over.fillRect(4 + (caret - first) * GLYPH_ADVANCE, top + 4, 5, 7);
    }
  }

  get animated() {
    return this.#focused; // the caret blinks
  }
}

/**
 * <dot-check>: a tick box with its label as text. Attributes: name, checked,
 * switch (drawn as a sliding switch), disabled. `checked` reads and sets it.
 */
export class DotCheck extends DotPart {
  static formAssociated = true;
  static observedAttributes = ['name', 'checked', 'switch', 'disabled'];

  #input = Object.assign(document.createElement('input'), { type: 'checkbox' });
  #internals = null;
  #watch = null;
  #focused = false;
  #text = '';

  constructor() {
    super();
    this.attachShadow({ mode: 'open', delegatesFocus: true }).innerHTML =
      `<style>:host{display:block;position:relative;${SPACE_BELOW}}${HOST}` +
      'label{position:absolute;inset:0;cursor:pointer}' +
      'input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}' +
      `${UNSEEN}</style><label></label>`;
    const label = this.shadowRoot.querySelector('label');
    const words = document.createElement('span');
    words.className = 'unseen';
    words.append(document.createElement('slot'));
    label.append(this.#input, words);
    try {
      this.#internals = this.attachInternals();
    } catch {
      // no form association in this browser
    }
    this.#input.addEventListener('change', () => {
      this.#sync();
      this.dispatchEvent(new Event('change', { bubbles: true }));
    });
    for (const [type, value] of [['focus', true], ['blur', false]]) {
      this.#input.addEventListener(type, () => {
        this.#focused = value && this.#input.matches(':focus-visible');
        this.page?.invalidate();
      });
    }
  }

  connectedCallback() {
    super.connectedCallback();
    this.#watch = watchContent(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
  }

  attributeChangedCallback(name, before, after) {
    if (name === 'checked') this.#input.checked = after !== null;
    if (name === 'disabled') this.#input.disabled = after !== null;
    if (name === 'switch') this.#input.setAttribute('role', after !== null ? 'switch' : 'checkbox');
    this.#sync();
    super.attributeChangedCallback();
  }

  #sync() {
    this.#internals?.setFormValue(this.#input.checked ? 'on' : null);
    this.page?.invalidate();
  }

  get checked() {
    return this.#input.checked;
  }

  set checked(value) {
    this.#input.checked = Boolean(value);
    this.#sync();
  }

  get name() {
    return this.getAttribute('name') ?? '';
  }

  /** The real checkbox inside. */
  get control() {
    return this.#input;
  }

  layout() {
    this.#text = tidy(this.textContent).replace(/\n+/g, ' ');
    const box = this.hasAttribute('switch') ? 19 : 11;
    const cols = box + 4 + lineWidth(this.#text);
    this.style.width = `${cols * this.pitch}px`;
    this.style.height = `${11 * this.pitch}px`;
  }

  paintDots({ over }) {
    const on = this.#input.checked;
    const step = this.hasAttribute('disabled') ? 2 : 1;
    let box = 11;
    over.fillStyle = CLEAR;
    if (this.hasAttribute('switch')) {
      box = 19;
      over.fillRect(0, 0, box, 11);
      drawFrame(over, 0, 1, box, 9, step);
      over.fillStyle = INK;
      over.fillRect(on ? box - 9 : 2, 3, 7, 5); // the knob
      if (on) over.fillRect(2, 5, box - 12, 1); // a line from where it was
    } else {
      over.fillRect(0, 0, box, 11);
      drawFrame(over, 0, 1, 9, 9, step);
      over.fillStyle = INK;
      if (on) over.fillRect(2, 3, 5, 5);
    }
    if (this.#focused) over.fillRect(0, 10, box - (box === 11 ? 2 : 0), 1);
    drawLine(over, this.#text, box + 4, 1);
  }
}

// ---- showing state ---------------------------------------------------------------

/**
 * <dot-progress>: a bar. Attributes: value, max (default 100). With no value
 * it shows work going on, with a block that travels along it.
 */
export class DotProgress extends DotPart {
  static observedAttributes = ['value', 'max'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;height:calc(var(--dot,3px)*7);${SPACE_BELOW}}${HOST}</style>`;
  }

  get #share() {
    const value = number(this.getAttribute('value'), null);
    if (value === null) return null;
    const max = Math.max(1e-9, number(this.getAttribute('max'), 100));
    return Math.min(1, Math.max(0, value / max));
  }

  layout() {
    const share = this.#share;
    this.setAttribute('role', 'progressbar');
    if (share === null) this.removeAttribute('aria-valuenow');
    else this.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  }

  paintDots({ over, cols, rows, now }) {
    const share = this.#share;
    over.fillStyle = CLEAR;
    over.fillRect(0, 0, cols, rows);
    drawFrame(over, 0, 0, cols, rows);
    over.fillStyle = INK;
    const inner = cols - 4;
    if (share === null) {
      const width = Math.max(4, Math.round(inner / 5));
      const travel = inner - width;
      const phase = (now / 1400) % 2;
      over.fillRect(2 + travel * (phase < 1 ? phase : 2 - phase), 2, width, rows - 4);
    } else {
      over.fillRect(2, 2, Math.round(inner * share), rows - 4);
    }
  }

  get animated() {
    return this.#share === null;
  }
}

/**
 * <dot-details>: a heading that opens and closes what is under it.
 * Attributes: summary (the heading), open. The heading is a real button, so
 * it works from the keyboard and tells screen readers whether it is open.
 */
export class DotDetails extends DotPart {
  static observedAttributes = ['summary', 'open'];

  #button = null;
  #body = null;
  #focused = false;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;${SPACE_BELOW}}${HOST}` +
      'button{display:block;width:100%;height:calc(var(--dot,3px)*13);margin:0;padding:0;border:0;' +
      'opacity:0;cursor:pointer;font-size:1px}' +
      '.body{padding:calc(var(--dot,3px)*4) 0 0 calc(var(--dot,3px)*12)}.body[hidden]{display:none}' +
      '::slotted(:last-child){margin-bottom:0}</style>' +
      '<button type="button" aria-expanded="false"></button><div class="body" hidden><slot></slot></div>';
    this.#button = this.shadowRoot.querySelector('button');
    this.#body = this.shadowRoot.querySelector('.body');
    this.#button.addEventListener('click', () => {
      this.open = !this.open;
      this.dispatchEvent(new Event('toggle'));
    });
    for (const [type, value] of [['focus', true], ['blur', false]]) {
      this.#button.addEventListener(type, () => {
        this.#focused = value && this.#button.matches(':focus-visible');
        this.page?.invalidate();
      });
    }
  }

  attributeChangedCallback(name, before, after) {
    if (name === 'open') {
      this.#body.hidden = after === null;
      this.#button.setAttribute('aria-expanded', String(after !== null));
    } else {
      this.#button.textContent = after ?? '';
    }
    super.attributeChangedCallback();
  }

  get open() {
    return this.hasAttribute('open');
  }

  set open(value) {
    this.toggleAttribute('open', Boolean(value));
  }

  paintDots({ over, cols }) {
    const text = this.getAttribute('summary') ?? '';
    // A small arrow: pointing right when shut, down when open.
    over.fillStyle = INK;
    if (this.open) for (let i = 0; i < 4; i++) over.fillRect(i, 3 + i, 7 - i * 2, 1);
    else for (let i = 0; i < 4; i++) over.fillRect(1 + i, 2 + i, 1, 7 - i * 2);
    const width = drawLine(over, text.slice(0, Math.floor((cols - 12) / GLYPH_ADVANCE)), 12, 2);
    if (this.#focused) {
      over.fillStyle = INK;
      over.fillRect(12, 11, width, 1);
    }
  }
}

/**
 * <dot-chart>: a small chart. Attributes: values ("3,5,2,8"), labels
 * ("Mon,Tue,…"), type (bars or line), alt (said by screen readers), ratio.
 */
export class DotChart extends DotPart {
  static observedAttributes = ['values', 'labels', 'type', 'alt', 'ratio'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;aspect-ratio:5/2;${SPACE_BELOW}}${HOST}</style>`;
  }

  get #values() {
    return (this.getAttribute('values') ?? '')
      .split(',')
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isFinite(value));
  }

  get #labels() {
    const text = this.getAttribute('labels');
    return text ? text.split(',').map((label) => label.trim()) : [];
  }

  layout() {
    const ratio = this.getAttribute('ratio');
    if (ratio) this.style.aspectRatio = ratio.replace(':', '/');
    const values = this.#values;
    const labels = this.#labels;
    this.setAttribute('role', 'img');
    this.setAttribute(
      'aria-label',
      this.getAttribute('alt') ||
        `Chart: ${values.map((value, n) => (labels[n] ? `${labels[n]} ${value}` : value)).join(', ')}`,
    );
  }

  paintDots({ over, cols, rows }) {
    const values = this.#values;
    if (!values.length) return;
    const labels = this.#labels;
    const foot = labels.length ? LINE_HEIGHT + 2 : 0;
    const height = rows - foot - 1; // room above the baseline
    const top = Math.max(...values, 0);
    const bottom = Math.min(...values, 0);
    const span = top - bottom || 1;
    const y = (value) => Math.round((1 - (value - bottom) / span) * (height - 1));
    const slot = cols / values.length;

    over.fillStyle = INK;
    over.fillRect(0, y(0), cols, 1); // the baseline
    if (this.getAttribute('type') === 'line') {
      over.strokeStyle = INK;
      over.lineWidth = 1.4;
      over.lineJoin = 'round';
      over.beginPath();
      values.forEach((value, n) => {
        const x = (n + 0.5) * slot;
        if (n) over.lineTo(x, y(value) + 0.5);
        else over.moveTo(x, y(value) + 0.5);
      });
      over.stroke();
      values.forEach((value, n) => {
        over.fillRect(Math.round((n + 0.5) * slot) - 1, y(value) - 1, 3, 3);
      });
    } else {
      const width = Math.max(1, Math.floor(slot * 0.7));
      values.forEach((value, n) => {
        const x = Math.round(n * slot + (slot - width) / 2);
        const from = Math.min(y(value), y(0));
        over.fillRect(x, from, width, Math.abs(y(value) - y(0)) + 1);
      });
    }
    labels.slice(0, values.length).forEach((label, n) => {
      const room = Math.max(1, Math.floor(slot / GLYPH_ADVANCE));
      const text = label.slice(0, room);
      drawLine(over, text, Math.round((n + 0.5) * slot - lineWidth(text) / 2), rows - LINE_HEIGHT);
    });
  }
}

// ---- tables and tabs ---------------------------------------------------------------

/**
 * <dot-table>: a table. Put a real <table> inside it; a first row of <th>
 * cells is the heading. Columns of numbers line up on the right, and long
 * cells wrap when the table is too wide.
 */
export class DotTable extends DotPart {
  #source = textSource({ padding: 0, follow: false, backdrop: 'none', wrap: false });
  #watch = null;
  #cols = 0;
  #rows = 0;
  #rule = -1; // the row of dots under the heading

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;${SPACE_BELOW}}${HOST}${UNSEEN}</style>` +
      '<span class="unseen"><slot></slot></span>';
  }

  connectedCallback() {
    super.connectedCallback();
    this.#watch = watchContent(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
  }

  layout() {
    const pitch = this.pitch;
    const width = this.clientWidth;
    const table = this.querySelector('table');
    if (!width || !table) return;
    const cols = Math.floor(width / pitch);
    const grid = [...table.rows].map((row) => ({
      head: [...row.cells].length > 0 && [...row.cells].every((cell) => cell.localName === 'th'),
      cells: [...row.cells].map((cell) => printable(tidy(cell.textContent).replace(/\n+/g, ' '))),
    }));
    const count = Math.max(1, ...grid.map((row) => row.cells.length));
    const column = (n) => grid.map((row) => row.cells[n] ?? '');
    const natural = Array.from({ length: count }, (_, n) =>
      Math.max(1, ...column(n).map((text) => text.length)),
    );
    const numeric = Array.from({ length: count }, (_, n) => {
      const body = grid.filter((row) => !row.head).map((row) => row.cells[n] ?? '');
      return body.length > 0 && body.every((text) => /^[-+]?[\d.,]+\s?%?$/.test(text));
    });

    // Two characters between columns; narrow every column in step if needed.
    const room = Math.max(count, Math.floor((cols + 1) / GLYPH_ADVANCE) - 2 * (count - 1));
    const total = natural.reduce((sum, n) => sum + n, 0);
    const widths = natural.map((n) => (total <= room ? n : Math.max(3, Math.floor((n * room) / total))));

    const lines = [];
    this.#rule = -1;
    for (const row of grid) {
      const wrapped = widths.map((wide, n) => {
        const text = row.cells[n] ?? '';
        return wrapLines(text, wide).map(([start, end]) => text.slice(start, end));
      });
      const tall = Math.max(1, ...wrapped.map((cell) => cell.length));
      for (let line = 0; line < tall; line++) {
        lines.push(
          widths
            .map((wide, n) => {
              const text = (wrapped[n][line] ?? '').slice(0, wide);
              return numeric[n] ? text.padStart(wide) : text.padEnd(wide); // headings too
            })
            .join('  ')
            .trimEnd(),
        );
      }
      if (row.head) this.#rule = lines.length * LINE_ADVANCE - 1;
    }
    this.#cols = cols;
    this.#rows = Math.max(1, lines.length * LINE_ADVANCE - 1);
    this.#source.set({ text: lines.join('\n') });
    this.style.height = `${this.#rows * pitch}px`;
  }

  paintDots({ over, now, cols }) {
    if (!this.#cols) return;
    over.drawImage(
      this.#source.frame(now, { cols: this.#cols, rows: this.#rows, overlay: true }),
      0,
      0,
    );
    if (this.#rule >= 0) {
      over.fillStyle = INK;
      over.fillRect(0, this.#rule, cols, 1);
    }
  }
}

/** <dot-tab label="…">: one panel of a <dot-tabs>. */
export class DotTab extends HTMLElementBase {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block}${HOST}::slotted(:last-child){margin-bottom:0}</style><slot></slot>`;
  }

  connectedCallback() {
    this.setAttribute('role', 'tabpanel');
  }
}

/**
 * <dot-tabs>: a strip of tabs over its <dot-tab> children, one shown at a
 * time. Attributes: selected (which one, from 0). The tabs are real buttons:
 * the arrow keys move between them. It sends `change` when the tab changes.
 */
export class DotTabs extends DotPart {
  static observedAttributes = ['selected'];

  #watch = null;
  #boxes = []; // { x, width, label } for each tab
  #focus = -1;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;${SPACE_BELOW}}${HOST}` +
      '.strip{position:relative;height:calc(var(--dot,3px)*14)}' +
      '.strip button{position:absolute;top:0;height:100%;margin:0;padding:0;border:0;opacity:0;cursor:pointer}' +
      '.panels{padding-top:calc(var(--dot,3px)*6)}</style>' +
      '<div class="strip" role="tablist"></div><div class="panels"><slot></slot></div>';
    const strip = this.shadowRoot.querySelector('.strip');
    strip.addEventListener('click', (event) => {
      const tab = event.target.closest('button');
      if (tab) this.select(Number(tab.dataset.index));
    });
    strip.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const count = this.tabs.length;
      this.select((this.selected + step + count) % count);
      strip.children[this.selected]?.focus();
    });
    strip.addEventListener('focusin', (event) => {
      this.#focus = event.target.matches(':focus-visible') ? Number(event.target.dataset.index) : -1;
      this.page?.invalidate();
    });
    strip.addEventListener('focusout', () => {
      this.#focus = -1;
      this.page?.invalidate();
    });
  }

  connectedCallback() {
    super.connectedCallback();
    this.#watch = new MutationObserver(() => this.refresh());
    this.#watch.observe(this, { childList: true, attributes: true, attributeFilter: ['label'], subtree: true });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
  }

  /** The <dot-tab> children. */
  get tabs() {
    return [...this.children].filter((child) => child.localName === 'dot-tab');
  }

  /** Which tab is showing, from 0. */
  get selected() {
    const last = Math.max(0, this.tabs.length - 1);
    return Math.min(last, Math.max(0, Math.round(number(this.getAttribute('selected'), 0))));
  }

  /** Show a tab. */
  select(index) {
    if (index === this.selected || !(index >= 0 && index < this.tabs.length)) return;
    this.setAttribute('selected', String(index));
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }

  layout() {
    const pitch = this.pitch;
    const strip = this.shadowRoot.querySelector('.strip');
    const tabs = this.tabs;
    const selected = this.selected;
    let x = 0;
    this.#boxes = tabs.map((tab, index) => {
      const label = tab.getAttribute('label') || `Tab ${index + 1}`;
      const box = { x, width: lineWidth(label) + 8, label };
      x += box.width + 2;
      if (tab.hidden !== (index !== selected)) tab.hidden = index !== selected;
      return box;
    });
    while (strip.children.length > tabs.length) strip.lastChild.remove();
    this.#boxes.forEach((box, index) => {
      const button = strip.children[index] ?? strip.appendChild(document.createElement('button'));
      button.type = 'button';
      button.dataset.index = index;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(index === selected));
      button.tabIndex = index === selected ? 0 : -1;
      if (button.textContent !== box.label) button.textContent = box.label;
      button.style.left = `${box.x * pitch}px`;
      button.style.width = `${box.width * pitch}px`;
    });
  }

  paintDots({ over, cols }) {
    const selected = this.selected;
    over.fillStyle = INK;
    over.fillRect(0, 13, cols, 1); // the line the tabs stand on
    this.#boxes.forEach((box, index) => {
      if (index === selected) {
        drawInverse(over, box.label, box.x, 0, box.width, 13, 4, 3);
        over.clearRect(box.x, 0, 1, 1);
        over.clearRect(box.x + box.width - 1, 0, 1, 1);
      } else {
        drawFrame(over, box.x, 0, box.width, 14, index === this.#focus ? 2 : 1);
        over.clearRect(box.x, 0, 1, 1);
        over.clearRect(box.x + box.width - 1, 0, 1, 1);
        drawLine(over, box.label, box.x + 4, 3);
      }
    });
  }
}

// ---- more form fields ---------------------------------------------------------------

/**
 * The base of the fields below: a label above, a real control underneath,
 * a place in forms under `name`, and a `change` event.
 */
export class DotField extends DotPart {
  static formAssociated = true;

  focused = false;
  #internals = null;

  constructor() {
    super();
    try {
      this.#internals = this.attachInternals();
    } catch {
      // no form association in this browser: the field still works alone
    }
  }

  /** Follow a real control inside: its value, its focus and its changes. */
  adopt(control) {
    control.addEventListener('input', () => this.sync());
    control.addEventListener('change', () => {
      this.sync();
      this.dispatchEvent(new Event('change', { bubbles: true })); // it does not leave a shadow root alone
    });
    for (const type of ['keyup', 'pointerup', 'select']) {
      control.addEventListener(type, () => this.page?.invalidate());
    }
    control.addEventListener('focus', () => {
      this.focused = true;
      this.page?.invalidate();
    });
    control.addEventListener('blur', () => {
      this.focused = false;
      this.page?.invalidate();
    });
  }

  /** Tell the form the value, and draw again. */
  sync() {
    this.#internals?.setFormValue(this.value ?? '');
    this.page?.invalidate();
  }

  get name() {
    return this.getAttribute('name') ?? '';
  }

  get label() {
    return this.getAttribute('label') ?? '';
  }

  /** Rows of dots the label takes, with its gap. */
  get labelRows() {
    return this.label ? LABEL_ROWS : 0;
  }
}

const FIELD_STYLE =
  `:host{display:block;position:relative;max-width:calc(var(--dot,3px)*160);${SPACE_BELOW}}${HOST}`;

/**
 * <dot-select>: a choice from a list that drops down. Put <option> elements
 * inside. Attributes: name, label, value, disabled. It opens the browser's
 * own list, which on a phone is the usual wheel or sheet.
 */
export class DotSelect extends DotField {
  static observedAttributes = ['name', 'label', 'value', 'disabled'];

  #select = document.createElement('select');
  #watch = null;

  constructor() {
    super();
    this.attachShadow({ mode: 'open', delegatesFocus: true }).innerHTML =
      `<style>${FIELD_STYLE}select{position:absolute;left:0;bottom:0;width:100%;margin:0;` +
      `height:calc(var(--dot,3px)*${FIELD_ROWS});opacity:0;font-size:16px;cursor:pointer}</style>`;
    this.shadowRoot.append(this.#select);
    this.adopt(this.#select);
  }

  connectedCallback() {
    this.#options();
    super.connectedCallback();
    this.#watch = new MutationObserver(() => {
      this.#options();
      this.refresh();
    });
    this.#watch.observe(this, { childList: true, characterData: true, subtree: true });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
  }

  attributeChangedCallback(name, before, after) {
    if (name === 'value') this.#select.value = after ?? '';
    else if (name === 'disabled') this.#select.disabled = after !== null;
    else if (name === 'label') this.#select.setAttribute('aria-label', after ?? '');
    this.sync();
    super.attributeChangedCallback();
  }

  /** Copy the <option> elements given into the real select. */
  #options() {
    const chosen = this.#select.options.length ? this.#select.value : this.getAttribute('value');
    this.#select.replaceChildren(
      ...[...this.querySelectorAll('option')].map((option) => option.cloneNode(true)),
    );
    if (chosen !== null && [...this.#select.options].some((option) => option.value === chosen)) {
      this.#select.value = chosen;
    }
    this.sync();
  }

  get value() {
    return this.#select.value;
  }

  set value(value) {
    this.#select.value = value;
    this.sync();
  }

  /** The real <select> inside. */
  get control() {
    return this.#select;
  }

  layout() {
    this.style.height = `${(FIELD_ROWS + this.labelRows) * this.pitch}px`;
  }

  paintDots({ over, cols, rows }) {
    const top = rows - FIELD_ROWS;
    if (this.label) drawLine(over, this.label, 0, 0);
    over.fillStyle = CLEAR;
    over.fillRect(0, top, cols, FIELD_ROWS);
    drawFrame(over, 0, top, cols, FIELD_ROWS, this.hasAttribute('disabled') ? 2 : 1);
    over.fillStyle = INK;
    if (this.focused) over.fillRect(1, top + FIELD_ROWS - 2, cols - 2, 1);
    for (let i = 0; i < 4; i++) over.fillRect(cols - 12 + i, top + 6 + i, 7 - i * 2, 1); // the arrow
    const shown = this.#select.selectedOptions[0]?.textContent ?? '';
    const room = Math.max(1, Math.floor((cols - 20) / GLYPH_ADVANCE));
    drawLine(over, printable(tidy(shown)).slice(0, room), 4, top + 4);
  }
}

/**
 * <dot-radio>: one choice from a few, all shown. Put <option> elements
 * inside. Attributes: name, label, value, disabled. The arrow keys move
 * between the choices.
 */
export class DotRadio extends DotField {
  static observedAttributes = ['name', 'label', 'value', 'disabled'];

  #watch = null;
  #choices = []; // { value, text, input }
  #group = `dot-radio-${Math.random().toString(36).slice(2)}`;

  constructor() {
    super();
    this.attachShadow({ mode: 'open', delegatesFocus: true }).innerHTML =
      `<style>${FIELD_STYLE}fieldset{position:absolute;inset:0;margin:0;padding:0;border:0;min-width:0}` +
      'label{position:absolute;left:0;width:100%;height:calc(var(--dot,3px)*11);cursor:pointer}' +
      `input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}${UNSEEN}</style>` +
      '<fieldset><legend class="unseen"></legend></fieldset>';
  }

  connectedCallback() {
    this.#options();
    super.connectedCallback();
    this.#watch = new MutationObserver(() => {
      this.#options();
      this.refresh();
    });
    this.#watch.observe(this, { childList: true, characterData: true, subtree: true });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
  }

  attributeChangedCallback(name, before, after) {
    if (name === 'value') this.value = after ?? '';
    else if (name === 'disabled') for (const choice of this.#choices) choice.input.disabled = after !== null;
    else if (name === 'label') this.shadowRoot.querySelector('legend').textContent = after ?? '';
    super.attributeChangedCallback();
  }

  /** Make a real radio button for each <option> given. */
  #options() {
    const fieldset = this.shadowRoot.querySelector('fieldset');
    const chosen = this.#choices.length ? this.value : this.getAttribute('value');
    for (const choice of this.#choices) choice.input.closest('label').remove();
    this.#choices = [...this.querySelectorAll('option')].map((option, index) => {
      const text = tidy(option.textContent);
      const value = option.hasAttribute('value') ? option.value : text;
      const input = Object.assign(document.createElement('input'), {
        type: 'radio',
        name: this.#group,
        value,
        checked: chosen !== null ? value === chosen : option.hasAttribute('selected'),
        disabled: this.hasAttribute('disabled'),
      });
      const label = document.createElement('label');
      label.style.top = `calc(var(--dot,3px)*${this.labelRows + index * 11})`;
      label.append(input, Object.assign(document.createElement('span'), { className: 'unseen', textContent: text }));
      fieldset.append(label);
      this.adopt(input);
      return { value, text, input };
    });
    this.sync();
  }

  get value() {
    return this.#choices.find((choice) => choice.input.checked)?.value ?? '';
  }

  set value(value) {
    for (const choice of this.#choices) choice.input.checked = choice.value === value;
    this.sync();
  }

  layout() {
    const rows = this.labelRows + Math.max(1, this.#choices.length) * 11;
    this.#choices.forEach((choice, index) => {
      choice.input.closest('label').style.top = `calc(var(--dot,3px)*${this.labelRows + index * 11})`;
    });
    this.style.height = `${rows * this.pitch}px`;
  }

  paintDots({ over }) {
    if (this.label) drawLine(over, this.label, 0, 0);
    const active = this.shadowRoot.activeElement;
    this.#choices.forEach((choice, index) => {
      const y = this.labelRows + index * 11;
      over.fillStyle = CLEAR;
      over.fillRect(0, y, 9, 9);
      over.strokeStyle = INK;
      over.lineWidth = 1;
      over.beginPath();
      over.arc(4.5, y + 4.5, 3.5, 0, Math.PI * 2);
      over.stroke();
      over.fillStyle = INK;
      if (choice.input.checked) over.fillRect(3, y + 3, 3, 3);
      const width = drawLine(over, choice.text, 13, y + 1);
      if (this.focused && active === choice.input && active.matches(':focus-visible')) {
        over.fillStyle = INK;
        over.fillRect(13, y + 10, width, 1);
      }
    });
  }
}

/**
 * <dot-slider>: a number picked by sliding. Attributes: name, label, min,
 * max, step, value, disabled. Inside is a real range input, so dragging and
 * the arrow keys work.
 */
export class DotSlider extends DotField {
  static observedAttributes = ['name', 'label', 'min', 'max', 'step', 'value', 'disabled'];

  #input = Object.assign(document.createElement('input'), { type: 'range' });

  constructor() {
    super();
    this.attachShadow({ mode: 'open', delegatesFocus: true }).innerHTML =
      `<style>${FIELD_STYLE}input{position:absolute;left:0;bottom:0;width:100%;margin:0;` +
      'height:calc(var(--dot,3px)*11);opacity:0;cursor:pointer}</style>';
    this.shadowRoot.append(this.#input);
    this.adopt(this.#input);
  }

  attributeChangedCallback(name, before, after) {
    const input = this.#input;
    if (name === 'disabled') input.disabled = after !== null;
    else if (name === 'label') input.setAttribute('aria-label', after ?? '');
    else if (name !== 'name') {
      if (after === null) input.removeAttribute(name);
      else input.setAttribute(name, after);
      if (name === 'value') input.value = after ?? '';
    }
    this.sync();
    super.attributeChangedCallback();
  }

  get value() {
    return this.#input.value;
  }

  set value(value) {
    this.#input.value = value;
    this.sync();
  }

  /** The real range input inside. */
  get control() {
    return this.#input;
  }

  layout() {
    this.style.height = `${(LABEL_ROWS + 11) * this.pitch}px`;
  }

  paintDots({ over, cols }) {
    const input = this.#input;
    const min = number(input.min, 0);
    const max = number(input.max, 100);
    const share = max > min ? (Number(input.value) - min) / (max - min) : 0;
    drawLine(over, this.label, 0, 0);
    const value = String(input.value);
    drawLine(over, value, cols - lineWidth(value), 0);

    const top = LABEL_ROWS;
    const step = this.hasAttribute('disabled') ? 2 : 1;
    const knob = Math.round((cols - 5) * Math.min(1, Math.max(0, share)));
    over.fillStyle = INK;
    for (let x = 0; x < cols; x += step) over.fillRect(x, top + 5, 1, 1); // the track
    over.fillRect(0, top + 4, knob, 3); // filled up to the knob
    over.fillStyle = CLEAR;
    over.fillRect(knob - 1, top, 7, 11);
    over.fillStyle = INK;
    over.fillRect(knob, top + 1, 5, 9);
    if (this.focused) {
      over.fillStyle = CLEAR;
      over.fillRect(knob + 1, top + 2, 3, 7); // a hollow knob has the keyboard
      over.fillStyle = INK;
      over.fillRect(knob + 2, top + 4, 1, 3);
    }
  }
}

/**
 * <dot-textarea>: a text field of several lines. Attributes: name, label,
 * value, placeholder, rows (lines shown, default 4), required, disabled.
 */
export class DotTextarea extends DotField {
  static observedAttributes = ['name', 'label', 'value', 'placeholder', 'rows', 'required', 'disabled'];

  #area = document.createElement('textarea');

  constructor() {
    super();
    this.attachShadow({ mode: 'open', delegatesFocus: true }).innerHTML =
      `<style>${FIELD_STYLE}textarea{position:absolute;left:0;bottom:0;width:100%;box-sizing:border-box;` +
      'margin:0;padding:0;border:0;resize:none;opacity:0;font-size:16px}</style>';
    this.shadowRoot.append(this.#area);
    this.adopt(this.#area);
  }

  attributeChangedCallback(name, before, after) {
    const area = this.#area;
    if (name === 'value') area.value = after ?? '';
    else if (name === 'label') area.setAttribute('aria-label', after ?? '');
    else if (name === 'required' || name === 'disabled') area[name] = after !== null;
    else if (name === 'placeholder') area.placeholder = after ?? '';
    this.sync();
    super.attributeChangedCallback();
  }

  get value() {
    return this.#area.value;
  }

  set value(value) {
    this.#area.value = value ?? '';
    this.sync();
  }

  /** The real <textarea> inside. */
  get control() {
    return this.#area;
  }

  get #lines() {
    return Math.max(2, Math.round(number(this.getAttribute('rows'), 4)));
  }

  layout() {
    const box = this.#lines * LINE_ADVANCE + 5;
    this.#area.style.height = `${box * this.pitch}px`;
    this.style.height = `${(box + this.labelRows) * this.pitch}px`;
  }

  paintDots({ over, cols, rows, now }) {
    const shown = this.#lines;
    const top = this.labelRows;
    const box = rows - top;
    if (this.label) drawLine(over, this.label, 0, 0);
    over.fillStyle = CLEAR;
    over.fillRect(0, top, cols, box);
    drawFrame(over, 0, top, cols, box, this.hasAttribute('disabled') ? 2 : 1);
    over.fillStyle = INK;
    if (this.focused) over.fillRect(1, top + box - 2, cols - 2, 1);

    const area = this.#area;
    const text = printable(area.value);
    const perLine = Math.max(1, Math.floor((cols - 8 + 1) / GLYPH_ADVANCE));
    if (!text && !this.focused) {
      const hint = printable(area.placeholder);
      wrapLines(hint, perLine)
        .slice(0, shown)
        .forEach(([start, end], n) => {
          drawLine(over, hint.slice(start, end), 4, top + 4 + n * LINE_ADVANCE, 1, 0.3);
        });
      return;
    }
    const lines = wrapLines(text, perLine);
    // The caret, counted in printable characters, and the line it is on.
    const caret = printable(area.value.slice(0, area.selectionEnd ?? area.value.length)).length;
    let at = 0;
    while (at < lines.length - 1 && lines[at + 1][0] <= caret) at++;
    const first = this.focused ? Math.max(0, at - shown + 1) : 0;
    lines.slice(first, first + shown).forEach(([start, end], n) => {
      drawLine(over, text.slice(start, end), 4, top + 4 + n * LINE_ADVANCE);
    });
    if (this.focused && Math.floor(now / 500) % 2 === 0) {
      const column = Math.min(caret - lines[at][0], perLine);
      over.fillStyle = INK;
      over.fillRect(4 + column * GLYPH_ADVANCE, top + 4 + (at - first) * LINE_ADVANCE, 5, 7);
    }
  }

  get animated() {
    return this.focused; // the caret blinks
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
    ['dot-row', DotRow],
    ['dot-spacer', DotSpacer],
    ['dot-backdrop', DotBackdrop],
    ['dot-quote', DotQuote],
    ['dot-list', DotList],
    ['dot-badge', DotBadge],
    ['dot-input', DotInput],
    ['dot-check', DotCheck],
    ['dot-progress', DotProgress],
    ['dot-details', DotDetails],
    ['dot-chart', DotChart],
    ['dot-table', DotTable],
    ['dot-tab', DotTab],
    ['dot-tabs', DotTabs],
    ['dot-select', DotSelect],
    ['dot-radio', DotRadio],
    ['dot-slider', DotSlider],
    ['dot-textarea', DotTextarea],
  ]) {
    if (!customElements.get(name)) customElements.define(name, element);
  }
}
