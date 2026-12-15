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
      '.content{max-width:var(--dot-width,960px);margin:0 auto}[hidden]{display:none!important}' +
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
    for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout']) {
      this.addEventListener(type, (event) => this.#tipFor(event));
    }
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

  /** Work out again what is drawn over what, as when a dialog opens. */
  reorder() {
    this.#ordered = null;
    this.invalidate();
  }

  /** Show a short message at the foot of the window. */
  toast(text, { time = 4000 } = {}) {
    const toast = document.createElement('dot-toast');
    toast.textContent = text;
    toast.setAttribute('time', String(time));
    this.shadowRoot.append(toast);
    return toast;
  }

  /** Show the tip of whatever the pointer or the keyboard is on. */
  #tipFor(event) {
    const target = event.type.endsWith('out') ? null : event.target.closest?.('[tip]');
    const tip = this.shadowRoot.querySelector('dot-tooltip');
    if (!target || !target.getAttribute('tip')) {
      if (tip && !tip.hidden) {
        tip.hidden = true;
        this.invalidate();
      }
      return;
    }
    const text = target.getAttribute('tip');
    if (!target.hasAttribute('aria-description')) target.setAttribute('aria-description', text);
    (tip ?? this.shadowRoot.appendChild(document.createElement('dot-tooltip'))).point(target, text);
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
    if (!this.#ordered) {
      // Lower layers first (the page, then dialogs, toasts, tips), and
      // within a layer the order of the page.
      const layers = new Map([...this.#parts].map((part) => [part, layerOf(part)]));
      this.#ordered = [...this.#parts].sort(
        (a, b) => layers.get(a) - layers.get(b) || (comesBefore(a, b) ? -1 : 1),
      );
    }

    let moving = false;
    for (const part of this.#ordered) {
      const box = part.dotBox ? part.dotBox() : part.getBoundingClientRect();
      if (!box || !box.width || !box.height) continue;
      if (box.bottom < 0 || box.top > viewHeight || box.right < 0 || box.left > viewWidth) continue;
      const col = Math.round((box.left + scrollX) / pitch) - firstCol;
      const row = Math.round((box.top + scrollY) / pitch) - firstRow;
      // Where another box (something inside the part) is, in the part's dots.
      const place = (inner) => ({
        x: Math.round((inner.left + scrollX) / pitch) - firstCol - col,
        y: Math.round((inner.top + scrollY) / pitch) - firstRow - row,
        cols: Math.max(1, Math.round(inner.width / pitch)),
        rows: Math.max(1, Math.round(inner.height / pitch)),
      });
      const width = Math.max(1, Math.round(box.width / pitch));
      const height = Math.max(1, Math.round(box.height / pitch));
      for (const layer of [base, over]) {
        layer.save();
        layer.translate(col, row);
        layer.beginPath();
        layer.rect(0, 0, width, height);
        layer.clip();
      }
      part.paintDots({ base, over, cols: width, rows: height, now, pitch, place });
      base.restore();
      over.restore();
      if (part.animated) moving = true;
    }
    screen.render(now);
    if (moving || settling) this.invalidate();
  }
}

// ---- the base of every component -------------------------------------------

/** The <dot-page> an element is in, looking out through any shadow roots. */
function findPage(element) {
  for (let node = element; node; node = node.getRootNode().host) {
    const page = node.closest?.('dot-page');
    if (page) return page;
  }
  return null;
}

/** The chain from a node out through the shadow hosts that hold it. */
function hosts(node) {
  const chain = [node];
  for (let host = node.getRootNode().host; host; host = host.getRootNode().host) chain.push(host);
  return chain;
}

/** Whether a comes before b in the page as it is seen, shadow roots and all. */
function comesBefore(a, b) {
  const chainA = hosts(a);
  const chainB = hosts(b);
  for (const x of chainA) {
    for (const y of chainB) {
      if (x.getRootNode() !== y.getRootNode()) continue;
      if (x === y) return chainA[0] === x; // a holds b in its shadow root
      return Boolean(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING);
    }
  }
  return false;
}

/** The layer a part is drawn on: its own, or that of what it is inside. */
function layerOf(part) {
  for (let node = part; node && node.localName !== 'dot-page'; ) {
    const layer = node.dotLayer;
    if (layer) return layer;
    node = node.assignedSlot ?? node.parentNode ?? node.host;
    if (node instanceof ShadowRoot) node = node.host;
  }
  return 0;
}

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
    this.page = findPage(this);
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
    const between = this.separator; // put between the elements directly inside
    const walk = (node, top = false) => {
      let first = true;
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          raw += between && top ? '' : child.data;
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        if (between && top) {
          if (!first) raw += between;
          first = false;
        }
        if (child.localName === 'a') {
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
    walk(this, true);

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
    const pad = this.pad;
    const cols = Math.max(GLYPH_ADVANCE, Math.floor(width / pitch) - pad.left - pad.right);
    const { text, links, marks } = this.#read();
    const words = text.split(/\s+/);
    // A line should hold the longest word, and eleven characters if the text
    // has that many.
    const longest = Math.max(
      Math.min(12, Math.max(1, ...words.map((word) => word.length))),
      Math.min(11, text.length),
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
    this.style.height = `${(this.#rows + pad.top + pad.bottom) * pitch}px`;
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
      const pad = this.pad;
      let x = pad.left;
      if (align === 'center') x += Math.floor((this.#cols - lineWide) / 2);
      else if (align === 'right') x += this.#cols - lineWide;
      pieces.push({
        x: x + (from - start) * advance,
        y: pad.top + line * LINE_ADVANCE * scale,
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
    over.drawImage(picture, this.pad.left, this.pad.top);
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

  /** Text put between the elements directly inside, as in a breadcrumb. */
  get separator() {
    return '';
  }

  /** Dots left clear on each side of the words. */
  get pad() {
    return { left: this.inset, right: 0, top: 0, bottom: 0 };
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
 * disabled, icon (one of the icons, before the label or alone), label (said by
 * screen readers, for a button that is only an icon). It is a real <button> or <a>, so clicks, the keyboard and screen
 * readers work as usual.
 */
export class DotButton extends DotPart {
  static observedAttributes = ['href', 'target', 'scale', 'current', 'disabled', 'icon', 'label'];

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
    const length = printable(text).length;
    const textCols = Math.max(0, length * GLYPH_ADVANCE * scale - scale);
    const textRows = LINE_HEIGHT * scale;
    const padX = 4 * scale;
    const padY = 3 * scale;
    // An icon sits before the words, or alone if there are none.
    const icon = icons[this.getAttribute('icon')] ? ICON * scale : 0;
    const gap = icon && textCols ? 3 * scale : 0;
    this.#box = {
      cols: icon + gap + textCols + padX * 2 + 2,
      rows: 7 * scale + padY * 2 + 2,
      textCols,
      textRows,
      padX: padX + icon + gap,
      padY,
      icon: icon ? { x: 1 + padX, y: 1 + padY, scale } : null,
    };
    const spoken = this.getAttribute('label');
    if (spoken) this.#control?.setAttribute('aria-label', spoken);
    else this.#control?.removeAttribute('aria-label');
    this.#label.set({ text, scale, wrap: false });
    this.style.width = `${this.#box.cols * pitch}px`;
    this.style.height = `${this.#box.rows * pitch}px`;
  }

  paintDots({ over, now }) {
    const { cols, rows, textCols, textRows, padX, padY, icon } = this.#box;
    if (!cols) return;
    const label = this.#label.frame(now, { cols: Math.max(1, textCols), rows: textRows, overlay: true });
    const name = this.getAttribute('icon');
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
      if (textCols) g.drawImage(label, 1 + padX, 1 + padY);
      if (icon) drawIcon(g, name, icon.x, icon.y, icon.scale);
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
      if (textCols) over.drawImage(label, 1 + padX, 1 + padY);
      if (icon) drawIcon(over, name, icon.x, icon.y, icon.scale);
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
      '::slotted(dot-button),::slotted(dot-badge),::slotted(dot-icon),::slotted(dot-avatar),::slotted(dot-menu)' +
      '{flex:0 0 auto;margin:0}</style><slot></slot>';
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

// ---- icons -----------------------------------------------------------------------

/**
 * The icons, each seven dots square. Add your own: a list of seven strings of
 * seven characters, where anything but "." is a dot.
 */
// prettier-ignore
export const icons = {
  'arrow-right':   ['...#...', '....#..', '.....#.', '#######', '.....#.', '....#..', '...#...'],
  'arrow-left':    ['...#...', '..#....', '.#.....', '#######', '.#.....', '..#....', '...#...'],
  'arrow-up':      ['...#...', '..###..', '.#.#.#.', '#..#..#', '...#...', '...#...', '...#...'],
  'arrow-down':    ['...#...', '...#...', '...#...', '#..#..#', '.#.#.#.', '..###..', '...#...'],
  'chevron-right': ['..#....', '...#...', '....#..', '.....#.', '....#..', '...#...', '..#....'],
  'chevron-left':  ['....#..', '...#...', '..#....', '.#.....', '..#....', '...#...', '....#..'],
  'chevron-down':  ['.......', '.......', '#.....#', '.#...#.', '..#.#..', '...#...', '.......'],
  'chevron-up':    ['.......', '...#...', '..#.#..', '.#...#.', '#.....#', '.......', '.......'],
  check:           ['.......', '......#', '.....#.', '#...#..', '.#.#...', '..#....', '.......'],
  cross:           ['#.....#', '.#...#.', '..#.#..', '...#...', '..#.#..', '.#...#.', '#.....#'],
  plus:            ['...#...', '...#...', '...#...', '#######', '...#...', '...#...', '...#...'],
  minus:           ['.......', '.......', '.......', '#######', '.......', '.......', '.......'],
  menu:            ['.......', '#######', '.......', '#######', '.......', '#######', '.......'],
  search:          ['.###...', '#...#..', '#...#..', '#...#..', '.###...', '....##.', '.....##'],
  heart:           ['.##.##.', '#######', '#######', '#######', '.#####.', '..###..', '...#...'],
  star:            ['...#...', '...#...', '#######', '.#####.', '..###..', '.##.##.', '#.....#'],
  home:            ['...#...', '..###..', '.#####.', '#######', '.#...#.', '.#.#.#.', '.#.#.#.'],
  user:            ['..###..', '..###..', '..###..', '.......', '.#####.', '#######', '#######'],
  mail:            ['.......', '#######', '##...##', '#.#.#.#', '#..#..#', '#.....#', '#######'],
  info:            ['.#####.', '#..#..#', '#.....#', '#..#..#', '#..#..#', '#..#..#', '.#####.'],
  warning:         ['...#...', '..#.#..', '.#.#.#.', '.#.#.#.', '#.....#', '#..#..#', '#######'],
  play:            ['.#.....', '.##....', '.###...', '.####..', '.###...', '.##....', '.#.....'],
  pause:           ['.##.##.', '.##.##.', '.##.##.', '.##.##.', '.##.##.', '.##.##.', '.##.##.'],
  external:        ['..#####', '.....##', '....#.#', '#..#..#', '#.#....', '#.....#', '#####..'],
  download:        ['...#...', '...#...', '#..#..#', '.#.#.#.', '..###..', '...#...', '#######'],
  clock:           ['.#####.', '#..#..#', '#..#..#', '#..##.#', '#.....#', '#.....#', '.#####.'],
};

const ICON = 7;

/** Fill an icon's dots with the layer's own fill, at x, y. */
function drawIcon(layer, name, x, y, scale = 1) {
  const rows = icons[name];
  if (!rows) return false;
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (row[c] !== '.') layer.fillRect(x + c * scale, y + r * scale, scale, scale);
    }
  });
  return true;
}

/**
 * <dot-icon name="heart">: a small picture, seven dots square.
 * Attributes: name, scale, label (said by screen readers; leave it out for
 * an icon that only decorates).
 */
export class DotIcon extends DotPart {
  static observedAttributes = ['name', 'scale', 'label'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:inline-block;vertical-align:top;margin:0 calc(var(--dot,3px)*3) 0 0}${HOST}</style>`;
  }

  get #scale() {
    return Math.max(1, Math.round(number(this.getAttribute('scale'), 1)));
  }

  layout() {
    const side = `${ICON * this.#scale * this.pitch}px`;
    this.style.width = side;
    this.style.height = side;
    const label = this.getAttribute('label');
    if (label) {
      this.setAttribute('role', 'img');
      this.setAttribute('aria-label', label);
      this.removeAttribute('aria-hidden');
    } else {
      this.setAttribute('aria-hidden', 'true');
    }
  }

  paintDots({ over }) {
    over.fillStyle = INK;
    drawIcon(over, this.getAttribute('name'), 0, 0, this.#scale);
  }
}

// ---- notices -----------------------------------------------------------------------

/**
 * <dot-alert>: a notice, with an icon beside its text.
 * Attributes: kind (info, warning or ok), and those of <dot-text>.
 */
export class DotAlert extends DotText {
  static observedAttributes = [...DotText.observedAttributes, 'kind'];

  connectedCallback() {
    this.setAttribute('role', this.getAttribute('kind') === 'warning' ? 'alert' : 'status');
    super.connectedCallback();
  }

  get pad() {
    return { left: 11, right: 0, top: 0, bottom: 0 };
  }

  paintDots(area) {
    super.paintDots(area);
    const icon = { warning: 'warning', ok: 'check' }[this.getAttribute('kind')] ?? 'info';
    area.over.fillStyle = INK;
    drawIcon(area.over, icon, 0, 0);
  }
}

/** A box of text that floats over the page: the base of toasts and tips. */
class DotFloat extends DotText {
  get pad() {
    return { left: 5, right: 5, top: 4, bottom: 4 };
  }

  paintDots(area) {
    const { over, cols, rows } = area;
    over.fillStyle = CLEAR;
    over.fillRect(0, 0, cols, rows);
    drawFrame(over, 0, 0, cols, rows);
    for (const [x, y] of [[0, 0], [cols - 1, 0], [0, rows - 1], [cols - 1, rows - 1]]) {
      over.clearRect(x, y, 1, 1);
    }
    super.paintDots(area);
  }
}

/**
 * <dot-toast>: a short message at the foot of the window that goes away by
 * itself. Attributes: time (milliseconds, default 4000; 0 to stay).
 * `page.toast('Saved')` makes one.
 */
export class DotToast extends DotFloat {
  #timer = 0;

  constructor() {
    super();
    const style = document.createElement('style');
    style.textContent =
      ':host{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(var(--dot,3px)*10);margin:0;' +
      'width:min(calc(var(--dot,3px)*150),calc(100vw - var(--dot,3px)*16));pointer-events:none}';
    this.shadowRoot.append(style);
  }

  get dotLayer() {
    return 2;
  }

  connectedCallback() {
    this.setAttribute('role', 'status');
    if (!this.hasAttribute('align')) this.setAttribute('align', 'center');
    super.connectedCallback();
    const time = number(this.getAttribute('time'), 4000);
    if (time > 0) this.#timer = setTimeout(() => this.remove(), time);
  }

  disconnectedCallback() {
    clearTimeout(this.#timer);
    super.disconnectedCallback();
  }
}

/** The tip the page shows for an element with a `tip` attribute. */
export class DotTooltip extends DotFloat {
  constructor() {
    super();
    const style = document.createElement('style');
    style.textContent = ':host{position:fixed;left:0;top:0;margin:0;pointer-events:none}';
    this.shadowRoot.append(style);
  }

  get dotLayer() {
    return 3;
  }

  /** Show `text` beside `target`: above it if there is room, else below. */
  point(target, text) {
    const pitch = this.pitch;
    const box = target.getBoundingClientRect();
    const view = document.documentElement.clientWidth;
    const chars = Math.min(printable(text).length, 36);
    const width = Math.min((chars * GLYPH_ADVANCE + 10) * pitch, view - 8 * pitch);
    this.style.width = `${width}px`;
    this.textContent = text;
    this.hidden = false;
    this.layout();
    const height = this.getBoundingClientRect().height;
    const left = Math.min(view - width - 4 * pitch, Math.max(4 * pitch, box.left + box.width / 2 - width / 2));
    const above = box.top - height - 3 * pitch;
    this.style.left = `${left}px`;
    this.style.top = `${above > 0 ? above : box.bottom + 3 * pitch}px`;
    this.page?.invalidate();
  }
}

// ---- page furniture ----------------------------------------------------------------

/**
 * <dot-header>: the bar at the top of a site. Attributes: heading (the
 * site's name), href (where the name links to). Put the links inside it, as
 * <dot-button>s. On a narrow screen they fold away behind a menu button.
 */
export class DotHeader extends DotPart {
  static observedAttributes = ['heading', 'href', 'open'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;margin:0 0 calc(var(--dot,3px)*10)}${HOST}` +
      '.bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;' +
      'gap:calc(var(--dot,3px)*5) calc(var(--dot,3px)*8);min-height:calc(var(--dot,3px)*20)}' +
      '.name{flex:none;display:block;height:calc(var(--dot,3px)*18);overflow:hidden;color:transparent;font-size:1px}' +
      '.links{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:calc(var(--dot,3px)*4)}' +
      '::slotted(*){margin:0!important}' +
      '.toggle{display:none;flex:none;width:calc(var(--dot,3px)*15);height:calc(var(--dot,3px)*15);' +
      'margin:0;padding:0;border:0;opacity:0;cursor:pointer}' +
      ':host([compact]) .toggle{display:block}' +
      ':host([compact]) .links{display:none;order:3;flex-basis:100%;flex-direction:column;align-items:flex-start}' +
      ':host([compact][open]) .links{display:flex}' +
      '.foot{height:calc(var(--dot,3px)*6)}</style>' +
      '<header><div class="bar"><a class="name"></a><nav class="links"><slot></slot></nav>' +
      '<button class="toggle" type="button" aria-label="Menu" aria-expanded="false"></button></div>' +
      '<div class="foot"></div></header>';
    const toggle = this.shadowRoot.querySelector('.toggle');
    toggle.addEventListener('click', () => this.toggleAttribute('open'));
    // Choosing a link closes the menu.
    this.addEventListener('click', (event) => {
      if (event.target !== this && this.hasAttribute('open')) this.removeAttribute('open');
    });
    for (const type of ['focus', 'blur']) toggle.addEventListener(type, () => this.page?.invalidate());
  }

  attributeChangedCallback(name, before, after) {
    const link = this.shadowRoot.querySelector('.name');
    if (name === 'heading') link.textContent = after ?? '';
    else if (name === 'href') {
      if (after === null) link.removeAttribute('href');
      else link.setAttribute('href', after);
    } else {
      this.shadowRoot.querySelector('.toggle').setAttribute('aria-expanded', String(after !== null));
    }
    super.attributeChangedCallback();
  }

  layout() {
    const name = this.shadowRoot.querySelector('.name');
    name.style.width = `${lineWidth(this.getAttribute('heading') ?? '', 2) * this.pitch}px`;
    const compact = this.clientWidth > 0 && this.clientWidth < 560;
    if (compact !== this.hasAttribute('compact')) this.toggleAttribute('compact', compact);
    if (!compact && this.hasAttribute('open')) this.removeAttribute('open');
  }

  paintDots({ over, cols, rows, place }) {
    const name = place(this.shadowRoot.querySelector('.name').getBoundingClientRect());
    drawLine(over, this.getAttribute('heading') ?? '', name.x, name.y, 2);
    over.fillStyle = INK;
    over.fillRect(0, rows - 1, cols, 1); // the line under the bar
    if (this.hasAttribute('compact')) {
      const toggle = this.shadowRoot.querySelector('.toggle');
      const box = place(toggle.getBoundingClientRect());
      const open = this.hasAttribute('open');
      over.fillStyle = CLEAR;
      over.fillRect(box.x, box.y, 15, 15);
      drawFrame(over, box.x, box.y, 15, 15, toggle.matches(':focus-visible') ? 2 : 1);
      over.fillStyle = INK;
      drawIcon(over, open ? 'cross' : 'menu', box.x + 4, box.y + 4);
    }
  }
}

/** <dot-footer>: the foot of a page, under a dotted line. */
export class DotFooter extends DotPart {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:block;margin:calc(var(--dot,3px)*16) 0 0;padding:calc(var(--dot,3px)*8) 0 0}' +
      `${HOST}::slotted(:last-child){margin-bottom:0}</style><slot></slot>`;
  }

  connectedCallback() {
    this.setAttribute('role', 'contentinfo');
    super.connectedCallback();
  }

  paintDots({ over, cols }) {
    over.fillStyle = INK;
    for (let x = 0; x < cols; x += 2) over.fillRect(x, 0, 1, 1);
  }
}

/**
 * <dot-card>: a box with a picture across the top, a heading, and whatever
 * you put inside. Attributes: src, alt, ratio, heading.
 */
export class DotCard extends DotPart {
  static observedAttributes = ['src', 'alt', 'ratio', 'heading'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;box-sizing:border-box;padding:var(--dot,3px);${SPACE_BELOW}}${HOST}` +
      'dot-image{margin:0}.inner{padding:calc(var(--dot,3px)*5)}' +
      'dot-heading{margin-bottom:calc(var(--dot,3px)*4)}::slotted(:last-child){margin-bottom:0}</style>' +
      '<dot-image hidden></dot-image><div class="inner"><dot-heading level="3" hidden></dot-heading><slot></slot></div>';
  }

  attributeChangedCallback(name, before, after) {
    const image = this.shadowRoot.querySelector('dot-image');
    const heading = this.shadowRoot.querySelector('dot-heading');
    if (name === 'heading') {
      heading.textContent = after ?? '';
      heading.hidden = !after;
    } else {
      if (after === null) image.removeAttribute(name);
      else image.setAttribute(name, after);
      if (name === 'src') image.hidden = !after;
    }
    super.attributeChangedCallback();
  }

  paintDots({ over, cols, rows }) {
    drawFrame(over, 0, 0, cols, rows);
    for (const [x, y] of [[0, 0], [cols - 1, 0], [0, rows - 1], [cols - 1, rows - 1]]) {
      over.clearRect(x, y, 1, 1);
    }
  }
}

/**
 * <dot-dialog>: a box over the page that must be answered before going on.
 * Attributes: heading, open. show() and close() open and shut it; so do the
 * Escape key and its close button. It sends `close`. Inside is a real
 * <dialog>, which keeps the keyboard within it while it is open.
 */
export class DotDialog extends DotPart {
  static observedAttributes = ['heading', 'open'];

  #dialog = null;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:block}dialog{box-sizing:border-box;margin:auto;border:0;background:none;color:inherit;' +
      'padding:calc(var(--dot,3px)*8);width:min(calc(var(--dot,3px)*170),calc(100vw - var(--dot,3px)*12));' +
      'max-height:calc(100vh - var(--dot,3px)*12);overflow:auto}dialog::backdrop{background:none}' +
      '.top{display:flex;justify-content:space-between;align-items:flex-start;gap:calc(var(--dot,3px)*6);' +
      'min-height:calc(var(--dot,3px)*13);margin-bottom:calc(var(--dot,3px)*6)}' +
      '.top dot-heading{flex:1;margin:0}' +
      '.shut{flex:none;width:calc(var(--dot,3px)*13);height:calc(var(--dot,3px)*13);margin:0;padding:0;border:0;' +
      'opacity:0;cursor:pointer}::slotted(:last-child){margin-bottom:0}</style>' +
      '<dialog><div class="top"><dot-heading level="3"></dot-heading>' +
      '<button class="shut" type="button" aria-label="Close"></button></div><slot></slot></dialog>';
    this.#dialog = this.shadowRoot.querySelector('dialog');
    this.shadowRoot.querySelector('.shut').addEventListener('click', () => this.close());
    this.#dialog.addEventListener('close', () => {
      if (this.hasAttribute('open')) this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    });
    for (const type of ['focusin', 'focusout']) this.#dialog.addEventListener(type, () => this.page?.invalidate());
  }

  connectedCallback() {
    super.connectedCallback();
    if (this.hasAttribute('open') && !this.#dialog.open) this.#dialog.showModal();
  }

  attributeChangedCallback(name, before, after) {
    if (name === 'heading') {
      this.shadowRoot.querySelector('dot-heading').textContent = after ?? '';
      this.#dialog.setAttribute('aria-label', after ?? '');
    } else if (this.isConnected) {
      if (after !== null && !this.#dialog.open) this.#dialog.showModal();
      else if (after === null && this.#dialog.open) this.#dialog.close();
      this.page?.reorder();
    }
    super.attributeChangedCallback();
  }

  /** Everything inside an open dialog is drawn over the rest of the page. */
  get dotLayer() {
    return this.hasAttribute('open') ? 1 : 0;
  }

  get open() {
    return this.hasAttribute('open');
  }

  show() {
    this.setAttribute('open', '');
  }

  close() {
    this.removeAttribute('open');
  }

  /** While open it paints the whole window, to dim the page behind. */
  dotBox() {
    if (!this.#dialog.open) return null;
    return new DOMRect(0, 0, document.documentElement.clientWidth, innerHeight);
  }

  paintDots({ over, cols, rows, place }) {
    // Take out every other dot of the page behind.
    const weave = makeCanvas(2, 2);
    const g = weave.getContext('2d');
    g.fillStyle = CLEAR;
    g.fillRect(0, 0, 1, 1);
    g.fillRect(1, 1, 1, 1);
    over.fillStyle = over.createPattern(weave, 'repeat');
    over.fillRect(0, 0, cols, rows);

    const box = place(this.#dialog.getBoundingClientRect());
    over.fillStyle = CLEAR;
    over.fillRect(box.x - 2, box.y - 2, box.cols + 4, box.rows + 4);
    drawFrame(over, box.x, box.y, box.cols, box.rows);
    drawFrame(over, box.x + 2, box.y + 2, box.cols - 4, box.rows - 4, 2);

    const shut = this.shadowRoot.querySelector('.shut');
    const at = place(shut.getBoundingClientRect());
    if (shut.matches(':focus-visible')) drawFrame(over, at.x, at.y, 13, 13, 2);
    over.fillStyle = INK;
    drawIcon(over, 'cross', at.x + 3, at.y + 3);
  }
}

// ---- more ways to show things -------------------------------------------------------

const stillPlease = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** <dot-grid>: its children in equal columns, as many as fit. Attributes: min (dots a column needs, default 70), gap. */
export class DotGrid extends HTMLElementBase {
  static observedAttributes = ['min', 'gap'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:grid;align-items:start;gap:calc(var(--dot,3px)*var(--gap,8));' +
      `grid-template-columns:repeat(auto-fit,minmax(min(100%,calc(var(--dot,3px)*var(--min,70))),1fr));${SPACE_BELOW}}` +
      `${HOST}::slotted(*){margin:0!important;min-width:0}</style><slot></slot>`;
  }

  attributeChangedCallback(name, before, after) {
    const value = number(after, null);
    if (value === null) this.style.removeProperty(`--${name}`);
    else this.style.setProperty(`--${name}`, value);
  }
}

/**
 * <dot-code>: text kept exactly as written, line for line, in a dotted box.
 * Long lines wrap. Put the code inside as text.
 */
export class DotCode extends DotPart {
  #source = textSource({ padding: 0, follow: false, backdrop: 'none' });
  #watch = null;
  #cols = 0;
  #rows = 0;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;${SPACE_BELOW}}${HOST}${UNSEEN}</style>` +
      '<pre class="unseen"><slot></slot></pre>';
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
    if (!width) return;
    const cols = Math.max(GLYPH_ADVANCE, Math.floor(width / pitch) - 10);
    // Drop blank lines at the ends and the indent the whole block shares.
    const lines = this.textContent.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').split('\n');
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => line.match(/^ */)[0].length), 99);
    const text = printable(lines.map((line) => line.slice(indent).trimEnd()).join('\n'));
    const perLine = Math.max(1, Math.floor((cols + 1) / GLYPH_ADVANCE));
    this.#cols = cols;
    this.#rows = Math.max(1, wrapLines(text, perLine).length) * LINE_ADVANCE - 1;
    this.#source.set({ text });
    this.style.height = `${(this.#rows + 10) * pitch}px`;
  }

  paintDots({ over, cols, rows, now }) {
    if (!this.#cols) return;
    over.fillStyle = CLEAR;
    over.fillRect(0, 0, cols, rows);
    drawFrame(over, 0, 0, cols, rows, 2);
    over.drawImage(this.#source.frame(now, { cols: this.#cols, rows: this.#rows, overlay: true }), 5, 5);
  }
}

/**
 * <dot-ticker>: one line of text that travels across, round and round.
 * Attributes: speed (dots a second, default 24), scale. It stands still for
 * people who have asked their device for less motion.
 */
export class DotTicker extends DotPart {
  static observedAttributes = ['speed', 'scale'];

  #watch = null;
  #text = '';

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;overflow:hidden;${SPACE_BELOW}}${HOST}${UNSEEN}</style>` +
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

  get #scale() {
    return Math.max(1, Math.round(number(this.getAttribute('scale'), 1)));
  }

  layout() {
    this.#text = tidy(this.textContent).replace(/\n+/g, ' ');
    this.style.height = `${LINE_HEIGHT * this.#scale * this.pitch}px`;
  }

  paintDots({ over, cols, now }) {
    const scale = this.#scale;
    const wide = lineWidth(this.#text, scale);
    if (!wide) return;
    if (!this.animated) {
      drawLine(over, this.#text, 0, 0, scale);
      return;
    }
    const lap = wide + 12 * scale; // the text and the gap before it comes round again
    const speed = number(this.getAttribute('speed'), 24);
    const start = -(((now / 1000) * speed) % lap);
    for (let x = start; x < cols; x += lap) drawLine(over, this.#text, x, 0, scale);
  }

  get animated() {
    return !stillPlease() && number(this.getAttribute('speed'), 24) !== 0;
  }
}

/**
 * <dot-avatar>: a person, as a round picture or as their initials.
 * Attributes: src, alt, name (for the initials), size (dots across, default 24).
 */
export class DotAvatar extends DotImage {
  static observedAttributes = ['src', 'alt', 'name', 'size'];

  constructor() {
    super();
    const style = document.createElement('style');
    style.textContent =
      ':host{display:inline-block;vertical-align:top;aspect-ratio:auto;margin:0 calc(var(--dot,3px)*4) calc(var(--dot,3px)*4) 0}';
    this.shadowRoot.append(style);
  }

  layout() {
    const side = `${Math.max(9, Math.round(number(this.getAttribute('size'), 24))) * this.pitch}px`;
    this.style.width = side;
    this.style.height = side;
    if (!this.getAttribute('src')) {
      this.setAttribute('role', 'img');
      this.setAttribute('aria-label', this.getAttribute('alt') || this.getAttribute('name') || '');
    }
  }

  paintDots(area) {
    const { base, over, cols, rows } = area;
    const round = (layer) => {
      layer.beginPath();
      layer.arc(cols / 2, rows / 2, cols / 2 - 0.5, 0, Math.PI * 2);
    };
    if (this.getAttribute('src')) {
      base.save();
      round(base);
      base.clip();
      super.paintDots(area);
      base.restore();
    } else {
      const initials = (this.getAttribute('name') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => word[0].toUpperCase())
        .slice(0, 2)
        .join('');
      const scale = cols >= 30 ? 2 : 1;
      drawLine(
        over,
        initials,
        Math.round((cols - lineWidth(initials, scale)) / 2),
        Math.round((rows - 7 * scale) / 2),
        scale,
      );
    }
    over.strokeStyle = INK;
    over.lineWidth = 1;
    round(over);
    over.stroke();
  }
}

/**
 * <dot-skeleton>: a grey stand-in while something loads.
 * Attributes: lines (bars of text, default 3), or ratio for one block.
 */
export class DotSkeleton extends DotPart {
  static observedAttributes = ['lines', 'ratio'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;${SPACE_BELOW}}${HOST}</style>`;
  }

  get #lines() {
    return Math.max(1, Math.round(number(this.getAttribute('lines'), 3)));
  }

  layout() {
    const ratio = this.getAttribute('ratio');
    this.setAttribute('aria-hidden', 'true');
    if (ratio) {
      this.style.height = '';
      this.style.aspectRatio = ratio.replace(':', '/');
    } else {
      this.style.aspectRatio = '';
      this.style.height = `${(this.#lines * LINE_ADVANCE - 3) * this.pitch}px`;
    }
  }

  paintDots({ over, cols, rows, now }) {
    const bars = this.getAttribute('ratio')
      ? [[0, 0, cols, rows]]
      : Array.from({ length: this.#lines }, (_, n) => [
          0,
          n * LINE_ADVANCE,
          n === this.#lines - 1 && n > 0 ? Math.round(cols * 0.6) : cols,
          7,
        ]);
    // A soft band of light crosses the bars, unless less motion is wanted.
    const band = Math.max(12, Math.round(cols / 5));
    const at = ((now / 1400) % 1) * (cols + band) - band;
    over.fillStyle = INK;
    for (const [x, y, wide, tall] of bars) {
      over.globalAlpha = 0.14;
      over.fillRect(x, y, wide, tall);
      if (this.animated) {
        const from = Math.max(x, at);
        const to = Math.min(x + wide, at + band);
        over.globalAlpha = 0.3;
        if (to > from) over.fillRect(from, y, to - from, tall);
      }
    }
    over.globalAlpha = 1;
  }

  get animated() {
    return !stillPlease();
  }
}

/** <dot-stat value="1,204" label="Sailings">: a large figure with a small label under it. */
export class DotStat extends HTMLElementBase {
  static observedAttributes = ['value', 'label'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;${SPACE_BELOW}}${HOST}dot-text{margin:0}` +
      '.value{margin-bottom:calc(var(--dot,3px)*3)}</style>' +
      '<dot-text class="value" scale="3"></dot-text><dot-text class="label"></dot-text>';
  }

  attributeChangedCallback(name, before, after) {
    this.shadowRoot.querySelector(`.${name}`).textContent = after ?? '';
    this.setAttribute('role', 'group');
    this.setAttribute('aria-label', `${this.getAttribute('label') ?? ''}: ${this.getAttribute('value') ?? ''}`);
  }
}

/**
 * <dot-countdown to="2027-01-01T00:00:00Z">: the time left until a moment,
 * as days and HH:MM:SS. It sends `done` when the moment comes.
 * Attributes: to (a date and time), scale.
 */
export class DotCountdown extends HTMLElementBase {
  static observedAttributes = ['to', 'scale'];

  #timer = 0;
  #done = false;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;${SPACE_BELOW}}${HOST}dot-text{margin:0}</style><dot-text scale="3"></dot-text>`;
  }

  connectedCallback() {
    this.setAttribute('role', 'timer');
    this.#tick();
    this.#timer = setInterval(() => this.#tick(), 1000);
  }

  disconnectedCallback() {
    clearInterval(this.#timer);
  }

  attributeChangedCallback(name, before, after) {
    if (name === 'scale') this.shadowRoot.querySelector('dot-text').setAttribute('scale', after ?? '3');
    this.#done = false;
    this.#tick();
  }

  /** Seconds left, never less than 0. */
  get remaining() {
    const when = Date.parse(this.getAttribute('to') ?? '');
    return Number.isFinite(when) ? Math.max(0, Math.ceil((when - Date.now()) / 1000)) : 0;
  }

  #tick() {
    const left = this.remaining;
    const two = (n) => String(n).padStart(2, '0');
    const days = Math.floor(left / 86400);
    const clock = `${two(Math.floor(left / 3600) % 24)}:${two(Math.floor(left / 60) % 60)}:${two(left % 60)}`;
    const text = days ? `${days}d ${clock}` : clock;
    const shown = this.shadowRoot.querySelector('dot-text');
    if (shown.textContent !== text) shown.textContent = text;
    if (left === 0 && !this.#done && this.getAttribute('to')) {
      this.#done = true;
      this.dispatchEvent(new Event('done', { bubbles: true }));
    }
  }
}

// ---- finding your way ---------------------------------------------------------------

/**
 * <dot-breadcrumb>: where a page is, as a trail of links. Put <a> elements
 * inside for the steps before, and a <span> for the page itself.
 */
export class DotBreadcrumb extends DotText {
  connectedCallback() {
    this.setAttribute('role', 'navigation');
    if (!this.hasAttribute('aria-label')) this.setAttribute('aria-label', 'Breadcrumb');
    super.connectedCallback();
  }

  get separator() {
    return ' > ';
  }
}

/**
 * <dot-pagination>: the way through a run of pages.
 * Attributes: page (the one showing, from 1), pages (how many), name.
 * It sends `change` when another page is chosen; `value` is the page.
 */
export class DotPagination extends DotPart {
  static observedAttributes = ['page', 'pages'];

  #boxes = []; // { x, width, label, page, icon }
  #focus = -1;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;height:calc(var(--dot,3px)*13);${SPACE_BELOW}}${HOST}` +
      'button{position:absolute;top:0;height:100%;margin:0;padding:0;border:0;opacity:0;cursor:pointer}</style>' +
      '<nav aria-label="Pages"></nav>';
    const nav = this.shadowRoot.querySelector('nav');
    nav.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (button && !button.disabled) this.go(Number(button.dataset.page));
    });
    nav.addEventListener('focusin', (event) => {
      this.#focus = event.target.matches(':focus-visible') ? [...nav.children].indexOf(event.target) : -1;
      this.page?.invalidate();
    });
    nav.addEventListener('focusout', () => {
      this.#focus = -1;
      this.page?.invalidate();
    });
  }

  get pages() {
    return Math.max(1, Math.round(number(this.getAttribute('pages'), 1)));
  }

  /** The page showing, from 1. */
  get value() {
    return Math.min(this.pages, Math.max(1, Math.round(number(this.getAttribute('page'), 1))));
  }

  get name() {
    return this.getAttribute('name') ?? '';
  }

  /** Show a page, and say so. */
  go(page) {
    if (!(page >= 1 && page <= this.pages) || page === this.value) return;
    this.setAttribute('page', String(page));
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }

  layout() {
    const pitch = this.pitch;
    const nav = this.shadowRoot.querySelector('nav');
    const last = this.pages;
    const now = this.value;
    // First and last always; the page, its neighbours, and gaps between.
    const shown = new Set([1, last, now - 1, now, now + 1].filter((n) => n >= 1 && n <= last));
    if (last <= 7) for (let n = 1; n <= last; n++) shown.add(n);
    const items = [{ icon: 'chevron-left', page: now - 1, label: 'Previous page' }];
    let before = 0;
    for (const n of [...shown].sort((a, b) => a - b)) {
      if (n - before > 1) items.push({ gap: true });
      items.push({ page: n, text: String(n), label: `Page ${n}` });
      before = n;
    }
    items.push({ icon: 'chevron-right', page: now + 1, label: 'Next page' });

    let x = 0;
    this.#boxes = items.map((item) => {
      const width = item.gap ? 11 : (item.icon ? ICON : lineWidth(item.text)) + 8;
      const box = { ...item, x, width };
      x += width + 2;
      return box;
    });
    const buttons = this.#boxes.filter((box) => !box.gap);
    while (nav.children.length > buttons.length) nav.lastChild.remove();
    buttons.forEach((box, index) => {
      const button = nav.children[index] ?? nav.appendChild(document.createElement('button'));
      button.type = 'button';
      button.dataset.page = box.page;
      button.setAttribute('aria-label', box.label);
      button.disabled = box.page < 1 || box.page > last;
      if (box.page === now && !box.icon) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
      button.style.left = `${box.x * pitch}px`;
      button.style.width = `${box.width * pitch}px`;
    });
  }

  paintDots({ over }) {
    const now = this.value;
    let button = -1;
    for (const box of this.#boxes) {
      if (box.gap) {
        over.fillStyle = INK;
        for (let i = 0; i < 3; i++) over.fillRect(box.x + 2 + i * 3, 8, 1, 1);
        continue;
      }
      button++;
      const off = box.page < 1 || box.page > this.pages;
      if (box.page === now && !box.icon) {
        drawInverse(over, box.text, box.x, 0, box.width, 13, 4, 3);
      } else {
        drawFrame(over, box.x, 0, box.width, 13, off || button === this.#focus ? 2 : 1);
        over.fillStyle = INK;
        if (box.icon) drawIcon(over, box.icon, box.x + 4, 3);
        else drawLine(over, box.text, box.x + 4, 3);
      }
    }
  }
}

/**
 * <dot-carousel>: its children one at a time, with buttons to step through
 * them. Attributes: selected (from 0), auto (milliseconds between slides).
 * A swipe steps too. It sends `change`.
 */
export class DotCarousel extends DotPart {
  static observedAttributes = ['selected', 'auto'];

  #watch = null;
  #timer = 0;
  #held = false; // the pointer or the keyboard is on it: do not move on
  #swipe = null;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      `<style>:host{display:block;position:relative;${SPACE_BELOW}}${HOST}` +
      '::slotted(*){margin:0!important}::slotted([hidden]){display:none!important}' +
      '.bar{position:relative;height:calc(var(--dot,3px)*15);margin-top:calc(var(--dot,3px)*4)}' +
      '.bar button{position:absolute;top:0;width:calc(var(--dot,3px)*15);height:100%;margin:0;padding:0;border:0;' +
      'opacity:0;cursor:pointer}.next{right:0}.prev{left:0}</style>' +
      '<div class="slides"><slot></slot></div><div class="bar">' +
      '<button class="prev" type="button" aria-label="Previous"></button>' +
      '<button class="next" type="button" aria-label="Next"></button></div>';
    this.shadowRoot.querySelector('.prev').addEventListener('click', () => this.step(-1));
    this.shadowRoot.querySelector('.next').addEventListener('click', () => this.step(1));
    for (const [type, held] of [['pointerenter', true], ['pointerleave', false], ['focusin', true], ['focusout', false]]) {
      this.addEventListener(type, () => {
        this.#held = held;
        this.page?.invalidate();
      });
    }
    this.addEventListener('pointerdown', (event) => (this.#swipe = event.clientX));
    this.addEventListener('pointerup', (event) => {
      const moved = this.#swipe === null ? 0 : event.clientX - this.#swipe;
      this.#swipe = null;
      if (Math.abs(moved) > 40) this.step(moved < 0 ? 1 : -1);
    });
  }

  connectedCallback() {
    this.setAttribute('role', 'group');
    this.setAttribute('aria-roledescription', 'carousel');
    super.connectedCallback();
    this.#watch = new MutationObserver(() => this.refresh());
    this.#watch.observe(this, { childList: true });
    this.#schedule();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#watch?.disconnect();
    clearInterval(this.#timer);
  }

  attributeChangedCallback(name) {
    if (name === 'auto') this.#schedule();
    super.attributeChangedCallback();
  }

  #schedule() {
    clearInterval(this.#timer);
    const every = number(this.getAttribute('auto'), 0);
    if (every > 0 && this.isConnected && !stillPlease()) {
      this.#timer = setInterval(() => {
        if (!this.#held) this.step(1);
      }, Math.max(1000, every));
    }
  }

  get slides() {
    return [...this.children];
  }

  get selected() {
    const last = Math.max(0, this.slides.length - 1);
    return Math.min(last, Math.max(0, Math.round(number(this.getAttribute('selected'), 0))));
  }

  /** Go on (1) or back (-1), round the ends. */
  step(by) {
    const count = this.slides.length;
    if (count < 2) return;
    this.setAttribute('selected', String((this.selected + by + count) % count));
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }

  layout() {
    const selected = this.selected;
    this.slides.forEach((slide, index) => {
      if (slide.hidden !== (index !== selected)) slide.hidden = index !== selected;
    });
  }

  paintDots({ over, place }) {
    const bar = place(this.shadowRoot.querySelector('.bar').getBoundingClientRect());
    const active = this.shadowRoot.activeElement;
    const focused = active?.matches(':focus-visible') ? active.className : '';
    drawFrame(over, bar.x, bar.y, 15, 15, focused === 'prev' ? 2 : 1);
    drawFrame(over, bar.x + bar.cols - 15, bar.y, 15, 15, focused === 'next' ? 2 : 1);
    over.fillStyle = INK;
    drawIcon(over, 'chevron-left', bar.x + 4, bar.y + 4);
    drawIcon(over, 'chevron-right', bar.x + bar.cols - 11, bar.y + 4);
    // One mark for each slide, the one showing filled in.
    const count = this.slides.length;
    const start = bar.x + Math.round((bar.cols - (count * 8 - 3)) / 2);
    for (let n = 0; n < count; n++) {
      if (n === this.selected) over.fillRect(start + n * 8, bar.y + 5, 5, 5);
      else drawFrame(over, start + n * 8, bar.y + 5, 5, 5);
    }
  }
}

/**
 * <dot-menu label="More">: a button that drops a list of choices; put
 * <dot-button>s inside. It shuts when one is chosen, on Escape, and on a
 * click anywhere else.
 */
export class DotMenu extends DotPart {
  static observedAttributes = ['label', 'open'];

  #box = { cols: 0, rows: 0 };
  #outside = (event) => {
    if (!event.composedPath().includes(this)) this.removeAttribute('open');
  };

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:inline-block;position:relative;vertical-align:top;' +
      `margin:0 calc(var(--dot,3px)*4) calc(var(--dot,3px)*4) 0}${HOST}` +
      '.toggle{display:block;width:100%;height:100%;margin:0;padding:0;border:0;opacity:0;cursor:pointer}' +
      '.list{position:absolute;left:0;top:100%;z-index:2;display:flex;flex-direction:column;align-items:flex-start;' +
      'gap:calc(var(--dot,3px)*2);width:max-content;margin-top:calc(var(--dot,3px)*2);padding:calc(var(--dot,3px)*4)}' +
      '.list[hidden]{display:none}::slotted(*){margin:0!important}</style>' +
      '<button class="toggle" type="button" aria-haspopup="true" aria-expanded="false"></button>' +
      '<div class="list" hidden><slot></slot></div>';
    const toggle = this.shadowRoot.querySelector('.toggle');
    toggle.addEventListener('click', () => this.toggleAttribute('open'));
    for (const type of ['focus', 'blur']) toggle.addEventListener(type, () => this.page?.invalidate());
    this.shadowRoot.querySelector('.list').addEventListener('click', () => this.removeAttribute('open'));
    this.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !this.hasAttribute('open')) return;
      this.removeAttribute('open');
      toggle.focus();
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener('pointerdown', this.#outside);
  }

  attributeChangedCallback(name, before, after) {
    const toggle = this.shadowRoot.querySelector('.toggle');
    if (name === 'label') toggle.textContent = after ?? '';
    else {
      const open = after !== null;
      this.shadowRoot.querySelector('.list').hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (open) document.addEventListener('pointerdown', this.#outside);
      else document.removeEventListener('pointerdown', this.#outside);
      this.page?.reorder();
    }
    super.attributeChangedCallback();
  }

  /** An open menu is drawn over the page, with whatever is in it. */
  get dotLayer() {
    return this.hasAttribute('open') ? 2 : 0;
  }

  layout() {
    const label = this.getAttribute('label') ?? '';
    this.#box = { cols: lineWidth(label) + 3 + ICON + 10, rows: 15 };
    this.style.width = `${this.#box.cols * this.pitch}px`;
    this.style.height = `${this.#box.rows * this.pitch}px`;
  }

  /** While open, the box to paint in takes in the list as well. */
  dotBox() {
    const own = this.getBoundingClientRect();
    if (!this.hasAttribute('open')) return own;
    const list = this.shadowRoot.querySelector('.list').getBoundingClientRect();
    const right = Math.max(own.right, list.right);
    return new DOMRect(own.left, own.top, right - own.left, list.bottom - own.top);
  }

  paintDots({ over, place }) {
    const { cols, rows } = this.#box;
    const toggle = this.shadowRoot.querySelector('.toggle');
    const open = this.hasAttribute('open');
    const label = this.getAttribute('label') ?? '';
    if (open) {
      drawInverse(over, label, 0, 0, cols, rows, 5, 4);
      over.fillStyle = CLEAR;
      drawIcon(over, 'chevron-up', cols - ICON - 5, 4);
      const list = place(this.shadowRoot.querySelector('.list').getBoundingClientRect());
      over.fillStyle = CLEAR;
      over.fillRect(list.x - 1, list.y - 1, list.cols + 2, list.rows + 2);
      drawFrame(over, list.x, list.y, list.cols, list.rows);
    } else {
      over.fillStyle = CLEAR;
      over.fillRect(0, 0, cols, rows);
      drawFrame(over, 0, 0, cols, rows, toggle.matches(':focus-visible') ? 2 : 1);
      drawLine(over, label, 5, 4);
      over.fillStyle = INK;
      drawIcon(over, 'chevron-down', cols - ICON - 5, 4);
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
    ['dot-icon', DotIcon],
    ['dot-alert', DotAlert],
    ['dot-toast', DotToast],
    ['dot-tooltip', DotTooltip],
    ['dot-header', DotHeader],
    ['dot-footer', DotFooter],
    ['dot-card', DotCard],
    ['dot-dialog', DotDialog],
    ['dot-grid', DotGrid],
    ['dot-code', DotCode],
    ['dot-ticker', DotTicker],
    ['dot-avatar', DotAvatar],
    ['dot-skeleton', DotSkeleton],
    ['dot-stat', DotStat],
    ['dot-countdown', DotCountdown],
    ['dot-breadcrumb', DotBreadcrumb],
    ['dot-pagination', DotPagination],
    ['dot-carousel', DotCarousel],
    ['dot-menu', DotMenu],
  ]) {
    if (!customElements.get(name)) customElements.define(name, element);
  }
}
