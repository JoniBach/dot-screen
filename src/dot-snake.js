/**
 * dot-snake: a snake that eats the page.
 *
 *   <script type="module" src="./src/dot-snake.js"></script>
 *   <dot-page>
 *     ...
 *     <dot-snake>Eat this page</dot-snake>
 *   </dot-page>
 *
 * It shows as a button. Press it and a snake sets off across the page,
 * eating every dot it passes over: words, pictures, buttons, all of it. The
 * page scrolls to follow it, up and down, so the whole page is its board.
 * It grows as it eats. The game ends when it runs into itself, into either
 * side of the window, or into the top or the bottom of the page. The page
 * is not harmed: stop, and everything is as it was.
 *
 * Arrow keys or W, A, S and D steer, as does a swipe. Escape, or the Stop
 * button, ends it. Attributes: speed (cells a second to start with,
 * default 14).
 */
import { DotPart } from './dot-ui.js';
import { textSource } from './dot-text.js';

const CELL = 5; // dots across the snake, and from one of its cells to the next
const GROW = 30; // dots eaten for each cell the snake grows
const BAND = 19; // rows of dots at the foot of the window for the score and the Stop button
const WAYS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const SHORT = { 'the side': 'THE SIDE', 'the top of the page': 'THE TOP', 'the bottom of the page': 'THE END', itself: 'ITSELF' };
const KEYS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  w: 'up', s: 'down', a: 'left', d: 'right',
};

export class DotSnake extends DotPart {
  #playing = false;
  #over = false;
  #why = '';
  // The board is the whole page, in cells of CELL dots: as wide as the
  // window and as tall as the document.
  #cols = 0;
  #rows = 0;
  #gone = null; // a 1 for each cell the snake has been through
  #snake = []; // cells, head first
  #way = 'right';
  #turns = [];
  #next = 'right'; // the way of the step now under way
  #glide = 0; // dots of that step made so far
  #fresh = []; // cells entered and not yet eaten
  #frame = 0;
  #length = 6;
  #score = 0;
  #moved = 0;
  #home = 0; // where the page was scrolled to when the game began
  #lit = null; // the dots lit in the window, this frame
  #wide = 0; // the window, in dots
  #tall = 0;
  #top = 0; // the row of the page's dots at the top of the window, this frame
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
      // (In a row it keeps its button's width: a row would otherwise squeeze it.)
      '<style>:host{display:inline-block;vertical-align:top;flex:none!important}:host([hidden]){display:none!important}' +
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

  /** Whether the game that is on has been lost. */
  get over() {
    return this.#over;
  }

  /** Dots eaten in this game. */
  get score() {
    return this.#score;
  }

  /** Where the snake's head is on the board, and how big the board is, in cells. */
  get head() {
    const [x, y] = this.#snake[0] ?? [0, 0];
    return { x, y, cols: this.#cols, rows: this.#rows };
  }

  /** Turn the snake: 'up', 'down', 'left' or 'right'. */
  steer(way) {
    if (WAYS[way]) this.#turn(way);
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

  /** Let the snake loose on the page, from where the window is now. */
  start() {
    if (this.#playing || !this.page) return;
    this.#playing = true;
    this.#home = scrollY;
    this.#show(true);
    // Only the snake scrolls the page while it is eaten.
    this.dataset.scroll = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    addEventListener('keydown', this.#onKey);
    this.#begin();
    this.shadowRoot.querySelector('.stop').control?.focus({ preventScroll: true });
  }

  /** End the game and give the page back, where it was. */
  stop() {
    if (!this.#playing) return;
    this.#playing = false;
    this.#show(false);
    document.documentElement.style.overflow = this.dataset.scroll ?? '';
    delete this.dataset.scroll;
    removeEventListener('keydown', this.#onKey);
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    scrollTo({ top: this.#home, behavior: 'instant' });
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

  /** A new snake on an uneaten page, in the middle of the window. */
  #begin() {
    const pitch = this.pitch;
    // Keep the page on whole dots, so that it does not shift under the snake.
    scrollTo({ top: Math.round(scrollY / pitch) * pitch, behavior: 'instant' });
    const wide = Math.round(innerWidth / pitch);
    const tall = Math.round(innerHeight / pitch);
    const page = Math.floor(document.documentElement.scrollHeight / pitch);
    this.#cols = Math.floor(wide / CELL);
    this.#rows = Math.max(1, Math.floor((page - BAND) / CELL)); // the foot of the page is clear of the band
    this.#gone = new Uint8Array(this.#cols * this.#rows);
    this.#over = false;
    this.#why = '';
    this.#turns = [];
    this.#fresh = [];
    this.#glide = 0;
    this.#next = 'right';
    this.#way = 'right';
    this.#length = 6;
    this.#score = 0;
    const y = Math.min(this.#rows - 1, Math.floor((Math.round(scrollY / pitch) + tall / 2) / CELL));
    const x = Math.max(this.#length, Math.floor(this.#cols / 4));
    this.#snake = Array.from({ length: this.#length }, (_, i) => [x - i, y]);
    this.#moved = performance.now();
    this.#say('The snake is loose. Arrow keys or a swipe steer it, and the page follows. Escape stops.');
    this.page?.invalidate();
  }

  #turn(way) {
    if (this.#over || this.#turns.length >= 2) return;
    const last = this.#turns[this.#turns.length - 1] ?? this.#next;
    const [ax, ay] = WAYS[last];
    const [bx, by] = WAYS[way];
    if (last === way) return;
    // Not straight back: against the step under way, and against the one just made.
    const [wx, wy] = WAYS[this.#way];
    if (ax + bx === 0 && ay + by === 0) return;
    if (!this.#turns.length && this.#glide === 0 && !(wx + bx === 0 && wy + by === 0)) {
      this.#next = way; // the step has not begun to show: it can still change
    } else this.#turns.push(way);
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
    this.#wide = cols;
    this.#tall = rows;
  }

  #lose(why) {
    this.#over = true;
    this.#why = why;
    this.#say(`Game over: the snake hit ${why}. ${this.#score} dots eaten.`);
  }

  /** Move one cell. What is there is eaten when the page is next drawn. */
  #step() {
    this.#way = this.#next;
    const [dx, dy] = WAYS[this.#way];
    const next = [this.#snake[0][0] + dx, this.#snake[0][1] + dy];
    if (next[0] < 0 || next[0] >= this.#cols) return this.#lose('the side');
    if (next[1] < 0) return this.#lose('the top of the page');
    if (next[1] >= this.#rows) return this.#lose('the bottom of the page');
    if (this.#snake.slice(0, -1).some((part) => part[0] === next[0] && part[1] === next[1])) {
      return this.#lose('itself');
    }
    this.#snake.unshift(next);
    this.#fresh.push(next);
    while (this.#snake.length > this.#length) this.#snake.pop();
    // The way of the step after this one is settled now, so that it can be drawn as it is made.
    if (this.#turns.length) this.#next = this.#turns.shift();
  }

  /**
   * Once a frame, before the page is drawn: move the snake on, a dot at a
   * time between its cells, and scroll the page so that its head stays in
   * the middle of the window. Moving both by single dots is what makes the
   * page glide under the snake.
   */
  #tick(now) {
    this.#frame = 0;
    if (!this.#playing) return;
    const speed = Math.min(30, Number(this.getAttribute('speed') || 14) + this.#length / 12);
    const each = 1000 / speed;
    if (now - this.#moved > 400) this.#moved = now; // a hidden tab: do not make up the time
    while (!this.#over && now - this.#moved >= each) {
      this.#moved += each;
      this.#step();
    }
    this.#glide = this.#over ? 0 : Math.min(CELL - 1, Math.floor(((now - this.#moved) / each) * CELL));

    const pitch = this.pitch;
    const tall = this.#tall || Math.round(innerHeight / pitch);
    const head = this.#snake[0][1] * CELL + CELL / 2 + WAYS[this.#next][1] * this.#glide;
    const most = Math.floor((document.documentElement.scrollHeight - innerHeight) / pitch);
    const wanted = Math.max(0, Math.min(most, Math.round(head - tall / 2)));
    const top = Math.round(scrollY / pitch);
    // No more than a few dots a frame: the page catches up, it does not jump.
    const to = top + Math.max(-4, Math.min(4, wanted - top));
    if (to !== top) scrollTo({ top: to * pitch, behavior: 'instant' });
  }

  paintDots({ base, over, cols, rows, now }) {
    if (!this.#playing) return;
    // The next frame's move is made before the page is drawn, so that the
    // page and the snake are always drawn for the same moment.
    if (!this.#frame) this.#frame = requestAnimationFrame((time) => this.#tick(time));
    // Read the page before anything of the game is drawn on it.
    this.#read(base, over, cols, rows);
    const top = (this.#top = Math.round(scrollY / this.pitch));

    // Eat the cells entered since the last frame, by what the page shows there.
    for (const [cx, cy] of this.#fresh.splice(0)) {
      const at = cy * this.#cols + cx;
      if (this.#gone[at]) continue;
      this.#gone[at] = 1;
      let ate = 0;
      for (let y = cy * CELL - top; y < cy * CELL - top + CELL; y++) {
        if (y < 0 || y >= rows) continue;
        for (let x = cx * CELL; x < cx * CELL + CELL && x < cols; x++) ate += this.#lit[y * cols + x];
      }
      const before = Math.floor(this.#score / GROW);
      this.#score += ate;
      this.#length += Math.floor(this.#score / GROW) - before;
    }

    // Where the snake has been there are no dots, whatever the page has there.
    over.fillStyle = '#000';
    const first = Math.max(0, Math.floor(top / CELL));
    const last = Math.min(this.#rows - 1, Math.ceil((top + rows) / CELL));
    for (let y = first; y <= last; y++) {
      for (let x = 0; x < this.#cols; x++) {
        if (this.#gone[y * this.#cols + x]) over.fillRect(x * CELL, y * CELL - top, CELL, CELL);
      }
    }
    // The ends of the page are walls: a line of dots where one is in sight.
    over.fillStyle = '#fff';
    if (top <= 0) over.fillRect(0, -top, cols, 1);
    const foot = this.#rows * CELL - top;
    if (foot < rows) over.fillRect(0, foot, cols, 1);
    // The snake: bright at the head, fainter to the tail.
    const flash = this.#over && Math.floor(now / 160) % 2 === 0;
    const glide = this.#glide;
    const count = this.#snake.length;
    this.#snake.forEach(([x, y], index) => {
      const level = flash ? 90 : Math.round(255 - (150 * index) / Math.max(1, count - 1));
      over.fillStyle = `rgb(${level},${level},${level})`;
      let box = [x * CELL, y * CELL - top, CELL, CELL];
      if (index === count - 1 && count > 1 && count >= this.#length && glide) {
        // The tail draws in towards the rest, by as many dots as the head has gone on.
        const [px, py] = this.#snake[count - 2];
        if (px > x) box = [box[0] + glide, box[1], CELL - glide, CELL];
        else if (px < x) box = [box[0], box[1], CELL - glide, CELL];
        else if (py > y) box = [box[0], box[1] + glide, CELL, CELL - glide];
        else box = [box[0], box[1], CELL, CELL - glide];
      }
      over.fillRect(...box);
    });
    if (glide && count) {
      // The head reaches into the next cell a dot at a time.
      const [hx, hy] = this.#snake[0];
      const [dx, dy] = WAYS[this.#next];
      over.fillStyle = flash ? 'rgb(90,90,90)' : '#fff';
      over.fillRect(
        hx * CELL + (dx > 0 ? CELL : dx < 0 ? -glide : 0),
        hy * CELL - top + (dy > 0 ? CELL : dy < 0 ? -glide : 0),
        dx ? glide : CELL,
        dy ? glide : CELL,
      );
    }

    // The score and the Stop button have a band of their own along the foot.
    const touch = matchMedia('(pointer: coarse)').matches;
    this.#words.set({
      text: this.#over
        ? `GAME OVER\nHIT ${SHORT[this.#why]}: ${this.#score} DOTS\n${touch ? 'TAP' : 'SPACE'} TO GO AGAIN`
        : `${this.#score} DOTS`,
    });
    const band = this.#over ? 39 : BAND;
    over.fillStyle = '#000';
    over.fillRect(0, rows - band, cols, band);
    over.fillStyle = '#fff';
    over.fillRect(0, rows - band, cols, 1);
    over.drawImage(this.#words.frame(now, { cols, rows, overlay: true }), 0, 0);
  }
}

if (globalThis.customElements && !customElements.get('dot-snake')) customElements.define('dot-snake', DotSnake);
