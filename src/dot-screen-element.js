/**
 * <dot-screen>: the dot screen as an HTML element.
 *
 *   <script type="module" src="./src/dot-screen-element.js"></script>
 *   <dot-screen src="clip.mp4" mode="size" cell="5"></dot-screen>
 *
 * Give it a picture with one of:
 *   src="url"        an image, GIF or video to load
 *   for="id"         an <img>, <video> or <canvas> already in the page
 *   webcam           the camera
 *   text="words"     text in a dot matrix font (with text-scale, text-speed,
 *                    text-align, text-valign, text-backdrop, text-margin and text-cursor).
 *                    With a picture as well, the text is laid over it.
 *   element.source   anything dotScreen() accepts, set from script
 *
 * renderer="svg" draws with <circle> elements instead of a canvas.
 */
import { defaults, dotScreen, loadSource, textSource, webcamSource } from './dot-screen.js';

// attribute -> [option, kind]
const ATTRIBUTES = {
  mode: ['mode', 'text'],
  layout: ['layout', 'text'],
  fit: ['fit', 'text'],
  color: ['color', 'text'],
  'color-mode': ['colorMode', 'text'],
  background: ['background', 'colour'],
  cell: ['cell', 'number'],
  'dot-size': ['dotSize', 'number'],
  'min-size': ['minSize', 'number'],
  'max-size': ['maxSize', 'number'],
  'min-opacity': ['minOpacity', 'number'],
  'max-opacity': ['maxOpacity', 'number'],
  transition: ['transition', 'number'],
  brightness: ['brightness', 'number'],
  contrast: ['contrast', 'number'],
  gamma: ['gamma', 'number'],
  threshold: ['threshold', 'number'],
  fps: ['fps', 'number'],
  'pixel-ratio': ['pixelRatio', 'number'],
  invert: ['invert', 'flag'],
};
const TEXT_ATTRIBUTES = [
  'text',
  'text-scale',
  'text-speed',
  'text-align',
  'text-valign',
  'text-backdrop',
  'text-margin',
  'text-cursor',
];
const SOURCE_ATTRIBUTES = ['src', 'for', 'webcam', ...TEXT_ATTRIBUTES];

const Base = globalThis.HTMLElement ?? class {};

export class DotScreenElement extends Base {
  static observedAttributes = [...Object.keys(ATTRIBUTES), ...SOURCE_ATTRIBUTES];

  #screen = null;
  #canvas = null;
  #given = null; // a source set from script; it wins over the attributes
  #owned = null; // a source this element loaded, and so must close
  #text = null; // the text source, kept so that typing carries on
  #request = 0;

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:block;aspect-ratio:16/9;overflow:hidden}' +
      ':host([hidden]){display:none}' +
      'canvas,svg{display:block;width:100%;height:100%}</style>';
  }

  connectedCallback() {
    const renderer = this.getAttribute('renderer') || 'auto';
    this.#canvas =
      renderer === 'svg'
        ? document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        : document.createElement('canvas');
    this.shadowRoot.append(this.#canvas);
    this.#screen = dotScreen(this.#canvas, {
      ...this.#options(),
      renderer: renderer === 'svg' ? 'auto' : renderer,
      preserve: this.hasAttribute('preserve'),
    });
    this.#loadSource();
  }

  disconnectedCallback() {
    this.#request++;
    this.#screen?.destroy();
    this.#screen = null;
    this.#canvas?.remove();
    this.#canvas = null;
    this.#release();
  }

  attributeChangedCallback(name, before, after) {
    if (!this.#screen || before === after) return;
    const { source, overlay } = this.#screen.options;
    const showingText = this.#text && (source === this.#text || overlay === this.#text);
    if (showingText && TEXT_ATTRIBUTES.includes(name) && this.hasAttribute('text')) {
      this.#text.set(this.#textOptions()); // change the words, keep the screen
    } else if (SOURCE_ATTRIBUTES.includes(name)) this.#loadSource();
    else this.#screen.set(this.#options());
  }

  /** The dotScreen() object behind the element, while it is in the page. */
  get screen() {
    return this.#screen;
  }

  /** The dots as they are now, as the text of an SVG file. */
  toSVG() {
    return this.#screen ? this.#screen.toSVG() : '';
  }

  /** A source set from script: an element, a canvas, or { frame(now) }. */
  get source() {
    return this.#given ?? this.#screen?.options.source ?? null;
  }

  set source(value) {
    this.#given = value ?? null;
    if (this.#screen) this.#loadSource();
  }

  #options() {
    const options = {};
    for (const [attribute, [option, kind]] of Object.entries(ATTRIBUTES)) {
      const text = this.getAttribute(attribute);
      if (kind === 'flag') {
        options[option] = text !== null && text !== 'false';
      } else if (text === null) {
        options[option] = defaults[option]; // a removed attribute goes back
      } else if (kind === 'number') {
        if (text.trim() !== '' && Number.isFinite(Number(text))) options[option] = Number(text);
      } else if (kind === 'colour') {
        options[option] = text === 'none' || text === 'transparent' ? null : text;
      } else if (text !== '') {
        options[option] = text;
      }
    }
    return options;
  }

  /** The text source, when the element shows text. */
  get textSource() {
    return this.#text;
  }

  #textOptions() {
    const options = { text: this.getAttribute('text') ?? '' };
    const scale = Number(this.getAttribute('text-scale'));
    const speed = Number(this.getAttribute('text-speed'));
    options.scale = scale > 0 ? scale : 1;
    options.speed = speed > 0 ? speed : 0;
    options.align = this.getAttribute('text-align') || 'left';
    options.valign = this.getAttribute('text-valign') || 'top';
    options.backdrop = this.getAttribute('text-backdrop') || 'outline';
    options.margin = this.getAttribute('text-margin'); // null or '' = automatic
    options.cursor = this.hasAttribute('text-cursor');
    return options;
  }

  #release() {
    this.#owned?.close?.();
    this.#owned = null;
  }

  async #loadSource() {
    const request = ++this.#request;
    const screen = this.#screen;
    try {
      let source = null;
      let owned = false;
      if (this.#given) {
        source = this.#given;
      } else if (this.hasAttribute('for')) {
        source = this.getRootNode().getElementById?.(this.getAttribute('for')) ?? null;
        if (!source) throw new Error(`dot-screen: no element with id "${this.getAttribute('for')}"`);
      } else if (this.getAttribute('src')) {
        source = await loadSource(new URL(this.getAttribute('src'), document.baseURI).href);
        owned = true;
      } else if (this.hasAttribute('webcam')) {
        source = await webcamSource();
        owned = true;
      }
      // Text is the picture when there is no other, and lies over one when
      // there is.
      let overlay = null;
      if (this.hasAttribute('text')) {
        this.#text ??= textSource();
        this.#text.set(this.#textOptions());
        if (source) overlay = this.#text;
        else source = this.#text;
      }
      if (request !== this.#request || screen !== this.#screen) {
        if (owned) source?.close?.(); // replaced while it was loading
        return;
      }
      this.#release();
      if (owned) this.#owned = source;
      screen.set({ source, overlay });
      if (source) this.dispatchEvent(new Event('load'));
    } catch (error) {
      if (request !== this.#request) return;
      this.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
    }
  }
}

if (globalThis.customElements && !customElements.get('dot-screen')) {
  customElements.define('dot-screen', DotScreenElement);
}

export default DotScreenElement;
