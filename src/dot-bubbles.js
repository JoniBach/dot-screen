/**
 * dot-bubbles: a bubble shooter, as rules and as an element for a page of dots.
 *
 *   <script type="module" src="./src/dot-bubbles.js"></script>
 *   <dot-page color-mode="picture">
 *     <dot-bubbles labels="JavaScript, Svelte, React, Three.js, D3"></dot-bubbles>
 *   </dot-page>
 *
 * The game is drawn in the page's own dots, in the page's own grid. Bubbles
 * come down from the top a row at a time. Aim along the dotted line and
 * shoot: the two sides and the top bounce, three or more of one colour
 * touching are popped, and any left hanging fall. It is over when the pack
 * reaches the line.
 *
 * Drag to aim and let go to shoot, or move the pointer and click. With the
 * keyboard, tab to the game: the left and right arrows aim and space shoots.
 * Each colour has a pattern of its own, so it is not told by colour alone.
 *
 * Attributes: labels (a name for each of the five colours, shown in a key
 * under the board, in order: red, yellow, green, blue, pink), every (shots
 * to a new row, default 6), and page.
 *
 *   <dot-bubbles page>Shoot this page</dot-bubbles>
 *
 * With `page` the element is a button, and the game is played on the page
 * itself. The pack comes down from the top of the window and crushes
 * whatever of the page is under it; a shot tears through the words and
 * pictures in its way, and so does a bubble as it falls. Stop, and the page
 * is as it was.
 *
 * The rules alone, with no drawing and no clock, are createBoard():
 *
 *   const board = createBoard({ across: 14, colours: 5 });
 *   board.addRow();                       // a new row at the top
 *   board.place(row, col, colour);        // -> { popped: [...], fell: [...] }
 *   board.rows                            // [[colour or null, ...], ...] top row first
 *
 * The bubbles sit in rows like a honeycomb: every other row is set half a
 * bubble to the right.
 */
import { DotPart } from './dot-ui.js';
import { textSource } from './dot-text.js';

export const SIZE = 7; // dots across a bubble
export const DROP = 6; // dots from one row down to the next
export const LEAN = 3; // dots a leaning row is set to the right

export function createBoard({ across, colours = 5, random = Math.random }) {
  const board = {
    across,
    colours,
    rows: [],
    lean: 0, // 1 when the top row is one that leans
    leans,
    centre,
    neighbours,
    addRow,
    place,
    nearestGap,
    lowest,
    colourInPlay,
    get count() {
      return board.rows.reduce((sum, row) => sum + row.filter((cell) => cell !== null).length, 0);
    },
  };
  return board;

  /** Whether a row is one of those set half a bubble to the right. */
  function leans(row) {
    return (row + board.lean) % 2 === 1;
  }

  /** The middle of a cell, in dots from the board's top left corner. */
  function centre(row, col) {
    return { x: (leans(row) ? LEAN : 0) + col * SIZE + SIZE / 2, y: row * DROP + SIZE / 2 };
  }

  /** The cells that touch a cell: two beside it, two above and two below. */
  function neighbours(row, col) {
    const side = leans(row) ? 0 : -1;
    return [
      [row, col - 1], [row, col + 1],
      [row - 1, col + side], [row - 1, col + side + 1],
      [row + 1, col + side], [row + 1, col + side + 1],
    ].filter(([r, c]) => r >= 0 && c >= 0 && c < across);
  }

  /** What is in a cell: a colour, or null. */
  function at(row, col) {
    return board.rows[row]?.[col] ?? null;
  }

  /** Push the pack down a row and fill the new top row. */
  function addRow(row = Array.from({ length: across }, () => Math.floor(random() * colours))) {
    board.rows.unshift(row.slice(0, across));
    board.lean ^= 1; // the rows already there keep their lean; the new one has the other
    return board.rows[0];
  }

  /** The empty cell nearest a place (in dots) that touches a bubble or is in the top row. */
  function nearestGap(x, y) {
    const about = Math.round((y - SIZE / 2) / DROP);
    let best = null;
    for (let row = Math.max(0, about - 2); row <= about + 2; row++) {
      for (let col = 0; col < across; col++) {
        if (at(row, col) !== null) continue;
        if (row > 0 && !neighbours(row, col).some(([r, c]) => at(r, c) !== null)) continue;
        const middle = centre(row, col);
        const far = (middle.x - x) ** 2 + (middle.y - y) ** 2;
        if (!best || far < best.far) best = { row, col, far };
      }
    }
    return best && { row: best.row, col: best.col };
  }

  /** Every cell joined to a start cell through cells that pass a test. */
  function joined(starts, test) {
    const seen = new Set();
    const found = [];
    const queue = [...starts];
    while (queue.length) {
      const [row, col] = queue.pop();
      const key = row * across + col;
      if (seen.has(key) || at(row, col) === null || !test(at(row, col))) continue;
      seen.add(key);
      found.push([row, col]);
      queue.push(...neighbours(row, col));
    }
    return found;
  }

  /**
   * Put a bubble in a cell. Three or more of its colour touching are popped,
   * and then whatever no longer hangs from the top row falls.
   */
  function place(row, col, colour) {
    while (board.rows.length <= row) board.rows.push(Array(across).fill(null));
    board.rows[row][col] = colour;
    const group = joined([[row, col]], (cell) => cell === colour);
    const popped = group.length >= 3 ? group.map(([r, c]) => ({ row: r, col: c, colour })) : [];
    for (const { row: r, col: c } of popped) board.rows[r][c] = null;

    const fell = [];
    if (popped.length) {
      const top = Array.from({ length: across }, (_, c) => [0, c]);
      const held = new Set(joined(top, () => true).map(([r, c]) => r * across + c));
      board.rows.forEach((cells, r) => {
        cells.forEach((cell, c) => {
          if (cell === null || held.has(r * across + c)) return;
          fell.push({ row: r, col: c, colour: cell });
          cells[c] = null;
        });
      });
    }
    while (board.rows.length && board.rows[board.rows.length - 1].every((cell) => cell === null)) board.rows.pop();
    return { popped, fell };
  }

  /** The lowest row with a bubble in it, or -1. */
  function lowest() {
    return board.rows.length - 1;
  }

  /** A colour that is on the board, so that every shot can be of use. */
  function colourInPlay() {
    const present = [...new Set(board.rows.flat().filter((cell) => cell !== null))];
    return present.length ? present[Math.floor(random() * present.length)] : Math.floor(random() * colours);
  }
}

// ---- the element ---------------------------------------------------------------

const HUD = 12; // rows of dots above the board for the score
const BAND = 11; // on the page: rows at the foot of the window for the score and the Stop button
const SPEED = 190; // dots a second for a bubble in flight
const LEAST = 0.14; // radians from flat: a shot cannot go sideways for ever
const INK = '#fff';
const CLEAR = '#000';

// Each colour has a pattern of smaller dots of its own.
const COLOURS = [
  { rgb: [255, 80, 80], pattern: ['.......', '.......', '.......', '.......', '.......', '.......', '.......'] },
  { rgb: [255, 220, 0], pattern: ['.......', '.......', '..###..', '..###..', '..###..', '.......', '.......'] },
  { rgb: [60, 230, 110], pattern: ['...#...', '...#...', '...#...', '#######', '...#...', '...#...', '...#...'] },
  { rgb: [90, 160, 255], pattern: ['.......', '.......', '#######', '.......', '#######', '.......', '.......'] },
  { rgb: [240, 110, 255], pattern: ['..#.#..', '..#.#..', '..#.#..', '..#.#..', '..#.#..', '..#.#..', '..#.#..'] },
];
const DISC = ['..###..', '.#####.', '#######', '#######', '#######', '.#####.', '..###..'];
const sprites = new Map();

let blotted = null;

/** The shape of a bubble in black: what one rubs out of the page as it passes. */
function blot() {
  if (blotted) return blotted;
  blotted = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
  const g = blotted.getContext('2d');
  g.fillStyle = CLEAR;
  DISC.forEach((line, y) => {
    for (let x = 0; x < SIZE; x++) if (line[x] === '#') g.fillRect(x, y, 1, 1);
  });
  return blotted;
}

/** A bubble as a small picture, at a brightness from 0 to 1. */
function sprite(colour, bright = 1) {
  const level = Math.round(bright * 8);
  const key = colour * 16 + level;
  if (sprites.has(key)) return sprites.get(key);
  const { rgb, pattern } = COLOURS[colour];
  const picture = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
  const g = picture.getContext('2d');
  DISC.forEach((line, y) => {
    for (let x = 0; x < SIZE; x++) {
      if (line[x] !== '#') continue;
      // A pattern dot is the same colour, but dark enough to be drawn small.
      const scale = (pattern[y][x] === '#' ? 0.12 : 1) * (level / 8);
      g.fillStyle = `rgb(${rgb.map((channel) => Math.round(channel * scale)).join(',')})`;
      g.fillRect(x, y, 1, 1);
    }
  });
  sprites.set(key, picture);
  return picture;
}

export class DotBubbles extends DotPart {
  static observedAttributes = ['labels', 'every'];

  #board = null;
  #state = 'ready'; // ready, playing, over
  #score = 0;
  #best = 0;
  #size = null; // the board's place within the element, in dots
  #angle = Math.PI / 2;
  #loaded = 0;
  #next = 0;
  #shot = null;
  #shots = 0;
  #every = 6;
  #added = 0;
  #effects = [];
  #tally = []; // bubbles popped or dropped, by colour
  #last = 0;
  #key = []; // the key under the board: { colour, text, x, y }
  #zoom = 1; // dots of the page to one dot of the game: 2 where there is room, for bigger bubbles
  #stage = null; // the game is drawn here at its own size, then put on the page
  #active = false; // with `page`: whether the game has the window
  #wiped = null; // with `page`: a picture of the window, black where the page has been destroyed
  #onKey = (event) => this.#keyed(event);
  #hud = textSource({ scale: 1, wrap: false, backdrop: 'none', padding: 2 });
  #message = textSource({ scale: 1, align: 'center', valign: 'middle', backdrop: 'box', margin: 3 });
  #words = textSource({ scale: 1, wrap: false, backdrop: 'none', padding: 0 });

  constructor() {
    super();
    this.attachShadow({ mode: 'open', delegatesFocus: true }).innerHTML =
      '<style>:host{display:block;position:relative;margin:0 0 calc(var(--dot,3px)*6)}' +
      ':host([hidden]){display:none!important}[hidden]{display:none!important}' +
      '.field{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;opacity:0;' +
      'touch-action:pan-y}.field.playing{touch-action:none}' +
      // On the page itself: a button to begin with, and then the whole window.
      // (In a row it keeps its button's width: a row would otherwise squeeze it.)
      ':host([page]){display:inline-block;vertical-align:top;margin:0;flex:none!important}' +
      ':host([page]) .field{position:fixed;z-index:5}' +
      '.stop{position:fixed;right:calc(var(--dot,3px)*8);bottom:calc(var(--dot,3px)*2);z-index:6;margin:0}' +
      '.say{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}</style>' +
      '<dot-button class="start" icon="play" hidden>Shoot this page</dot-button>' +
      '<button class="field" type="button" aria-label="Bubbles: a game. Left and right arrows aim, space shoots."></button>' +
      '<dot-button class="stop" icon="cross" hidden>Stop</dot-button>' +
      '<span class="say" role="status" aria-live="polite"></span>';
    this.shadowRoot.querySelector('.start').addEventListener('click', () => this.start());
    this.shadowRoot.querySelector('.stop').addEventListener('click', () => this.stop());
    try {
      this.#best = Number(localStorage.getItem('dot-bubbles:best')) || 0;
    } catch {
      // No storage: the best score lasts for this visit.
    }
    const field = this.shadowRoot.querySelector('.field');
    field.addEventListener('pointermove', (event) => this.#aimAt(event));
    field.addEventListener('pointerdown', (event) => {
      try {
        field.setPointerCapture(event.pointerId); // so that a drag off the edge is still followed
      } catch {
        // A pointer that cannot be held is followed for as long as it is over the game.
      }
      if (this.#state === 'playing') this.#aimAt(event);
    });
    // Letting go is the shot, wherever the pointer has been dragged to. (A
    // click would not do: after a drag on a touch screen there is none.)
    field.addEventListener('pointerup', (event) => {
      if (this.#state === 'playing') this.#aimAt(event);
      this.press();
    });
    // From the keyboard, space or enter on the button is a click with no pointer.
    field.addEventListener('click', (event) => {
      if (event.detail === 0) this.press();
    });
    field.addEventListener('keydown', (event) => {
      if (!this.#onPage) this.#keyed(event);
    });
    for (const type of ['focus', 'blur']) field.addEventListener(type, () => this.page?.invalidate());
  }

  connectedCallback() {
    super.connectedCallback();
    this.#arrange();
  }

  disconnectedCallback() {
    this.stop();
    super.disconnectedCallback();
  }

  attributeChangedCallback(name) {
    if (name === 'page') this.#arrange();
    super.attributeChangedCallback();
  }

  get #onPage() {
    return this.hasAttribute('page');
  }

  /** Show the parts that suit the way it is used: in its own box, or on the page. */
  #arrange() {
    const part = (name) => this.shadowRoot.querySelector(name);
    const words = this.textContent.trim();
    if (words) part('.start').textContent = words;
    part('.start').hidden = !this.#onPage || this.#active;
    part('.stop').hidden = !this.#active;
    part('.field').hidden = this.#onPage && !this.#active;
    this.page?.reorder();
  }

  /** The arrow keys aim; on the page, space shoots and Escape stops. */
  #keyed(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const turn = { ArrowLeft: 1, a: 1, ArrowRight: -1, d: -1 }[event.key];
    if (turn) {
      event.preventDefault();
      this.angle = this.#angle + turn * (event.shiftKey ? 0.01 : 0.04);
    } else if (this.#active && event.key === 'Escape') {
      this.stop();
    } else if (this.#active && (event.key === ' ' || event.key === 'ArrowUp') && !event.target.closest?.('dot-bubbles')) {
      event.preventDefault();
      this.press();
    }
  }

  /** With `page`: take the window, and play on what the page shows there. */
  start() {
    if (!this.#onPage || this.#active || !this.page) return;
    this.#active = true;
    this.dataset.scroll = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden'; // the page is held still while it is shot at
    addEventListener('keydown', this.#onKey);
    this.#arrange();
    this.#size = null;
    this.layout();
    this.#state = 'playing';
    this.#say('The game is on. Drag or use the arrow keys to aim, let go or press space to shoot. Escape stops.');
    this.shadowRoot.querySelector('.field').focus({ preventScroll: true });
  }

  /** With `page`: end the game and give the page back. */
  stop() {
    if (!this.#active) return;
    this.#active = false;
    document.documentElement.style.overflow = this.dataset.scroll ?? '';
    delete this.dataset.scroll;
    removeEventListener('keydown', this.#onKey);
    this.#wiped = null;
    this.#shot = null;
    this.#arrange();
    this.style.height = '';
    this.shadowRoot.querySelector('.say').textContent = `Stopped. Score ${this.#score}.`;
    this.shadowRoot.querySelector('.start').control?.focus({ preventScroll: true });
  }

  /** With `page`: whether the game has the window. */
  get playing() {
    return this.#active;
  }

  // On the page it is drawn over everything else, across the whole window.
  get dotLayer() {
    return this.#active ? 4 : 0;
  }

  dotBox() {
    if (!this.#onPage) return this.getBoundingClientRect();
    if (!this.#active) return null;
    return { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight };
  }

  // The page is drawn in colour while a game is on it.
  get wantsColour() {
    return !this.#onPage || this.#active;
  }

  get animated() {
    return Boolean(this.#shot) || this.#effects.length > 0;
  }

  /** 'ready', 'playing' or 'over'. */
  get state() {
    return this.#state;
  }

  get score() {
    return this.#score;
  }

  /** The rules' board: rows of colours, top row first. */
  get board() {
    return this.#board;
  }

  /** Whether a bubble is in flight. */
  get flying() {
    return Boolean(this.#shot);
  }

  /** The line of aim, in radians: half of pi is straight up. */
  get angle() {
    return this.#angle;
  }

  set angle(value) {
    this.#angle = Math.max(LEAST, Math.min(Math.PI - LEAST, Number(value) || 0));
    this.page?.invalidate();
  }

  layout() {
    const pitch = this.pitch;
    if (this.#onPage) {
      this.style.height = '';
      if (!this.#active) return;
      // The board is the window: the pack at the top, the launcher above a band at the foot.
      const zoom = (this.#zoom = Math.floor(innerWidth / pitch) >= 170 ? 2 : 1);
      const cols = Math.floor(innerWidth / pitch / zoom);
      const rows = Math.floor(innerHeight / pitch / zoom);
      const across = Math.max(6, Math.floor((cols - LEAN) / SIZE));
      const wide = across * SIZE + LEAN;
      const left = Math.floor((cols - wide) / 2);
      const foot = rows - BAND;
      const same = this.#size && this.#size.across === across && this.#size.rows === rows;
      this.#key = [];
      this.#size = { cols, rows, across, left, right: left + wide, top: 0, foot, launcher: { x: left + wide / 2, y: foot - 6 }, line: foot - 18 };
      if (!same || !this.#board) {
        this.#wiped = null;
        this.#reset('playing');
      }
      return;
    }
    const real = Math.floor(this.clientWidth / pitch);
    if (!real) return;
    // Where the page has dots to spare, each of the game's is drawn as four.
    const zoom = (this.#zoom = real >= 170 ? 2 : 1);
    const cols = Math.floor(real / zoom);
    const across = Math.max(6, Math.min(18, Math.floor((cols - 2 - LEAN) / SIZE)));
    const wide = across * SIZE + LEAN;
    const left = Math.floor((cols - wide) / 2);
    // As tall as suits its width, but leaving some of the window to scroll the page by.
    const most = Math.floor((innerHeight * 0.78) / pitch / zoom);
    const rows = Math.max(90, Math.min(most, Math.round(wide * 1.45)));

    // The key: each colour with its name, as many to a line as fit.
    const labels = (this.getAttribute('labels') ?? '').split(',').map((label) => label.trim());
    this.#key = [];
    const start = left * zoom;
    const end = (left + wide) * zoom;
    let x = start;
    let y = rows * zoom + 4;
    COLOURS.forEach((_, colour) => {
      const text = (labels[colour] ?? '').toUpperCase();
      if (!text) return;
      const width = SIZE + 3 + text.length * 6 + 6;
      if (x > start && x + width - 6 > end) {
        x = start;
        y += 11;
      }
      this.#key.push({ colour, text, x, y });
      x += width;
    });
    const total = this.#key.length ? y + 10 : rows * zoom;
    this.style.height = `${total * pitch}px`;

    const same = this.#size && this.#size.across === across && this.#size.rows === rows;
    this.#size = {
      cols,
      rows,
      across,
      left,
      right: left + wide,
      top: HUD + 1,
      foot: rows,
      launcher: { x: left + wide / 2, y: rows - 8 },
      line: rows - 20, // a bubble that hangs below this ends the game
    };
    if (!same || !this.#board) this.#reset('ready');
  }

  #reset(to) {
    const size = this.#size;
    this.#board = createBoard({ across: size.across, colours: COLOURS.length });
    // On the page the pack starts small, so that there is a page to shoot at.
    const fill = this.#onPage ? 3 : Math.max(4, Math.min(9, Math.floor((size.line - size.top) / DROP / 2.4)));
    for (let i = 0; i < fill; i++) this.#board.addRow();
    this.#score = 0;
    this.#shots = 0;
    this.#every = Math.max(3, Math.round(Number(this.getAttribute('every')) || 6));
    this.#added = 0;
    this.#shot = null;
    this.#effects = [];
    this.#tally = COLOURS.map(() => 0);
    this.#angle = Math.PI / 2;
    this.#loaded = this.#board.colourInPlay();
    this.#next = this.#board.colourInPlay();
    this.#state = to;
    this.#say();
  }

  /** Put the words on the board and tell screen readers what happened. */
  #say(event) {
    this.#hud.set({ text: `SCORE ${this.#score}` });
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const labels = (this.getAttribute('labels') ?? '').split(',').map((label) => label.trim());
    const most = this.#tally.indexOf(Math.max(...this.#tally));
    const fond = this.#tally[most] > 0 && labels[most] ? `\nMOST POPPED:\n${labels[most].toUpperCase()}` : '';
    const texts = {
      ready: `BUBBLES\nBEST ${this.#best}\n\n${touch ? 'TAP TO START\nDRAG TO AIM\nLET GO TO SHOOT' : 'CLICK TO START\nPOINT TO AIM\nCLICK TO SHOOT'}`,
      playing: '',
      over: `GAME OVER\nSCORE ${this.#score}${fond}\n\n${touch ? 'TAP' : 'CLICK'} TO PLAY AGAIN`,
    };
    this.#message.set({ text: texts[this.#state] });
    this.shadowRoot.querySelector('.field').classList.toggle('playing', this.#state === 'playing' || this.#active);
    if (event) this.shadowRoot.querySelector('.say').textContent = event;
    this.page?.invalidate();
  }

  #finish() {
    this.#state = 'over';
    this.#shot = null;
    if (this.#score > this.#best) {
      this.#best = this.#score;
      try {
        localStorage.setItem('dot-bubbles:best', String(this.#best));
      } catch {
        // Not kept.
      }
    }
    this.#say(`Game over. Score ${this.#score}. Best ${this.#best}.`);
    this.dispatchEvent(new CustomEvent('over', { detail: { score: this.#score, popped: [...this.#tally] } }));
  }

  /** Start, or play again; in a game it shoots. */
  press() {
    if (this.#state === 'playing') {
      if (this.#shot) return;
      const size = this.#size;
      this.#shot = { x: size.launcher.x, y: size.launcher.y, dx: Math.cos(this.#angle), dy: -Math.sin(this.#angle), colour: this.#loaded };
      this.#loaded = this.#next;
      this.#next = this.#board.colourInPlay();
      this.#last = performance.now();
    } else {
      if (this.#state === 'over') this.#reset('playing');
      this.#state = 'playing';
      this.#say();
    }
    this.page?.invalidate();
  }

  #aimAt(event) {
    const size = this.#size;
    if (!size) return;
    const box = this.#onPage ? { left: 0, top: 0 } : this.getBoundingClientRect();
    const x = (event.clientX - box.left) / this.pitch / this.#zoom;
    const y = (event.clientY - box.top) / this.pitch / this.#zoom;
    const to = Math.atan2(size.launcher.y - y, x - size.launcher.x);
    this.angle = to < -Math.PI / 2 ? Math.PI : to < 0 ? 0 : to;
  }

  /** Move a bubble one dot along its way. Returns where it lands, or 'gone', or nothing yet. */
  #fly(ball) {
    const size = this.#size;
    const board = this.#board;
    ball.x += ball.dx;
    ball.y += ball.dy;
    const half = SIZE / 2;
    // The two sides and the top are walls that bounce.
    if (ball.x < size.left + half) {
      ball.x = 2 * (size.left + half) - ball.x;
      ball.dx = -ball.dx;
    } else if (ball.x > size.right - half) {
      ball.x = 2 * (size.right - half) - ball.x;
      ball.dx = -ball.dx;
    }
    // The pack: touching any bubble stops it there.
    const row = Math.round((ball.y - size.top - half) / DROP);
    for (let r = Math.max(0, row - 1); r <= row + 1; r++) {
      const cells = board.rows[r];
      if (!cells) continue;
      for (let c = 0; c < cells.length; c++) {
        if (cells[c] === null) continue;
        const middle = board.centre(r, c);
        const far = (middle.x + size.left - ball.x) ** 2 + (middle.y + size.top - ball.y) ** 2;
        if (far < (SIZE - 1.2) ** 2) return board.nearestGap(ball.x - size.left, ball.y - size.top) ?? 'gone';
      }
    }
    if (ball.y < size.top + half) {
      ball.y = 2 * (size.top + half) - ball.y;
      ball.dy = -ball.dy;
    }
    if (ball.y > size.foot + SIZE) return 'gone'; // back down past the launcher
    return null;
  }

  /** The bubble has stopped: put it in the pack and see what goes. */
  #land(cell, now) {
    const board = this.#board;
    const colour = this.#shot.colour;
    this.#shot = null;
    if (cell !== 'gone') {
      const { popped, fell } = board.place(cell.row, cell.col, colour);
      for (const bubble of popped) this.#effects.push({ ...bubble, ...board.centre(bubble.row, bubble.col), born: now, falls: false });
      for (const bubble of fell) this.#effects.push({ ...bubble, ...board.centre(bubble.row, bubble.col), born: now, falls: true });
      for (const bubble of [...popped, ...fell]) this.#tally[bubble.colour]++;
      this.#score += popped.length * 10 + fell.length * 20;
      if (popped.length) {
        this.#say(`Popped ${popped.length}${fell.length ? `, and ${fell.length} fell` : ''}. Score ${this.#score}.`);
      }
    }
    if (board.count === 0) {
      // A cleared board is refilled, with a prize.
      this.#score += 100;
      for (let i = 0; i < 4; i++) board.addRow();
      this.#shots = 0;
    } else if (++this.#shots >= this.#every) {
      this.#shots = 0;
      board.addRow();
      this.#added++;
      if (this.#added % 4 === 0 && this.#every > 3) this.#every--; // the rows come quicker as the game goes on
    }
    // The colours in hand must still be on the board.
    const present = new Set(board.rows.flat().filter((c) => c !== null));
    if (!present.has(this.#loaded)) this.#loaded = board.colourInPlay();
    if (!present.has(this.#next)) this.#next = board.colourInPlay();
    this.#say();
    if (this.#size.top + board.lowest() * DROP + SIZE > this.#size.line) this.#finish();
  }

  paintDots({ over: page, now }) {
    const size = this.#size;
    if (!size || !this.#board) return;
    const { cols, rows } = size;
    const stage = (this.#stage ??= document.createElement('canvas'));
    if (stage.width !== cols || stage.height !== rows) Object.assign(stage, { width: cols, height: rows });
    const over = stage.getContext('2d');
    const onPage = this.#onPage;
    const { left, right, top, launcher, line } = size;
    const board = this.#board;
    const grey = (level) => `rgb(${level},${level},${level})`;

    // On the page, whatever a bubble touches is destroyed and stays so:
    // this picture of the window is black wherever one has been.
    let wipe = null;
    if (onPage) {
      const wiped = (this.#wiped ??= Object.assign(document.createElement('canvas'), { width: cols, height: rows }));
      if (wiped.width !== cols || wiped.height !== rows) Object.assign(wiped, { width: cols, height: rows });
      wipe = wiped.getContext('2d');
      wipe.fillStyle = CLEAR;
    }

    // Move the bubble in flight, a dot at a time; on the page it tears through what is in its way.
    const passed = Math.min(50, now - this.#last);
    this.#last = now;
    for (let moved = (SPEED * passed) / 1000; moved > 0 && this.#shot && this.#state === 'playing'; moved -= 1) {
      const cell = this.#fly(this.#shot);
      if (wipe) wipe.drawImage(blot(), Math.round(this.#shot.x - SIZE / 2), Math.round(this.#shot.y - SIZE / 2));
      if (cell) this.#land(cell, now);
    }

    if (onPage) {
      // The pack crushes the page under it, and a falling bubble what it falls through.
      board.rows.forEach((cells, r) => {
        cells.forEach((colour, c) => {
          if (colour === null) return;
          const middle = board.centre(r, c);
          wipe.fillRect(left + middle.x - SIZE / 2, top + middle.y - SIZE / 2, SIZE, SIZE);
        });
      });
      for (const effect of this.#effects) {
        if (!effect.falls) continue;
        const age = Math.max(0, now - effect.born) / 500;
        wipe.drawImage(blot(), left + effect.x - SIZE / 2, Math.round(top + effect.y - SIZE / 2 + age * age * 60));
      }
      over.clearRect(0, 0, cols, rows); // the page shows through wherever the game is not
      over.drawImage(this.#wiped, 0, 0);
      over.fillStyle = grey(60);
      for (let x = left; x < right; x += 2) over.fillRect(x, line, 1, 1);
    } else {
      over.fillStyle = CLEAR;
      over.fillRect(0, 0, cols, rows);
      // The three walls, the line the pack must not reach, and the shots left before a new row.
      over.fillStyle = grey(150);
      over.fillRect(left - 1, top - 1, right - left + 2, 1);
      over.fillRect(left - 1, top - 1, 1, size.rows - top + 1);
      over.fillRect(right, top - 1, 1, size.rows - top + 1);
      over.fillRect(left - 1, size.rows - 1, right - left + 2, 1);
      over.fillStyle = grey(30);
      for (let x = left; x < right; x += 2) over.fillRect(x, line, 1, 1);
      over.fillStyle = INK;
      for (let i = 0; i < this.#every - this.#shots; i++) over.fillRect(right - 3 - i * 4, 4, 3, 3);
      over.drawImage(this.#hud.frame(now, { cols, rows: HUD, overlay: true }), Math.max(0, left - 2), 0);
    }

    // The pack.
    board.rows.forEach((cells, r) => {
      cells.forEach((colour, c) => {
        if (colour === null) return;
        const middle = board.centre(r, c);
        over.drawImage(sprite(colour), left + middle.x - SIZE / 2, top + middle.y - SIZE / 2);
      });
    });

    // Popped bubbles fade where they were; fallen ones drop as they fade.
    this.#effects = this.#effects.filter((effect) => now - effect.born < (effect.falls ? 500 : 220));
    for (const effect of this.#effects) {
      const age = Math.max(0, now - effect.born) / (effect.falls ? 500 : 220);
      const down = effect.falls ? age * age * 60 : 0;
      over.drawImage(
        sprite(effect.colour, Math.max(0.12, 1 - age)),
        left + effect.x - SIZE / 2,
        Math.round(top + effect.y - SIZE / 2 + down),
      );
    }

    if (this.#state !== 'over') {
      if (!this.#shot) {
        // The line of aim: where a shot would go, walls and all, as small dots.
        const ghost = { x: launcher.x, y: launcher.y, dx: Math.cos(this.#angle), dy: -Math.sin(this.#angle) };
        over.fillStyle = grey(70);
        for (let step = 0; step < 900; step++) {
          if (this.#fly(ghost)) break;
          if (step > 5 && step % 4 === 0) over.fillRect(Math.round(ghost.x - 0.5), Math.round(ghost.y - 0.5), 1, 1);
        }
        over.drawImage(sprite(this.#loaded), Math.round(launcher.x - SIZE / 2), Math.round(launcher.y - SIZE / 2));
      } else {
        over.drawImage(sprite(this.#shot.colour), Math.round(this.#shot.x - SIZE / 2), Math.round(this.#shot.y - SIZE / 2));
      }
      // The next bubble waits at the side.
      over.drawImage(sprite(this.#next, 0.5), left + 2, Math.round(launcher.y - SIZE / 2));
    }
    if (onPage) {
      // The score, the shots left before a new row, and the Stop button have a band along the foot.
      over.fillStyle = CLEAR;
      over.fillRect(0, size.foot, cols, rows - size.foot);
      over.fillStyle = INK;
      over.fillRect(0, size.foot, cols, 1);
      over.drawImage(this.#hud.frame(now, { cols, rows: BAND, overlay: true }), 0, size.foot + 1);
      const after = 4 + `SCORE ${this.#score}`.length * 6 + 4;
      for (let i = 0; i < this.#every - this.#shots; i++) over.fillRect(after + i * 4, size.foot + 5, 3, 3);
    }
    // Keyboard focus is shown as a second line inside the walls.
    if (!onPage && this.shadowRoot.activeElement?.matches(':focus-visible')) {
      over.fillStyle = INK;
      over.fillRect(left + 1, top + 1, right - left - 2, 1);
      over.fillRect(left + 1, size.rows - 3, right - left - 2, 1);
    }
    if (this.#state !== 'playing') {
      over.drawImage(this.#message.frame(now, { cols: right - left, rows: size.foot - top, overlay: true }), left, top);
    }

    page.imageSmoothingEnabled = false;
    page.drawImage(stage, 0, 0, cols * this.#zoom, rows * this.#zoom);

    // The key: what each colour stands for.
    for (const entry of this.#key) {
      page.drawImage(sprite(entry.colour), entry.x, entry.y);
      this.#words.set({ text: entry.text });
      page.drawImage(this.#words.frame(now, { cols: entry.text.length * 6, rows: 9, overlay: true }), entry.x + SIZE + 3, entry.y);
    }
  }
}

if (globalThis.customElements && !customElements.get('dot-bubbles')) customElements.define('dot-bubbles', DotBubbles);
