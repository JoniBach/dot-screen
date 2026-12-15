/**
 * dot-text: text for a dot screen, set in a 5 x 7 dot matrix font (with
 * descenders, as a 9-pin printer has) where every font pixel is exactly one dot. Use it as the source of a dotScreen:
 *
 *   import { dotScreen, textSource } from './dot-screen.js';
 *   const text = textSource({ text: 'Hello', speed: 30 });
 *   dotScreen(canvas, { source: text, cell: 3 });
 *   text.text = 'Hello again';
 *
 * Or lay it over a picture: dotScreen(canvas, { source: video, overlay: text }).
 */

// The classic 5 x 7 character-display font, ASCII 32 to 126, then a box for
// anything else. Five values per glyph, one per column; bit 0 is the top row.
// prettier-ignore
const FONT = new Uint16Array([
  0x00,0x00,0x00,0x00,0x00, 0x00,0x00,0x5F,0x00,0x00, 0x00,0x07,0x00,0x07,0x00, 0x14,0x7F,0x14,0x7F,0x14, //   ! " #
  0x24,0x2A,0x7F,0x2A,0x12, 0x23,0x13,0x08,0x64,0x62, 0x36,0x49,0x55,0x22,0x50, 0x00,0x05,0x03,0x00,0x00, // $ % & '
  0x00,0x1C,0x22,0x41,0x00, 0x00,0x41,0x22,0x1C,0x00, 0x14,0x08,0x3E,0x08,0x14, 0x08,0x08,0x3E,0x08,0x08, // ( ) * +
  0x00,0x50,0x30,0x00,0x00, 0x08,0x08,0x08,0x08,0x08, 0x00,0x60,0x60,0x00,0x00, 0x20,0x10,0x08,0x04,0x02, // , - . /
  0x3E,0x51,0x49,0x45,0x3E, 0x00,0x42,0x7F,0x40,0x00, 0x42,0x61,0x51,0x49,0x46, 0x21,0x41,0x45,0x4B,0x31, // 0 1 2 3
  0x18,0x14,0x12,0x7F,0x10, 0x27,0x45,0x45,0x45,0x39, 0x3C,0x4A,0x49,0x49,0x30, 0x01,0x71,0x09,0x05,0x03, // 4 5 6 7
  0x36,0x49,0x49,0x49,0x36, 0x06,0x49,0x49,0x29,0x1E, 0x00,0x36,0x36,0x00,0x00, 0x00,0x56,0x36,0x00,0x00, // 8 9 : ;
  0x08,0x14,0x22,0x41,0x00, 0x14,0x14,0x14,0x14,0x14, 0x00,0x41,0x22,0x14,0x08, 0x02,0x01,0x51,0x09,0x06, // < = > ?
  0x32,0x49,0x79,0x41,0x3E, 0x7E,0x11,0x11,0x11,0x7E, 0x7F,0x49,0x49,0x49,0x36, 0x3E,0x41,0x41,0x41,0x22, // @ A B C
  0x7F,0x41,0x41,0x22,0x1C, 0x7F,0x49,0x49,0x49,0x41, 0x7F,0x09,0x09,0x09,0x01, 0x3E,0x41,0x49,0x49,0x7A, // D E F G
  0x7F,0x08,0x08,0x08,0x7F, 0x00,0x41,0x7F,0x41,0x00, 0x20,0x40,0x41,0x3F,0x01, 0x7F,0x08,0x14,0x22,0x41, // H I J K
  0x7F,0x40,0x40,0x40,0x40, 0x7F,0x02,0x0C,0x02,0x7F, 0x7F,0x04,0x08,0x10,0x7F, 0x3E,0x41,0x41,0x41,0x3E, // L M N O
  0x7F,0x09,0x09,0x09,0x06, 0x3E,0x41,0x51,0x21,0x5E, 0x7F,0x09,0x19,0x29,0x46, 0x46,0x49,0x49,0x49,0x31, // P Q R S
  0x01,0x01,0x7F,0x01,0x01, 0x3F,0x40,0x40,0x40,0x3F, 0x1F,0x20,0x40,0x20,0x1F, 0x3F,0x40,0x38,0x40,0x3F, // T U V W
  0x63,0x14,0x08,0x14,0x63, 0x07,0x08,0x70,0x08,0x07, 0x61,0x51,0x49,0x45,0x43, 0x00,0x7F,0x41,0x41,0x00, // X Y Z [
  0x02,0x04,0x08,0x10,0x20, 0x00,0x41,0x41,0x7F,0x00, 0x04,0x02,0x01,0x02,0x04, 0x40,0x40,0x40,0x40,0x40, // \ ] ^ _
  0x00,0x01,0x02,0x04,0x00, 0x20,0x54,0x54,0x54,0x78, 0x7F,0x48,0x44,0x44,0x38, 0x38,0x44,0x44,0x44,0x20, // ` a b c
  0x38,0x44,0x44,0x48,0x7F, 0x38,0x54,0x54,0x54,0x18, 0x08,0x7E,0x09,0x01,0x02, 0x0C,0x52,0x52,0x52,0x3E, // d e f g
  0x7F,0x08,0x04,0x04,0x78, 0x00,0x44,0x7D,0x40,0x00, 0x20,0x40,0x44,0x3D,0x00, 0x7F,0x10,0x28,0x44,0x00, // h i j k
  0x00,0x41,0x7F,0x40,0x00, 0x7C,0x04,0x18,0x04,0x78, 0x7C,0x08,0x04,0x04,0x78, 0x38,0x44,0x44,0x44,0x38, // l m n o
  0x7C,0x14,0x14,0x14,0x08, 0x08,0x14,0x14,0x18,0x7C, 0x7C,0x08,0x04,0x04,0x08, 0x48,0x54,0x54,0x54,0x20, // p q r s
  0x04,0x3F,0x44,0x40,0x20, 0x3C,0x40,0x40,0x20,0x7C, 0x1C,0x20,0x40,0x20,0x1C, 0x3C,0x40,0x30,0x40,0x3C, // t u v w
  0x44,0x28,0x10,0x28,0x44, 0x0C,0x50,0x50,0x50,0x3C, 0x44,0x64,0x54,0x4C,0x44, 0x00,0x08,0x36,0x41,0x00, // x y z {
  0x00,0x00,0x7F,0x00,0x00, 0x00,0x41,0x36,0x08,0x00, 0x08,0x04,0x08,0x10,0x08, 0x7F,0x41,0x41,0x41,0x7F, // | } ~ box
]);

// That font squeezes g, j, p, q and y above the baseline, which reads badly in
// running text. These versions hang two rows below it, as a 9-pin printer does;
// the comma and semicolon drop one row to match.
// prettier-ignore
const DESCENDERS = {
  g: [0x0B8, 0x144, 0x144, 0x144, 0x0FC],
  j: [0x080, 0x100, 0x104, 0x0FD, 0x000],
  p: [0x1FC, 0x044, 0x044, 0x044, 0x038],
  q: [0x038, 0x044, 0x044, 0x044, 0x1FC],
  y: [0x0BC, 0x140, 0x140, 0x140, 0x0FC],
  ',': [0x000, 0x0A0, 0x060, 0x000, 0x000],
  ';': [0x000, 0x0A6, 0x066, 0x000, 0x000],
};
for (const [char, columns] of Object.entries(DESCENDERS)) {
  FONT.set(columns, (char.charCodeAt(0) - 32) * 5);
}

const GLYPH_WIDTH = 5;
const GLYPH_HEIGHT = 7; // above the baseline
const DESCENT = 2; // rows g, j, p, q and y hang below it
const BOX = 127;

const DEFAULTS = {
  text: '',
  scale: 1, // dots per font pixel: 1 is the smallest, densest text
  weight: 'normal', // 'bold' thickens the strokes, at scale 2 and above
  speed: 0, // characters printed per second; 0 shows the text at once
  align: 'left', // 'left' | 'center' | 'right'
  valign: 'top', // 'top' | 'middle' | 'bottom'
  backdrop: 'outline', // over a picture: 'outline' | 'box' | 'none'
  margin: null, // dots the backdrop clears round the text; null = scale + 1
  wrap: true, // break lines between words to fit the screen
  follow: true, // when the text is too long, show the end (as paper feeds)
  cursor: false, // a blinking block after the last printed character
  padding: 2, // dots left empty round the edge
  letterSpacing: 1, // font pixels between characters
  lineSpacing: 3, // font pixels between lines; descenders use two of them
};

// Characters the font lacks, written with ones it has.
const SUBSTITUTES = {
  '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"',
  '–': '-', '—': '-', '−': '-', '…': '...', ' ': ' ', '•': '*',
  '×': 'x', '÷': '/', '«': '<<', '»': '>>', 'ß': 'ss', 'æ': 'ae',
  'Æ': 'AE', 'ø': 'o', 'Ø': 'O', 'œ': 'oe', 'Œ': 'OE', '\t': '  ',
};

/** Reduce any text to line breaks and the characters the font can print. */
export function printable(text) {
  let out = '';
  const plain = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, ''); // accents: é prints as e
  for (const char of plain) {
    if (char in SUBSTITUTES) out += SUBSTITUTES[char];
    else if (char === '\n' || (char >= ' ' && char <= '~')) out += char;
    else out += String.fromCharCode(BOX);
  }
  return out;
}

/**
 * Break text into lines of at most `width` characters, between words where it
 * can. Returns [start, end) index pairs into the text.
 */
export function wrapLines(text, width, wrap = true) {
  const lines = [];
  const max = Math.max(1, width);
  let start = 0;
  while (start <= text.length) {
    let stop = text.indexOf('\n', start);
    if (stop === -1) stop = text.length;
    if (!wrap || stop === start) {
      lines.push([start, stop]);
    } else {
      let i = start;
      while (i < stop) {
        let end = Math.min(i + max, stop);
        let atSpace = false;
        if (end < stop) {
          const space = text.lastIndexOf(' ', end);
          if (space > i) {
            end = space;
            atSpace = true;
          }
        }
        lines.push([i, end]);
        i = end;
        if (atSpace) while (i < stop && text[i] === ' ') i++;
      }
    }
    start = stop + 1;
  }
  return lines;
}

/**
 * Text as a source for dotScreen. Change it with `source.text = '…'`,
 * `source.print('more')` or `source.set({ scale: 2 })`.
 * @param {object | string} [options] see DEFAULTS, or just the text
 */
export function textSource(options = {}) {
  const o = { ...DEFAULTS, ...(typeof options === 'string' ? { text: options } : options) };
  let text = printable(o.text);
  let shown = o.speed > 0 ? 0 : Infinity; // characters printed so far
  let cols = 0;
  let rows = 0;
  let canvas = null;
  let ctx = null;
  let lines = [[0, 0]];
  let lastTime = null;
  let dirty = true;
  let drawnKey = '';
  let over = false; // drawn over a picture, so the page is clear

  function setText(value) {
    const next = printable(value);
    if (next === text) return;
    if (o.speed > 0) {
      // Keep what is already printed and still the same; print the rest.
      let same = 0;
      const limit = Math.min(next.length, text.length, shown);
      while (same < limit && next[same] === text[same]) same++;
      shown = same;
    }
    text = next;
    o.text = value;
    dirty = true;
  }

  function measure() {
    const advance = (GLYPH_WIDTH + o.letterSpacing) * o.scale;
    const lineAdvance = (GLYPH_HEIGHT + o.lineSpacing) * o.scale;
    const inner = cols - o.padding * 2;
    return {
      advance,
      lineAdvance,
      perLine: Math.max(1, Math.floor((inner + o.letterSpacing * o.scale) / advance)),
      visible: Math.max(
        1,
        Math.floor(
          (rows - o.padding * 2 + (o.lineSpacing - DESCENT) * o.scale) / lineAdvance,
        ),
      ),
    };
  }

  function draw(count, cursorOn) {
    const m = measure();
    if (dirty) lines = wrapLines(text, m.perLine, o.wrap);

    // The line being printed, and the first line that still fits above it.
    let current = 0;
    while (current < lines.length - 1 && lines[current + 1][0] <= count) current++;
    const first = o.follow ? Math.max(0, current - m.visible + 1) : 0;
    const last = Math.min(lines.length, first + m.visible);

    // As the whole screen the page is solid black. Over a picture it is
    // clear, with black only where the backdrop keeps the picture away.
    const INK = 0xffffffff;
    const CLEAR = 0xff000000;
    const image = ctx.createImageData(cols, rows);
    const data = new Uint32Array(image.data.buffer);
    if (!over) data.fill(CLEAR);
    const size = o.scale;
    // Bold: each stroke is half as wide again, into the gap beside it.
    const extra = o.weight === 'bold' && size >= 2 ? Math.max(1, Math.floor(size / 2)) : 0;
    const wanted = o.margin === null || o.margin === '' ? NaN : Number(o.margin);
    const margin = Number.isFinite(wanted) ? Math.max(0, Math.round(wanted)) : size + 1;
    const inked = over && o.backdrop === 'outline' ? [] : null;
    const block = (x, y, w, h, colour) => {
      const x1 = Math.min(cols, x + w);
      const y1 = Math.min(rows, y + h);
      for (let py = Math.max(0, y); py < y1; py++) {
        for (let px = Math.max(0, x); px < x1; px++) {
          data[py * cols + px] = colour;
          if (inked && colour === INK) inked.push(py * cols + px);
        }
      }
    };

    const height = (last - first) * m.lineAdvance - o.lineSpacing * size;
    let top = o.padding;
    if (o.valign === 'middle') top = Math.floor((rows - height) / 2);
    else if (o.valign === 'bottom') top = rows - o.padding - height - DESCENT * size;

    for (let n = first; n < last; n++) {
      const [start, end] = lines[n];
      const width = (end - start) * m.advance - o.letterSpacing * size;
      let x0 = o.padding;
      if (o.align === 'center') x0 = Math.floor((cols - width) / 2);
      else if (o.align === 'right') x0 = cols - o.padding - width;
      const y0 = top + (n - first) * m.lineAdvance;
      const printed = Math.min(end, count) - start;
      const cursorHere = cursorOn && n === current;

      if (over && o.backdrop === 'box' && (printed > 0 || cursorHere)) {
        const cells = Math.max(printed, 0) + (cursorHere ? 1 : 0);
        block(
          x0 - margin,
          y0 - margin,
          cells * m.advance - o.letterSpacing * size + margin * 2,
          (GLYPH_HEIGHT + DESCENT) * size + margin * 2,
          CLEAR,
        );
      }
      for (let i = start; i < end && i < count; i++) {
        const glyph = (text.charCodeAt(i) - 32) * GLYPH_WIDTH;
        const x = x0 + (i - start) * m.advance;
        for (let gx = 0; gx < GLYPH_WIDTH; gx++) {
          const bits = FONT[glyph + gx];
          for (let gy = 0; bits >> gy; gy++) {
            if ((bits >> gy) & 1) block(x + gx * size, y0 + gy * size, size + extra, size, INK);
          }
        }
      }
      if (cursorHere) {
        const at = Math.min(Math.max(count, start), end) - start;
        block(x0 + at * m.advance, y0, GLYPH_WIDTH * size, GLYPH_HEIGHT * size, INK);
      }
    }

    if (inked) {
      // Keep the picture's dots off the letters: clear a margin round the ink.
      const reach = margin;
      for (const at of inked) {
        const px = at % cols;
        const py = (at - px) / cols;
        for (let dy = -reach; dy <= reach; dy++) {
          const y = py + dy;
          if (y < 0 || y >= rows) continue;
          for (let dx = -reach; dx <= reach; dx++) {
            const x = px + dx;
            if (x >= 0 && x < cols && data[y * cols + x] === 0) data[y * cols + x] = CLEAR;
          }
        }
      }
    }
    ctx.putImageData(image, 0, 0);
    dirty = false;
  }

  const source = {
    animated: true,

    /** dotScreen calls this each frame with the time and its grid size. */
    frame(now = performance.now(), grid) {
      const wantCols = Math.max(1, Math.round(grid?.cols ?? (cols || 120)));
      const wantRows = Math.max(1, Math.round(grid?.rows ?? (rows || 60)));
      if (!canvas || wantCols !== cols || wantRows !== rows) {
        cols = wantCols;
        rows = wantRows;
        canvas =
          typeof OffscreenCanvas === 'function'
            ? new OffscreenCanvas(cols, rows)
            : Object.assign(document.createElement('canvas'), { width: cols, height: rows });
        ctx = canvas.getContext('2d', { willReadFrequently: true }); // kept in ordinary memory: it is copied about a lot
        dirty = true;
      }
      if (lastTime !== null && shown < text.length && o.speed > 0 && now > lastTime) {
        shown = Math.min(text.length, shown + ((now - lastTime) / 1000) * o.speed);
      }
      lastTime = now;

      const count = Math.min(text.length, Math.floor(shown));
      const cursorOn = Boolean(o.cursor) && (count < text.length || Math.floor(now / 500) % 2 === 0);
      if (Boolean(grid?.overlay) !== over) {
        over = Boolean(grid?.overlay);
        dirty = true;
      }
      const key = `${count}|${cursorOn}`;
      if (dirty || key !== drawnKey) {
        draw(count, cursorOn);
        drawnKey = key;
      }
      return canvas;
    },

    /** Change options: { text, scale, speed, align, wrap, follow, cursor, … }. */
    set(changes = {}) {
      const { text: nextText, ...rest } = changes;
      Object.assign(o, rest);
      o.scale = Math.max(1, Math.round(Number(o.scale) || 1));
      o.speed = Math.max(0, Number(o.speed) || 0);
      if (o.speed === 0) shown = Infinity;
      if ('text' in changes) setText(nextText);
      dirty = true;
      return source;
    },

    /** Add to the end of the text, as a printer would. */
    print(more) {
      setText(String(o.text ?? '') + more);
      return source;
    },

    /** Print the whole text again from the start. */
    restart() {
      shown = o.speed > 0 ? 0 : Infinity;
      dirty = true;
      return source;
    },

    get text() {
      return o.text;
    },
    set text(value) {
      setText(value);
    },
    get options() {
      return { ...o };
    },
    /** The lines as laid out on the last frame. */
    get lines() {
      return lines.map(([start, end]) => text.slice(start, end));
    },
    /** How many characters are printed so far. */
    get printed() {
      return Math.min(text.length, Math.floor(shown));
    },
    /** True while characters are still being printed. */
    get printing() {
      return shown < text.length;
    },
    get width() {
      return cols;
    },
    get height() {
      return rows;
    },
  };

  source.set({});
  return source;
}

export default textSource;
