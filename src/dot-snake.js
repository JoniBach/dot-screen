/**
 * dot-snake: a snake that eats the page.
 *
 *   <script type="module" src="./src/dot-snake.js"></script>
 *   <dot-page>
 *     ...
 *     <dot-snake>Eat this page</dot-snake>
 *   </dot-page>
 *
 * It shows as a button. Press it and a snake sets off across the window,
 * eating every dot it passes over: words, pictures, buttons, all of it. It
 * grows as it eats and the game ends when it runs into itself. The page is
 * not harmed: stop, and everything is as it was.
 *
 * Arrow keys or W, A, S and D steer, as does a swipe. Escape, or the Stop
 * button, ends it. Attributes: speed (cells a second to start with,
 * default 14).
 */
import { DotPart } from './dot-ui.js';
import { textSource } from './dot-text.js';

const CELL = 5; // dots across the snake, and from one of its cells to the next
const GROW = 30;
const BAND = 19; // rows of dots at the foot of the window for the score and the Stop button // dots eaten for each cell the snake grows
const WAYS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const KEYS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  w: 'up', s: 'down', a: 'left', d: 'right',
};

export class DotSnake extends DotPart {
  #playing = false;
  #over = false;
  #snake = []; // cells, head first
  #way = 'right';
  #turns = [];
  #length = 6;
  #cols = 0; // the board, in cells
  #rows = 0;
  #wide = 0; // the window, in dots
  #eaten = null; // a picture of the window: black where the dots are gone
  #gone = null; // the same as a list of 0s and 1s
  #lit = null; // what is on the page under the snake, this frame
  #score = 0;
  #total = 0; // dots there were to eat when the game began
  #moved = 0;
  #words = textSource({ scale: 1, align: 'left', valign: 'bottom', backdrop: 'none', padding: 5 });
  #from = null;
  #swiped = false;
  #onKey = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const way = KEYS[event.key] ?? KEYS[event.key.toLowerCase()];
    if (way) {
      event.preventDefault();
      this.#turn(way);
    } else if (event.key === 'Escape') {
      this.stop();
    } else if ((event.key === ' ' || event.key === 'Enter') && this.#over) {
      event.preventDefault();
      this.#begin();
    }
  };

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<style>:host{display:inline-block;vertical-align:top}:host([hidden]){display:none!important}' +
      '.field{position:fixed;inset:0;z-index:5;touch-action:none}' +
      '.stop{position:fixed;right:calc(var(--dot,3px)*8);bottom:calc(var(--dot,3px)*2);z-index:6;margin:0}' +
      '.say{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}' +
      '[hidden]{display:none!important}</style>' +
      '<dot-button class="start" icon="play">Eat this page</dot-button>' +
      '<div class="field" hidden></div>' +
      '<dot-button class="stop" icon="cross" hidden>Stop</dot-button>' +
      '<span class="say" role="status" aria-live="polite"></span>';
    const part = (name) => this.shadowRoot.querySelector(name);
    part('.start').addEventListener('click', () => this.start());
    part('.stop').addEventListener('click', () => this.stop());
    // A swipe steers, as often as the finger changes its mind.
    const field = part('.field');
    field.addEventListener('pointerdown', (event) => {
      this.#from = [event.clientX, event.clientY];
      this.#swiped = false;
      field.setPointerCapture(event.pointerId);
    });
    field.addEventListener('pointermove', (event) => {
      if (!this.#from) return;
      const dx = event.clientX - this.#from[0];
      const dy = event.clientY - this.#from[1];
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
      this.#turn(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
      this.#from = [event.clientX, event.clientY];
      this.#swiped = true;
    });
    field.addEventListener('pointerup', () => {
      if (this.#from && !this.#swiped && this.#over) this.#begin();
      this.#from = null;
    });
    field.addEventListener('pointercancel', () => (this.#from = null));
  }

  connectedCallback() {
    super.connectedCallback();
    // The words inside the element are the button's.
    const words = this.textContent.trim();
    if (words) this.shadowRoot.querySelector('.start').textContent = words;
  }

  disconnectedCallback() {
    this.stop();
    super.disconnectedCallback();
  }

  /** Whether a game is on. */
  get playing() {
    return this.#playing;
  }

  /** Dots eaten in this game. */
  get score() {
    return this.#score;
  }

  // While it plays it is drawn over everything else, across the whole window.
  get dotLayer() {
    return this.#playing ? 4 : 0;
  }

  dotBox() {
    if (!this.#playing) return null;
    return { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight };
  }

  get animated() {
    return this.#playing;
  }

  /** Let the snake loose on the page as it stands in the window. */
  start() {
    if (this.#playing || !this.page) return;
    this.#playing = true;
    this.#show(true);
    // The page stays where it is while it is eaten.
    this.dataset.scroll = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    addEventListener('keydown', this.#onKey);
    this.#begin();
    this.shadowRoot.querySelector('.stop').control?.focus({ preventScroll: true });
  }

  /** End the game and give the page back. */
  stop() {
    if (!this.#playing) return;
    this.#playing = false;
    this.#show(false);
    document.documentElement.style.overflow = this.dataset.scroll ?? '';
    delete this.dataset.scroll;
    removeEventListener('keydown', this.#onKey);
    this.#say(`Stopped. ${this.#score} dots eaten.`);
    this.page?.reorder();
    this.shadowRoot.querySelector('.start').control?.focus({ preventScroll: true });
  }

  #show(playing) {
    this.shadowRoot.querySelector('.start').hidden = playing;
    this.shadowRoot.querySelector('.field').hidden = !playing;
    this.shadowRoot.querySelector('.stop').hidden = !playing;
    this.page?.reorder();
  }

  #say(text) {
    this.shadowRoot.querySelector('.say').textContent = text;
  }

  /** A new snake on an uneaten page. */
  #begin() {
    this.#over = false;
    this.#snake = [];
    this.#turns = [];
    this.#way = 'right';
    this.#length = 6;
    this.#score = 0;
    this.#total = 0;
    this.#eaten = null;
    this.#moved = performance.now();
    this.#say('The snake is loose. Arrow keys or a swipe steer it. Escape stops.');
    this.page?.invalidate();
  }

  #turn(way) {
    if (this.#over || this.#turns.length >= 2) return;
    const last = this.#turns[this.#turns.length - 1] ?? this.#way;
    const [ax, ay] = WAYS[last];
    const [bx, by] = WAYS[way];
    if (last === way || (ax + bx === 0 && ay + by === 0)) return;
    this.#turns.push(way);
  }

  /** Which dots of the window are lit, from the page's two layers. */
  #read(base, over, cols, rows) {
    // The layers are moved to this part's corner: read from there.
    const corner = over.getTransform();
    const top = over.getImageData(corner.e, corner.f, cols, rows).data;
    const under = base.getImageData(corner.e, corner.f, cols, rows).data;
    const inverted = Boolean(this.page.theme.invert);
    const lit = (this.#lit = this.#lit?.length === cols * rows ? this.#lit : new Uint8Array(cols * rows));
    for (let i = 0, p = 0; i < lit.length; i++, p += 4) {
      if (top[p + 3] > 100) {
        lit[i] = top[p] > 100 ? 1 : 0; // ink, or a gap kept clear
      } else if (under[p + 3] > 40) {
        const grey = 0.2126 * under[p] + 0.7152 * under[p + 1] + 0.0722 * under[p + 2];
        lit[i] = (inverted ? grey < 200 : grey > 50) ? 1 : 0;
      } else lit[i] = 0;
    }
    return lit;
  }

  /** Move one cell, eating what is there. */
  #step() {
    if (this.#turns.length) this.#way = this.#turns.shift();
    const [dx, dy] = WAYS[this.#way];
    const head = this.#snake[0];
    // Off one edge of the window and on at the other.
    const next = [(head[0] + dx + this.#cols) % this.#cols, (head[1] + dy + this.#rows) % this.#rows];
    if (this.#snake.slice(0, -1).some((part) => part[0] === next[0] && part[1] === next[1])) {
      this.#over = true;
      const share = this.#total ? Math.round((this.#score / this.#total) * 100) : 0;
      this.#say(`Game over. ${this.#score} dots eaten: ${share} percent of the page.`);
      return;
    }
    this.#snake.unshift(next);
    let ate = 0;
    for (let y = next[1] * CELL; y < next[1] * CELL + CELL; y++) {
      for (let x = next[0] * CELL; x < next[0] * CELL + CELL; x++) {
        const at = y * this.#wide + x;
        if (this.#gone[at]) continue;
        this.#gone[at] = 1;
        ate += this.#lit[at];
      }
    }
    this.#eaten.getContext('2d').fillRect(next[0] * CELL, next[1] * CELL, CELL, CELL);
    const before = Math.floor(this.#score / GROW);
    this.#score += ate;
    this.#length += Math.floor(this.#score / GROW) - before;
    while (this.#snake.length > this.#length) this.#snake.pop();
  }

  paintDots({ base, over, cols, rows, now }) {
    if (!this.#playing) return;
    // Read the page before anything of the game is drawn on it.
    const lit = this.#read(base, over, cols, rows);
    if (!this.#eaten || this.#eaten.width !== cols || this.#eaten.height !== rows) {
      // A new game, or a window of a new size: nothing is eaten yet.
      this.#eaten = Object.assign(document.createElement('canvas'), { width: cols, height: rows });
      this.#eaten.getContext('2d').fillStyle = '#000';
      this.#gone = new Uint8Array(cols * rows);
      this.#wide = cols;
      this.#cols = Math.floor(cols / CELL);
      this.#rows = Math.floor(rows / CELL);
      const y = Math.floor(this.#rows / 2);
      this.#snake = Array.from({ length: this.#length }, (_, i) => [Math.floor(this.#cols / 4) - i, y]);
      this.#snake = this.#snake.map(([x, sy]) => [(x + this.#cols) % this.#cols, sy]);
      this.#total = lit.reduce((sum, dot) => sum + dot, 0);
      this.#moved = now;
    }

    // Quicker as it grows.
    const speed = Math.min(30, Number(this.getAttribute('speed') || 14) + this.#length / 12);
    if (now - this.#moved > 400) this.#moved = now; // a hidden tab: do not make up the time
    while (!this.#over && now - this.#moved >= 1000 / speed) {
      this.#moved += 1000 / speed;
      this.#step();
    }

    // Where the snake has been there are no dots, whatever the page has there.
    over.drawImage(this.#eaten, 0, 0);
    // The snake: bright at the head, fainter to the tail.
    const flash = this.#over && Math.floor(now / 160) % 2 === 0;
    this.#snake.forEach(([x, y], index) => {
      const level = flash ? 90 : Math.round(255 - (150 * index) / Math.max(1, this.#snake.length - 1));
      over.fillStyle = `rgb(${level},${level},${level})`;
      over.fillRect(x * CELL, y * CELL, CELL, CELL);
    });

    const share = this.#total ? Math.min(100, Math.round((this.#score / this.#total) * 100)) : 0;
    const touch = matchMedia('(pointer: coarse)').matches;
    this.#words.set({
      text: this.#over
        ? `GAME OVER: ${share}% EATEN\n${touch ? 'TAP' : 'SPACE'} TO GO AGAIN`
        : `${share}% EATEN`,
    });
    // The score and the Stop button have a band of their own along the foot.
    const band = this.#over ? 29 : BAND;
    over.fillStyle = '#000';
    over.fillRect(0, rows - band, cols, band);
    over.fillStyle = '#fff';
    over.fillRect(0, rows - band, cols, 1);
    over.drawImage(this.#words.frame(now, { cols, rows, overlay: true }), 0, 0);
  }
}

if (globalThis.customElements && !customElements.get('dot-snake')) customElements.define('dot-snake', DotSnake);
