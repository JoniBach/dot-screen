// Browser tests, run in headless Chrome:  npm test
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

// playwright-core drives the Chrome already installed; set CHROME to another binary.
const { chromium } = createRequire(import.meta.url)('playwright-core');

/** A tiny animated GIF: one solid 8x8 frame per palette index given. */
function makeGif(frameColours, delayCs = 20) {
  const bytes = [];
  const push = (...values) => bytes.push(...values);
  const word = (n) => [n & 255, n >> 8];
  push(...Buffer.from('GIF89a'), ...word(8), ...word(8), 0x81, 0, 0);
  push(0, 0, 0, 255, 255, 255, 128, 128, 128, 0, 0, 0); // black, white, grey
  push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0); // loop
  for (const colour of frameColours) {
    push(0x21, 0xf9, 4, 0, ...word(delayCs), 0, 0);
    push(0x2c, ...word(0), ...word(0), ...word(8), ...word(8), 0);
    // LZW with a clear code before every pixel, so codes stay 3 bits wide.
    const codes = [];
    for (let i = 0; i < 64; i++) codes.push(4, colour);
    codes.push(5);
    const data = [];
    let acc = 0;
    let bits = 0;
    for (const code of codes) {
      acc |= code << bits;
      bits += 3;
      while (bits >= 8) {
        data.push(acc & 255);
        acc >>= 8;
        bits -= 8;
      }
    }
    if (bits) data.push(acc & 255);
    push(2, data.length, ...data, 0);
  }
  push(0x3b);
  return bytes;
}

const server = await serve(0);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }),
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const results = [];
let failed = 0;
let kind = ''; // renderer under test: 'webgl' or '2d'

async function test(name, body) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  try {
    const note = await body(page);
    assert.deepEqual(errors, [], 'page errors');
    results.push(`ok   ${kind ? `[${kind}] ` : ''}${name}${note ? ` (${note})` : ''}`);
  } catch (error) {
    failed++;
    results.push(`FAIL ${kind ? `[${kind}] ` : ''}${name}\n     ${String(error.message).replace(/\n/g, '\n     ')}`);
  } finally {
    await page.close();
  }
}

/** Open the blank page with helpers for building screens and reading them. */
async function blank(page) {
  await page.goto(`${base}/test/blank.html`);
  await page.evaluate(async (renderer) => {
    const lib = await import('/src/dot-screen.js');
    Object.assign(window, lib);
    window.RENDERER = renderer;
    window.solid = (...greys) => {
      // A source canvas with equal vertical bands of the given grey levels.
      const c = document.createElement('canvas');
      c.width = greys.length * 20;
      c.height = 20;
      const g = c.getContext('2d');
      greys.forEach((grey, i) => {
        g.fillStyle = `rgb(${grey},${grey},${grey})`;
        g.fillRect(i * 20, 0, 20, 20);
      });
      return c;
    };
    window.make = (options, width = 200, height = 100) => {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = `display:block;width:${width}px;height:${height}px`;
      document.body.append(canvas);
      const screen = window.dotScreen(canvas, {
        pixelRatio: 1,
        cell: 10,
        animate: false,
        renderer,
        preserve: true,
        ...options,
      });
      if (screen.renderer !== renderer) throw new Error(`got the ${screen.renderer} renderer`);
      return screen;
    };
    // Copy the screen to a 2D canvas, so both renderers are read the same way.
    window.snap = (screen) => {
      const copy = document.createElement('canvas');
      copy.width = screen.canvas.width;
      copy.height = screen.canvas.height;
      const g = copy.getContext('2d', { willReadFrequently: true });
      g.drawImage(screen.canvas, 0, 0);
      return g;
    };
    window.red = (screen, x, y) => window.snap(screen).getImageData(x, y, 1, 1).data[0];
    window.coverage = (screen, x, y, w, h) => {
      const { data } = window.snap(screen).getImageData(x, y, w, h);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i];
      return sum / 255 / (w * h);
    };
  }, kind);
}

await test('demo page animates without errors', async (page) => {
  await page.goto(`${base}/demo/`);
  await page.waitForFunction(() => window.screenApi?.running);
  await page.waitForTimeout(600);
  const info = await page.evaluate(() => {
    const s = window.screenApi;
    const c = document.createElement('canvas');
    c.width = s.canvas.width;
    c.height = s.canvas.height;
    s.render(); // a WebGL canvas can only be read straight after drawing
    c.getContext('2d').drawImage(s.canvas, 0, 0);
    const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 128) lit++;
    return { lit: lit / (data.length / 4), grid: s.grid, w: c.width, h: c.height, renderer: s.renderer };
  });
  assert.equal(info.w, 1280);
  assert.equal(info.h, 720);
  assert.ok(info.lit > 0.02 && info.lit < 0.9, `lit fraction ${info.lit}`);
  await page.screenshot({ path: process.env.SHOT || '/tmp/dot-screen-demo.png' });
  assert.equal(info.renderer, 'webgl');
  return `${info.grid.dots} dots, ${info.renderer}`;
});

for (kind of ['webgl', '2d']) {
await test('colour mode: dots take the colour of the picture', async (page) => {
  await blank(page);
  const out = await page.evaluate(() => {
    // dark red, bright green, grey, and a white-on-clear overlay mark
    const source = document.createElement('canvas');
    source.width = 60;
    source.height = 20;
    const g = source.getContext('2d');
    ['rgb(128,0,0)', 'rgb(0,255,0)', 'rgb(128,128,128)'].forEach((c, n) => {
      g.fillStyle = c;
      g.fillRect(n * 20, 0, 20, 20);
    });
    const s = make({ source, fit: 'fill', cell: 20, colorMode: 'picture', color: '#0000ff' }, 600, 200);
    const pixel = (x, y) => [...snap(s).getImageData(x, y, 1, 1).data.slice(0, 3)];
    const out = { red: pixel(10, 10), green: pixel(210, 10), grey: pixel(410, 10) };
    out.redSmaller = coverage(s, 0, 0, 200, 200) < 0.5 * (Math.PI / 4) * 0.81 + 0.03;
    const svg = new DOMParser().parseFromString(s.toSVG(), 'image/svg+xml');
    out.svgFills = [...new Set([...svg.querySelectorAll('circle')].map((c) => c.getAttribute('fill')))];

    // an overlay: white takes the dot colour, a colour keeps its own
    const mark = new OffscreenCanvas(30, 10);
    const m = mark.getContext('2d');
    m.fillStyle = '#fff';
    m.fillRect(0, 0, 1, 1);
    m.fillStyle = 'rgb(200,100,0)';
    m.fillRect(1, 0, 1, 1);
    s.set({ overlay: mark });
    s.render();
    out.overlay = [pixel(10, 10), pixel(30, 10)];

    s.set({ overlay: null, invert: true });
    s.render();
    out.inverted = pixel(10, 10); // ink on paper keeps the picture's own colour
    s.set({ invert: false, colorMode: 'mono' });
    s.render();
    out.mono = pixel(210, 10);
    return out;
  });
  assert.deepEqual(out.red, [255, 0, 0], 'a dark red is a small dot of full red');
  assert.equal(out.redSmaller, true);
  assert.deepEqual(out.green, [0, 255, 0]);
  assert.deepEqual(out.grey, [0, 0, 255], 'grey has no colour of its own: it takes the dot colour');
  assert.deepEqual(out.svgFills.sort(), ['#0000ff', '#00ff00', '#ff0000']);
  assert.deepEqual(out.overlay, [[0, 0, 255], [255, 127, 0]]);
  assert.deepEqual(out.inverted, [128, 0, 0]);
  assert.deepEqual(out.mono, [0, 0, 255]);
});

await test('size mode: dot area follows brightness', async (page) => {
  await blank(page);
  const out = await page.evaluate(() => {
    const s = make({ source: solid(0, 128, 255), fit: 'fill', cell: 20 }, 600, 200);
    return {
      grid: s.grid,
      black: coverage(s, 0, 0, 200, 200),
      grey: coverage(s, 200, 0, 200, 200),
      white: coverage(s, 400, 0, 200, 200),
      centreWhite: red(s, 410, 10),
      cornerWhite: red(s, 400, 0),
    };
  });
  assert.deepEqual(out.grid, { cols: 30, rows: 10, dots: 300 });
  const full = (Math.PI / 4) * 0.9 * 0.9;
  assert.ok(out.black < 0.01, `black ${out.black}`);
  assert.ok(Math.abs(out.white - full) < 0.03, `white ${out.white} vs ${full}`);
  assert.ok(Math.abs(out.grey - full * 0.5) < 0.04, `grey ${out.grey} vs ${full / 2}`);
  assert.equal(out.centreWhite, 255);
  assert.equal(out.cornerWhite, 0);
});

await test('opacity, threshold, dither and invert', async (page) => {
  await blank(page);
  const out = await page.evaluate(() => {
    const source = solid(60, 128, 200);
    const centre = (s) => [10, 310, 510].map((x) => red(s, x, 10));
    const opacity = make({ source, fit: 'fill', cell: 20, mode: 'opacity' }, 600, 200);
    const threshold = make({ source, fit: 'fill', cell: 20, mode: 'threshold' }, 600, 200);
    const dither = make({ source, fit: 'fill', cell: 20, mode: 'dither' }, 600, 200);
    const inverted = make({ source, fit: 'fill', cell: 20, mode: 'threshold', invert: true }, 600, 200);
    const on = (s, x) => {
      let n = 0;
      for (let row = 0; row < 10; row++)
        for (let col = 0; col < 10; col++) if (red(s, x + col * 20 + 10, row * 20 + 10) > 128) n++;
      return n;
    };
    return {
      opacity: centre(opacity),
      threshold: centre(threshold),
      inverted: centre(inverted),
      dither: [on(dither, 0), on(dither, 200), on(dither, 400)],
    };
  });
  for (const [i, want] of [60, 128, 200].entries()) {
    assert.ok(Math.abs(out.opacity[i] - want) <= 6, `opacity ${out.opacity[i]} vs ${want}`);
  }
  assert.deepEqual(out.threshold, [0, 255, 255]);
  assert.deepEqual(out.inverted, [255, 0, 0]);
  for (const [i, want] of [24, 50, 78].entries()) {
    assert.ok(Math.abs(out.dither[i] - want) <= 8, `dither ${out.dither[i]} of 100 vs ${want}`);
  }
  return `dither ${out.dither.join('/')} of 100`;
});

await test('min and max: size and opacity ranges', async (page) => {
  await blank(page);
  const out = await page.evaluate(() => {
    const source = solid(0, 255); // black on the left, white on the right
    const s = make({ source, fit: 'fill', cell: 20, minSize: 0.5, maxSize: 0.8 }, 400, 200);
    const out = {};
    // width of the dot along its middle row: its diameter in pixels
    const diameter = (x0) => {
      const { data } = snap(s).getImageData(x0, 10, 20, 1);
      let lit = 0;
      for (let i = 0; i < data.length; i += 4) lit += data[i] / 255;
      return Math.round(lit);
    };
    const centre = (x) => red(s, x, 10);
    out.size = [diameter(0), diameter(200)];
    s.set({ mode: 'threshold' });
    out.threshold = [diameter(0), diameter(200)];
    s.set({ mode: 'dither', minSize: 0.5, maxSize: 1 });
    out.dither = [diameter(0), diameter(200)];
    s.set({ mode: 'opacity', minOpacity: 0.2, maxOpacity: 0.6 });
    out.opacity = [centre(10), centre(210), diameter(0) > 0];
    s.set({ mode: 'size', minSize: 0, maxSize: 1, minOpacity: 0, maxOpacity: 0.5 });
    out.capped = [centre(10), centre(210)];
    // a clear part of the picture, and the colour mode, still get the smallest dot
    s.set({ source: null, minSize: 0.5, maxOpacity: 1, colorMode: 'picture', color: '#ff0000' });
    out.empty = [diameter(0), [...snap(s).getImageData(10, 10, 1, 1).data.slice(0, 3)]];
    return out;
  });
  // the largest dot is 0.9 of the 20 pixel pitch: 18 pixels across
  const about = (got, want) => got.every((value, n) => Math.abs(value - want[n]) <= 1);
  assert.ok(about(out.size, [9, 14.4]), `half and 0.8 of 18 pixels: ${out.size}`);
  assert.ok(about(out.threshold, [9, 14.4]), `threshold ${out.threshold}`);
  assert.ok(about(out.dither, [9, 18]), `dither ${out.dither}`);
  assert.ok(Math.abs(out.opacity[0] - 51) <= 3 && Math.abs(out.opacity[1] - 153) <= 3, `opacity ${out.opacity}`);
  assert.equal(out.opacity[2], true);
  assert.ok(out.capped[0] === 0 && Math.abs(out.capped[1] - 128) <= 3, `capped ${out.capped}`);
  assert.ok(about([out.empty[0]], [9]), `no picture: ${out.empty[0]}`);
  assert.deepEqual(out.empty[1], [255, 0, 0]);
});

await test('transition: dots ease to their new size', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    const source = solid(0);
    const paint = (grey) => {
      const g = source.getContext('2d');
      g.fillStyle = `rgb(${grey},${grey},${grey})`;
      g.fillRect(0, 0, 20, 20);
    };
    const s = make({ source, cell: 20, transition: 300 }, 200, 100);
    const diameter = () => {
      const { data } = snap(s).getImageData(0, 10, 20, 1);
      let lit = 0;
      for (let i = 0; i < data.length; i += 4) lit += data[i] / 255;
      return lit;
    };
    const out = {};
    s.render(1000);
    out.start = [diameter(), s.settling];
    paint(255); // the picture turns white at once
    s.render(1000);
    out.sameMoment = diameter();
    s.render(1100);
    out.third = [diameter(), s.settling]; // a third of the time: 63% of the way
    s.render(1300);
    out.end = diameter();
    s.render(3000);
    out.done = [diameter(), s.settling];

    // opacity mode eases the opacity; a still screen finishes by itself
    s.set({ mode: 'opacity', transition: 100 });
    s.render(4000);
    paint(0);
    s.render(4000);
    const before = red(s, 10, 10);
    s.render(performance.now()); // back on the real clock
    await new Promise((done) => setTimeout(done, 700));
    out.byItself = [before, red(s, 10, 10), s.settling, s.running];

    s.set({ transition: 0, mode: 'size' });
    paint(255);
    s.render();
    out.off = [Math.round(diameter()), s.settling];
    return out;
  });
  assert.deepEqual(out.start, [0, false]);
  assert.equal(out.sameMoment, 0, 'no time has passed, so nothing has moved');
  assert.ok(out.third[0] > 9 && out.third[0] < 13.5 && out.third[1] === true, `a third of the way in: ${out.third}`);
  assert.ok(out.end > 16 && out.end < 18, `at the transition time it is 95% there: ${out.end}`);
  assert.ok(Math.abs(out.done[0] - 18) < 0.6 && out.done[1] === false, `done: ${out.done}`);
  assert.deepEqual(out.byItself, [255, 0, false, false], 'a still screen keeps drawing until the dots arrive');
  assert.deepEqual(out.off, [18, false]);
});

await test('custom mode, hex layout, set() and transparent background', async (page) => {
  await blank(page);
  const out = await page.evaluate(() => {
    const s = make({
      source: solid(255),
      cell: 20,
      background: null,
      mode: (v, col, row) => ((col + row) % 2 ? 0 : { size: 1, alpha: 0.5 }),
    });
    const alphaAt = (x, y) => snap(s).getImageData(x, y, 1, 1).data[3];
    const custom = [alphaAt(10, 10), alphaAt(30, 10), alphaAt(0, 0)];
    s.set({ mode: 'size', layout: 'hex', color: '#ff0000', background: '#000' });
    const hex = { grid: s.grid, firstRow: red(s, 10, 9), secondRow: red(s, 20, 26) };
    s.set({ cell: 5 });
    const fine = s.grid;
    s.canvas.style.width = '300px';
    return new Promise((resolve) =>
      setTimeout(() => resolve({ custom, hex, fine, resized: s.grid, width: s.canvas.width }), 100),
    );
  });
  assert.ok(Math.abs(out.custom[0] - 128) <= 4, `alpha ${out.custom[0]}`);
  assert.equal(out.custom[1], 0);
  assert.equal(out.custom[2], 0);
  assert.deepEqual(out.hex.grid, { cols: 10, rows: 5, dots: 50 });
  assert.equal(out.hex.firstRow, 255);
  assert.equal(out.hex.secondRow, 255);
  assert.deepEqual(out.fine, { cols: 40, rows: 23, dots: 920 });
  assert.equal(out.width, 300);
  assert.equal(out.resized.cols, 60);
});

await test('fit: contain leaves the margins empty', async (page) => {
  await blank(page);
  const out = await page.evaluate(() => {
    const s = make({ source: solid(255), fit: 'contain', cell: 10 }, 400, 100);
    return [red(s, 5, 55), red(s, 205, 55), red(s, 395, 55)];
  });
  assert.deepEqual(out, [0, 255, 0]);
});

await test('still image element renders once it loads', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    const blob = await new Promise((done) => solid(255, 0).toBlob(done));
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    const s = make({ source: img, fit: 'fill', animate: 'auto' });
    const before = red(s, 5, 5);
    await img.decode();
    await new Promise((done) => setTimeout(done, 50));
    const viaLoader = await loadSource(blob);
    return { before, after: [red(s, 5, 5), red(s, 195, 5)], running: s.running, tag: viaLoader.tagName };
  });
  assert.deepEqual(out, { before: 0, after: [255, 0], running: false, tag: 'IMG' });
});

await test('animated GIF plays frame by frame', async (page) => {
  await blank(page);
  const out = await page.evaluate(async (bytes) => {
    const file = new File([new Uint8Array(bytes)], 'blink.gif', { type: 'image/gif' });
    const source = await loadSource(file);
    source.frame(1000); // the loop starts at the first frame asked for
    const s = make({ source, animate: false });
    const at = (ms) => {
      s.render(1000 + ms);
      return red(s, 5, 5);
    };
    const seen = [at(0), at(100), at(250), at(450), at(650), at(900)];
    s.set({ animate: 'auto' });
    return { frames: source.frameCount, duration: source.duration, seen, running: s.running };
  }, makeGif([0, 1, 2]));
  assert.equal(out.frames, 3);
  assert.equal(out.duration, 600);
  // black, black, white, grey (r = sqrt(0.5) of the dot, centre still lit), black, white
  assert.deepEqual(out.seen, [0, 0, 255, 255, 0, 255]);
  assert.equal(out.running, true);
});

await test('video and webcam sources animate', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    // Record a short clip of a canvas that turns from black to white.
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    const recorder = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
    const chunks = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.start();
    const began = performance.now();
    await new Promise((done) => {
      const paint = () => {
        const t = performance.now() - began;
        g.fillStyle = t < 400 ? '#000' : '#fff';
        g.fillRect(0, 0, 64, 64);
        if (t < 900) requestAnimationFrame(paint);
        else done();
      };
      paint();
    });
    await new Promise((done) => {
      recorder.onstop = done;
      recorder.stop();
    });
    const video = await loadSource(new File(chunks, 'clip.webm', { type: 'video/webm' }));
    const s = make({ source: video, animate: 'auto' });
    const seen = new Set();
    const until = performance.now() + 2500;
    while (performance.now() < until && seen.size < 2) {
      await new Promise(requestAnimationFrame);
      seen.add(red(s, 5, 5) > 128 ? 'white' : 'black');
    }
    video.close();

    const cam = await webcamSource();
    s.setSource(cam);
    await new Promise((done) => setTimeout(done, 300));
    const camLit = coverage(s, 0, 0, 200, 100);
    cam.close();
    s.destroy();
    return { tag: video.tagName, seen: [...seen].sort(), camLit, running: s.running };
  });
  assert.equal(out.tag, 'VIDEO');
  assert.deepEqual(out.seen, ['black', 'white']);
  assert.ok(out.camLit > 0.01, `webcam coverage ${out.camLit}`);
  assert.equal(out.running, false);
});


await test('<dot-screen> element', async (page) => {
  await blank(page);
  const out = await page.evaluate(async (renderer) => {
    const { DotScreenElement } = await import('/src/dot-screen-element.js');
    const source = solid(255, 0);
    source.id = 'bands';
    source.hidden = true;
    document.body.append(source);
    document.body.insertAdjacentHTML(
      'beforeend',
      `<dot-screen id="el" for="bands" fit="fill" cell="10" pixel-ratio="1" preserve
         renderer="${renderer}" style="width:200px;height:100px;aspect-ratio:auto"></dot-screen>`,
    );
    const el = document.getElementById('el');
    const read = () => {
      el.screen.render();
      return [red(el.screen, 5, 5), red(el.screen, 195, 5)];
    };
    const out = { isClass: el instanceof DotScreenElement, kind: el.screen.renderer };
    out.grid = el.screen.grid;
    out.plain = read();
    el.setAttribute('invert', '');
    out.inverted = read();
    el.removeAttribute('invert');
    el.setAttribute('cell', '20');
    out.coarse = el.screen.grid.cols;
    el.removeAttribute('cell');
    out.cellBack = el.screen.options.cell;

    // src: load a picture by URL, here white on the right instead of the left
    const blob = await new Promise((done) => solid(0, 255).toBlob(done));
    const loaded = new Promise((done) => el.addEventListener('load', done, { once: true }));
    el.removeAttribute('for');
    el.setAttribute('src', URL.createObjectURL(blob));
    await loaded;
    out.fromSrc = read();

    // a source set from script wins over the attributes
    el.source = solid(255);
    await new Promise((done) => setTimeout(done, 20));
    out.fromScript = read();

    const failed = new Promise((done) => el.addEventListener('error', (e) => done(e.message), { once: true }));
    el.source = null;
    el.removeAttribute('src');
    el.setAttribute('for', 'missing');
    out.error = await failed;

    el.remove();
    out.afterRemove = el.screen;
    document.body.append(el);
    out.back = Boolean(el.screen);
    return out;
  }, kind);
  assert.equal(out.isClass, true);
  assert.equal(out.kind, kind);
  assert.deepEqual(out.grid, { cols: 20, rows: 10, dots: 200 });
  assert.deepEqual(out.plain, [255, 0]);
  assert.deepEqual(out.inverted, [0, 255]);
  assert.equal(out.coarse, 10);
  assert.equal(out.cellBack, 6);
  assert.deepEqual(out.fromSrc, [0, 255]);
  assert.deepEqual(out.fromScript, [255, 255]);
  assert.match(out.error, /no element with id "missing"/);
  assert.equal(out.afterRemove, null);
  assert.equal(out.back, true);
});
}
kind = '';

await test('svg element: circles, updates and export', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    const source = solid(0, 128, 255);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.style.cssText = 'display:block;width:300px;height:100px';
    document.body.append(svg);
    const s = dotScreen(svg, { source, fit: 'fill', cell: 20, animate: false });
    const radii = () => [...svg.querySelectorAll('circle')].map((c) => Number(c.getAttribute('r')));
    const out = { kind: s.renderer, grid: s.grid, viewBox: svg.getAttribute('viewBox') };
    const first = radii();
    out.count = first.length;
    out.row = [first[2], first[7], first[12]];
    out.centre = [svg.querySelectorAll('circle')[12].getAttribute('cx'), svg.querySelectorAll('circle')[12].getAttribute('cy')];

    // only what changed is written again
    let writes = 0;
    const observer = new MutationObserver((records) => (writes += records.length));
    observer.observe(svg, { attributes: true, subtree: true });
    s.render();
    source.getContext('2d').fillRect(0, 0, 20, 20); // already black: nothing changes
    s.render();
    source.getContext('2d').fillStyle = '#fff';
    source.getContext('2d').fillRect(0, 0, 20, 20); // the left third turns white
    s.render();
    await new Promise((done) => setTimeout(done, 0));
    observer.disconnect();
    out.writes = writes;
    out.rowAfter = [radii()[2], radii()[7], radii()[12]];

    s.set({ colorMode: 'picture' });
    out.tinted = [...new Set([...svg.querySelectorAll('circle')].filter((c) => Number(c.getAttribute('r')) > 0).map((c) => c.getAttribute('fill')))];
    s.set({ colorMode: 'mono' });
    out.untinted = svg.querySelectorAll('circle[fill]').length;
    s.set({ mode: 'opacity', color: 'red', background: null });
    const mid = svg.querySelectorAll('circle')[7];
    out.opacity = [mid.getAttribute('r'), Number(mid.getAttribute('fill-opacity'))];
    out.fill = [svg.querySelector('g').getAttribute('fill'), svg.querySelector('rect').getAttribute('fill')];

    // export from the svg screen and from a WebGL screen at pixel ratio 2
    const parse = (text) => new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    s.set({ mode: 'size', color: '#fff', background: '#000' });
    const doc = parse(s.toSVG());
    out.exported = { tag: doc.tagName, circles: doc.querySelectorAll('circle').length, viewBox: doc.getAttribute('viewBox') };
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:200px;height:100px';
    document.body.append(canvas);
    const gl = dotScreen(canvas, {
      source: solid(0, 255),
      fit: 'fill',
      cell: 20,
      pixelRatio: 2,
      mode: 'opacity',
      animate: false,
    });
    const glDoc = parse(gl.toSVG());
    const one = glDoc.querySelector('circle');
    out.fromGl = {
      bitmap: gl.canvas.width,
      viewBox: glDoc.getAttribute('viewBox'),
      circles: glDoc.querySelectorAll('circle').length,
      first: [one.getAttribute('cx'), one.getAttribute('cy'), one.getAttribute('r')],
      back: glDoc.querySelector('rect').getAttribute('fill'),
    };

    // the element with renderer="svg"
    await import('/src/dot-screen-element.js');
    source.id = 'bands';
    document.body.append(source);
    document.body.insertAdjacentHTML('beforeend', '<dot-screen id="el" for="bands" renderer="svg" cell="20" style="width:200px;height:100px;aspect-ratio:auto"></dot-screen>');
    const el = document.getElementById('el');
    await new Promise(requestAnimationFrame);
    out.element = {
      kind: el.screen.renderer,
      circles: el.shadowRoot.querySelectorAll('svg circle').length,
      exported: parse(el.toSVG()).querySelectorAll('circle').length > 0,
    };
    s.destroy();
    out.afterDestroy = svg.childNodes.length;
    return out;
  });
  assert.equal(out.kind, 'svg');
  assert.deepEqual(out.grid, { cols: 15, rows: 5, dots: 75 });
  assert.equal(out.viewBox, '0 0 300 100');
  assert.equal(out.count, 75);
  assert.equal(out.row[0], 0);
  assert.ok(Math.abs(out.row[1] - 9 * Math.sqrt(128 / 255)) < 0.1, `grey radius ${out.row[1]}`);
  assert.equal(out.row[2], 9);
  assert.deepEqual(out.centre, ['250', '10']);
  assert.equal(out.writes, 25, 'only the 25 dots that changed are rewritten');
  assert.equal(out.rowAfter[0], 9);
  assert.deepEqual(out.tinted, ['#ffffff'], 'in colour mode each circle carries its own fill');
  assert.equal(out.untinted, 0);
  assert.equal(out.opacity[0], '9');
  assert.ok(Math.abs(out.opacity[1] - 128 / 255) < 0.01, `opacity ${out.opacity[1]}`);
  assert.deepEqual(out.fill, ['red', 'none']);
  assert.deepEqual(out.exported, { tag: 'svg', circles: 75, viewBox: '0 0 300 100' });
  assert.deepEqual(out.fromGl, {
    bitmap: 400,
    viewBox: '0 0 200 100',
    circles: 25,
    first: ['110', '10', '9'],
    back: '#000000',
  });
  assert.equal(out.element.kind, 'svg');
  assert.equal(out.element.circles, 50);
  assert.equal(out.element.exported, true);
  assert.equal(out.afterDestroy, 0);
});

await test('text: font, wrapping, printing and the text attribute', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    const { printable, wrapLines } = await import('/src/dot-text.js');
    const out = {};
    out.printable = printable('caf\u00e9 \u201cx\u201d \u2014 \u2026\r\n\u20ac');
    const wrapped = (text, width) => wrapLines(text, width).map(([a, b]) => text.slice(a, b));
    out.wrap = wrapped('aaa bbb ccc', 7);
    out.wrapLong = wrapped('abcdefghij kl', 4);
    out.wrapBlank = wrapped('a\n\nb', 10);

    // which dots are lit, as "col,row", read from the SVG export
    const lit = (screen, pitch) =>
      [...new DOMParser().parseFromString(screen.toSVG(), 'image/svg+xml').querySelectorAll('circle')]
        .map((c) => `${Math.floor(c.getAttribute('cx') / pitch)},${Math.floor(c.getAttribute('cy') / pitch)}`)
        .sort();
    const canvas = (w, h) => {
      const c = document.createElement('canvas');
      c.style.cssText = `display:block;width:${w}px;height:${h}px`;
      document.body.append(c);
      return c;
    };
    const text = textSource({ text: 'I', padding: 0 });
    const s = dotScreen(canvas(200, 100), { source: text, cell: 5, pixelRatio: 1, animate: false });
    out.grid = s.grid;
    out.I = lit(s, 5);
    text.set({ text: 'p', scale: 2, padding: 1 });
    s.render();
    const p = lit(s, 5);
    out.pCount = p.length;
    out.pStemBottom = p.includes('1,17') && p.includes('2,18') && !p.includes('1,19');
    out.hex = (() => {
      // a hex grid has more rows than a square one; text must still land 1:1
      s.set({ layout: 'hex' });
      text.set({ text: 'I', scale: 1, padding: 0 });
      s.render();
      const dots = lit(s, 1).length;
      s.set({ layout: 'square' });
      return dots;
    })();

    // printing: 10 characters a second, the page follows the last line
    const print = textSource({ text: 'one two three four five six seven', speed: 10, padding: 0 });
    const page = { cols: 30, rows: 20 }; // five characters to a line
    print.frame(1000, page);
    print.frame(1500, page);
    out.printed = [print.printed, print.printing, print.lines];
    print.text = 'one two THREE';
    out.afterEdit = print.printed; // the part that is unchanged and printed stays
    print.frame(1600, page);
    print.frame(9000, page);
    out.done = [print.printed, print.printing];
    print.print(' and more');
    out.appended = [print.text, print.printed];
    const still = textSource('abc');
    still.frame(0, { cols: 30, rows: 20 });
    out.instant = [still.printed, still.width, still.height];

    // the element
    await import('/src/dot-screen-element.js');
    document.body.insertAdjacentHTML('beforeend', '<dot-screen id="t" text="Hi" cell="5" pixel-ratio="1" renderer="svg" style="width:200px;height:100px;aspect-ratio:auto"></dot-screen>');
    const el = document.getElementById('t');
    await new Promise(requestAnimationFrame);
    const count = () => {
      el.screen.render();
      return [...el.shadowRoot.querySelectorAll('circle')].filter((c) => Number(c.getAttribute('r')) > 0).length;
    };
    const first = count();
    const source = el.textSource;
    el.setAttribute('text', 'Hi there');
    el.setAttribute('text-scale', '2');
    out.element = { first, second: count() > first, same: el.textSource === source, scale: el.textSource.options.scale, lines: el.textSource.lines };
    return out;
  });
  assert.equal(out.printable, 'cafe "x" - ...\n\x7f');
  assert.deepEqual(out.wrap, ['aaa bbb', 'ccc']);
  assert.deepEqual(out.wrapLong, ['abcd', 'efgh', 'ij', 'kl']);
  assert.deepEqual(out.wrapBlank, ['a', '', 'b']);
  assert.deepEqual(out.grid, { cols: 40, rows: 20, dots: 800 });
  // I: a full middle column with a serif at the top and bottom
  assert.deepEqual(out.I, ['1,0', '1,6', '2,0', '2,1', '2,2', '2,3', '2,4', '2,5', '2,6', '3,0', '3,6'].sort());
  assert.equal(out.pCount, 16 * 4, 'p has 16 font pixels, each 2 x 2 dots at scale 2');
  assert.equal(out.pStemBottom, true, 'the stem of p hangs two rows below the baseline');
  assert.equal(out.hex, 11);
  assert.deepEqual(out.printed, [5, true, ['one', 'two', 'three', 'four', 'five', 'six', 'seven']]);
  assert.equal(out.afterEdit, 5);
  assert.deepEqual(out.done, [13, false]);
  assert.deepEqual(out.appended, ['one two THREE and more', 13]);
  assert.deepEqual(out.instant, [3, 30, 20]);
  assert.ok(out.element.first > 10, `dots for "Hi": ${out.element.first}`);
  assert.deepEqual(
    { ...out.element, first: 0 },
    { first: 0, second: true, same: true, scale: 2, lines: ['Hi', 'the', 're'] },
  );
});

await test('overlay: text and pictures laid over the picture', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    // radius of the dot at a grid cell, read from the SVG export (0 if absent)
    const radii = (screen, pitch) => {
      const map = new Map();
      const doc = new DOMParser().parseFromString(screen.toSVG(), 'image/svg+xml');
      for (const c of doc.querySelectorAll('circle')) {
        map.set(`${Math.floor(c.getAttribute('cx') / pitch)},${Math.floor(c.getAttribute('cy') / pitch)}`, Number(c.getAttribute('r')));
      }
      return (col, row) => map.get(`${col},${row}`) ?? 0;
    };
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:200px;height:100px';
    document.body.append(canvas);
    const text = textSource({ text: 'I', padding: 3 });
    const s = dotScreen(canvas, { source: solid(128), overlay: text, cell: 5, pixelRatio: 1 });
    const out = { running: s.running };
    const probe = () => {
      s.render();
      const r = radii(s, 5);
      // the stem of the I, a cell beside it, the corner of the screen, far away
      return [r(5, 6), r(7, 6), r(0, 0), r(30, 15)].map((v) => Math.round(v * 10) / 10);
    };
    out.outline = probe();
    // the border: how many dots are cleared round the letters
    const cleared = (margin) => {
      text.set({ margin });
      s.render();
      const r = radii(s, 5);
      let n = 0; // empty cells to the right of the stem of the I, at (5, 6)
      while (n < 20 && r(6 + n, 6) === 0) n++;
      return n;
    };
    out.margins = [cleared(0), cleared(1), cleared(4), cleared(null)];
    text.set({ backdrop: 'box', margin: 4 });
    s.render();
    out.boxMargin = [radii(s, 5)(11, 6), radii(s, 5)(12, 6) > 0];
    text.set({ backdrop: 'none', margin: null });
    out.none = probe();
    text.set({ backdrop: 'box' });
    out.box = probe();
    s.set({ invert: true, brightness: 0.5 });
    out.inverted = probe(); // the picture goes dark; the text does not
    s.set({ invert: false, brightness: 0 });
    text.set({ backdrop: 'outline', valign: 'bottom', align: 'right' });
    s.render();
    const r = radii(s, 5);
    out.placed = [r(5, 6) > 1 && r(5, 6) < 2.25, r(34, 14), r(34, 6)];

    // any picture with clear parts can be an overlay; the last one wins
    const logo = new OffscreenCanvas(40, 20);
    const g = logo.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 4, 4);
    g.fillStyle = '#000';
    g.fillRect(4, 0, 4, 4);
    s.set({ overlay: [text, logo] });
    s.render();
    const both = radii(s, 5);
    out.logo = [both(1, 1), both(5, 1), both(10, 1) > 0, both(34, 14)];
    s.set({ overlay: null, source: null });
    out.cleared = new DOMParser().parseFromString(s.toSVG(), 'image/svg+xml').querySelectorAll('circle').length;
    s.set({ overlay: text });
    s.render();
    out.textAlone = radii(s, 5)(34, 14);

    // the element: a picture and a text attribute together
    await import('/src/dot-screen-element.js');
    const bands = solid(128);
    bands.id = 'bands';
    document.body.append(bands);
    document.body.insertAdjacentHTML('beforeend', '<dot-screen id="el" for="bands" text="I" cell="5" pixel-ratio="1" style="width:200px;height:100px;aspect-ratio:auto"></dot-screen>');
    const el = document.getElementById('el');
    const options = el.screen.options;
    out.element = { picture: options.source === bands, over: options.overlay === el.textSource };
    el.removeAttribute('for');
    out.element.alone = el.screen.options.source === el.textSource && el.screen.options.overlay === null;
    return out;
  });
  const grey = 2.25 * Math.sqrt(128 / 255); // radius of a mid-grey dot
  const near = (value, want) => Math.abs(value - want) < 0.11;
  assert.equal(out.running, true, 'text over a still picture keeps the screen redrawing');
  assert.ok(out.outline[0] === 2.3 && out.outline[1] === 0, `outline ${out.outline}`);
  assert.ok(near(out.outline[2], grey) && near(out.outline[3], grey), `picture shows away from the text: ${out.outline}`);
  // at margin 4 the serif of the I, one column out, clears a fifth cell
  assert.deepEqual(out.margins, [0, 1, 5, 2], 'margin 0, 1, 4 and automatic');
  assert.deepEqual(out.boxMargin, [0, true], 'a box 4 dots wider than the letter');
  assert.ok(out.none[0] === 2.3 && near(out.none[1], grey) && near(out.none[2], grey), `none ${out.none}`);
  assert.ok(out.box[0] === 2.3 && out.box[1] === 0 && near(out.box[2], grey), `box ${out.box}`);
  assert.ok(out.inverted[0] === 2.3 && out.inverted[3] === 0, `inverted ${out.inverted}`);
  assert.deepEqual(out.placed, [true, 2.25, 0], 'the I moved to the bottom right');
  assert.deepEqual(out.logo, [2.25, 0, true, 2.25]);
  assert.equal(out.cleared, 0);
  assert.equal(out.textAlone, 2.25);
  assert.deepEqual(out.element, { picture: true, over: true, alone: true });
});

kind = 'webgl';
await test('sizes for making things: SVG in millimetres, masks, and the demo size choice', async (page) => {
  await blank(page);
  const core = await page.evaluate(() => {
    const s = make({ source: solid(255), cell: 20, minSize: 0.5 }, 200, 100);
    const parse = (text) => new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    const plain = parse(s.toSVG());
    const card = parse(s.toSVG({ width: 85, unit: 'mm', background: false }));
    const first = card.querySelector('circle');
    const byHeight = parse(s.toSVG({ height: 2, unit: 'in' }));
    const odd = parse(s.toSVG({ width: 50, unit: 'javascript' }));
    const out = {
      plain: [plain.getAttribute('width'), plain.getAttribute('viewBox'), plain.querySelectorAll('rect').length],
      card: [card.getAttribute('width'), card.getAttribute('height'), card.getAttribute('viewBox'), card.querySelectorAll('rect').length, card.querySelectorAll('circle').length],
      dot: [first.getAttribute('cx'), first.getAttribute('cy'), first.getAttribute('r')],
      byHeight: [byHeight.getAttribute('width'), byHeight.getAttribute('height')],
      odd: odd.getAttribute('width'),
    };
    // a mask: only the left half may have dots, though every dot has a smallest size
    const half = new OffscreenCanvas(10, 5);
    const g = half.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 5, 5);
    s.set({ source: solid(0), mask: half });
    out.masked = parse(s.toSVG()).querySelectorAll('circle').length;
    s.set({ mask: null });
    out.unmasked = parse(s.toSVG()).querySelectorAll('circle').length;
    return out;
  });
  assert.deepEqual(core.plain, ['200', '0 0 200 100', 1]);
  assert.deepEqual(core.card, ['85mm', '42.5mm', '0 0 85 42.5', 0, 50]);
  assert.deepEqual(core.dot, ['4.25', '4.25', '3.825'], 'a dot 18 pixels across is 7.65 mm across');
  assert.deepEqual(core.byHeight, ['4in', '2in']);
  assert.equal(core.odd, '50', 'a unit that is not one is left off');
  assert.equal(core.masked, 25);
  assert.equal(core.unmasked, 50);

  // the demo: a business card, then a round coaster with a cut line
  await page.goto(`${base}/demo/`);
  await page.waitForFunction(() => window.screenApi?.running);
  const demo = await page.evaluate(async () => {
    const $ = (id) => document.getElementById(id);
    const frames = async (n = 4) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    const parse = (text) => new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    const choose = async (id, value, type = 'change') => {
      $(id).value = value;
      $(id).dispatchEvent(new Event(type, { bubbles: true }));
      await frames();
    };
    const box = () => $('screen').getBoundingClientRect();
    const out = { window: [Math.round(box().width), $('cell').disabled, $('spacing').closest('label').hidden] };

    await choose('size', '85x55');
    const card = parse(window.makeSvg());
    out.card = {
      ratio: Math.abs(box().width / box().height - 85 / 55) < 0.01,
      inWindow: box().right <= innerWidth && box().bottom <= innerHeight && box().left >= 274,
      grid: window.screenApi.grid,
      svg: [card.getAttribute('width'), card.getAttribute('height'), card.getAttribute('viewBox')],
      controls: [$('cell').disabled, $('spacing').closest('label').hidden],
    };
    await choose('spacing', '0.5', 'input');
    out.finer = window.screenApi.grid;

    await choose('size', '100x100:round');
    $('cut').checked = true;
    $('svgBack').checked = false;
    await choose('spacing', '2', 'input');
    await choose('minSize', '0.3', 'input');
    const coaster = parse(window.makeSvg());
    const far = [...coaster.querySelectorAll('circle')].map((c) => Math.hypot(c.getAttribute('cx') - 50, c.getAttribute('cy') - 50));
    out.coaster = {
      shape: $('shape').value,
      svg: [coaster.getAttribute('width'), coaster.getAttribute('viewBox'), coaster.querySelectorAll('rect').length],
      cut: [coaster.querySelector('ellipse').getAttribute('rx'), coaster.querySelector('ellipse').getAttribute('stroke')],
      roundGround: (() => {
        $('svgBack').checked = true;
        const withGround = parse(window.makeSvg());
        $('svgBack').checked = false;
        return [withGround.querySelectorAll('rect').length, withGround.querySelectorAll('ellipse').length];
      })(),
      dots: far.length,
      allInside: Math.max(...far) <= 50,
    };

    await choose('size', 'custom');
    $('sizeW').value = 40;
    $('sizeH').value = 120;
    $('sizeW').dispatchEvent(new Event('input', { bubbles: true }));
    await frames();
    out.custom = [parse(window.makeSvg()).getAttribute('viewBox'), !$('customSize').hidden];

    await choose('size', 'window');
    out.back = [Math.round(box().width), $('cell').disabled, parse(window.makeSvg()).getAttribute('width')];
    return out;
  });
  assert.deepEqual(demo.window, [1280, false, true]);
  assert.deepEqual(demo.card, {
    ratio: true,
    inWindow: true,
    grid: { cols: 85, rows: 55, dots: 4675 },
    svg: ['85mm', '55mm', '0 0 85 55'],
    controls: [true, false],
  });
  assert.deepEqual(demo.finer, { cols: 170, rows: 110, dots: 18700 }, 'a dot every half millimetre');
  assert.equal(demo.coaster.shape, 'round');
  assert.deepEqual(demo.coaster.svg, ['100mm', '0 0 100 100', 0]);
  assert.deepEqual(demo.coaster.cut, ['50', '#ff0000']);
  assert.deepEqual(demo.coaster.roundGround, [0, 2], 'a round piece has a round background, and its cut line');
  assert.ok(demo.coaster.dots > 1800 && demo.coaster.dots < 2000, `about pi / 4 of 2,500 dots: ${demo.coaster.dots}`);
  assert.equal(demo.coaster.allInside, true);
  assert.deepEqual(demo.custom, ['0 0 40 120', true]);
  assert.deepEqual(demo.back, [1280, false, '1280']);
});

kind = '';

await test('dot-ui: components share one grid fixed to the page', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    await import('/src/dot-ui.js');
    const frames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    document.body.style.cssText = 'margin:0;background:#000';
    document.body.innerHTML = `
      <dot-page pitch="4" style="padding:40px;--dot-width:600px">
        <dot-heading level="2" id="h">Hi</dot-heading>
        <dot-text id="t">I</dot-text>
        <dot-text id="long">one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen</dot-text>
        <dot-rule id="r"></dot-rule>
        <dot-button id="link" href="#there">Go</dot-button>
        <dot-button id="plain">Press</dot-button>
        <dot-panel id="p"><dot-text>In a box</dot-text></dot-panel>
        <div style="height:1500px"></div>
      </dot-page>`;
    const root = document.querySelector('dot-page');
    const $ = (id) => document.getElementById(id);
    await frames();

    // where the lit dots are on the page, from the screen's SVG export
    const canvas = root.shadowRoot.querySelector('canvas');
    const lit = () => {
      const shift = new DOMMatrix(getComputedStyle(canvas).transform);
      const doc = new DOMParser().parseFromString(root.screen.toSVG(), 'image/svg+xml');
      return [...doc.querySelectorAll('circle')].map((c) => [
        Number(c.getAttribute('cx')) + shift.e,
        Number(c.getAttribute('cy')) + shift.f,
      ]);
    };
    const inside = (dots, element) => {
      const box = element.getBoundingClientRect();
      return dots.filter(([x, y]) => x > box.left && x < box.right && y > box.top && y < box.bottom).length;
    };
    const out = {};
    out.kind = root.screen.renderer;
    out.canvases = root.querySelectorAll('canvas').length + root.shadowRoot.querySelectorAll('canvas').length;
    out.heading = [$('h').getAttribute('role'), $('h').getAttribute('aria-level'), $('h').source.options.scale];
    out.textHeight = $('t').getBoundingClientRect().height; // one line: 9 dots of 4 pixels
    out.longLines = $('long').source.lines.length;
    out.longHeight = $('long').getBoundingClientRect().height;
    const dots = lit();
    out.I = inside(dots, $('t')); // the letter I has 11 dots
    out.rule = inside(dots, $('r')); // 600 pixels wide: 150 dots
    out.readable = $('long').textContent.startsWith('one two') && $('h').textContent === 'Hi';

    // buttons are real controls
    out.link = [$('link').control.tagName, $('link').control.getAttribute('href')];
    out.plain = $('plain').control.tagName;
    let clicks = 0;
    $('plain').addEventListener('click', () => clicks++);
    const before = inside(lit(), $('plain'));
    $('plain').control.focus(); // keyboard focus fills the button with dots
    $('plain').control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    await frames();
    const focused = inside(lit(), $('plain'));
    $('plain').control.click();
    out.button = { clicks, fills: focused > before * 2 };

    // scrolling moves the dots with the page
    const where = () => {
      const box = $('t').getBoundingClientRect();
      const mine = lit().filter(([x, y]) => x > box.left && x < box.right && y > box.top && y < box.bottom);
      return { count: mine.length, dx: Math.min(...mine.map((d) => d[0])) - box.left, dy: Math.min(...mine.map((d) => d[1])) - box.top };
    };
    const top = where();
    scrollTo(0, 37);
    await frames();
    const scrolled = where();
    out.scroll = { same: scrolled.count === top.count, drift: Math.abs(scrolled.dy - top.dy) + Math.abs(scrolled.dx - top.dx) };

    // grid="window": the dots stay put, and the page slides through them
    scrollTo(0, 0);
    root.setAttribute('grid', 'window');
    await frames();
    const sizes = () => {
      const box = $('t').getBoundingClientRect();
      const doc = new DOMParser().parseFromString(root.screen.toSVG(), 'image/svg+xml');
      const mine = [...doc.querySelectorAll('circle')]
        .map((c) => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy')), Number(c.getAttribute('r'))])
        .filter(([x, y]) => x > box.left - 4 && x < box.right + 4 && y > box.top - 4 && y < box.bottom + 4);
      return {
        full: mine.filter((d) => d[2] > 1.75).length,
        part: mine.filter((d) => d[2] <= 1.75).length,
        onGrid: mine.every((d) => Math.abs((d[0] % 4) - 2) < 0.01 && Math.abs((d[1] % 4) - 2) < 0.01),
      };
    };
    const rest = sizes();
    scrollTo(0, 6); // a cell and a half
    await frames(2);
    const transform = getComputedStyle(canvas).transform;
    const passing = sizes();
    await new Promise((done) => setTimeout(done, 500));
    const settled = sizes();
    out.window = { rest, passing, settled, transform };
    root.removeAttribute('grid');
    scrollTo(0, 0);
    await frames();

    // changing the words and the theme
    $('t').textContent = 'II';
    root.setAttribute('theme', 'paper');
    await frames();
    out.changed = [inside(lit(), $('t')), root.screen.options.invert, getComputedStyle(root).backgroundColor];
    root.setAttribute('pitch', '8');
    await frames();
    out.pitch = [$('t').getBoundingClientRect().height, root.screen.options.cell];
    return out;
  });
  assert.equal(out.kind, 'webgl');
  assert.equal(out.canvases, 1, 'one canvas draws the whole page');
  assert.deepEqual(out.heading, ['heading', '2', 3]);
  assert.equal(out.textHeight, 36);
  assert.equal(out.longLines, 4, '150 dots across hold 25 characters a line');
  assert.equal(out.longHeight, (4 * 10 - 1) * 4);
  assert.equal(out.I, 11);
  assert.equal(out.rule, 150);
  assert.equal(out.readable, true);
  assert.deepEqual(out.link, ['A', '#there']);
  assert.equal(out.plain, 'BUTTON');
  assert.deepEqual(out.button, { clicks: 1, fills: true });
  assert.equal(out.scroll.same, true);
  assert.ok(out.scroll.drift < 4.1, `dots stay within a cell of the text when scrolled: ${out.scroll.drift}`);
  assert.equal(out.window.transform, 'none', 'the canvas does not move');
  assert.deepEqual(out.window.rest, { full: 11, part: 0, onGrid: true });
  // half way between rows the serifs of the I are shared by two rows of smaller dots
  const { full, part, onGrid } = out.window.passing;
  assert.ok(part >= 6 && full + part > 11 && onGrid, `part dots while passing: ${JSON.stringify(out.window.passing)}`);
  assert.deepEqual(out.window.settled, { full: 11, part: 0, onGrid: true }, 'it settles onto whole dots');
  assert.deepEqual(out.changed, [22, true, 'rgb(244, 239, 230)']);
  assert.deepEqual(out.pitch, [72, 8]);
});

await test('dot-site: a site from JSON, with pages, actions and checks', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    const { dotSite, defineBlock, blockTypes } = await import('/src/dot-site.js');
    const frames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    defineBlock('stamp', (block) => Object.assign(document.createElement('dot-text'), { textContent: `stamp ${block.n}`, className: 'stamp' }));
    const json = {
      title: 'Test',
      theme: { preset: 'amber', pitch: 4, minSize: 0.1 },
      nav: [{ text: 'Home', to: 'home' }, { text: 'Two', to: 'two' }],
      pages: {
        home: [
          { type: 'heading', text: 'Welcome' },
          { type: 'text', text: '<img src=x onerror=alert(1)> stays text', id: 'unsafe' },
          { type: 'button', text: 'Toggle', toggle: 'note', id: 'toggle' },
          { type: 'button', text: 'Ping', action: 'ping', id: 'ping' },
          { type: 'button', text: 'Out', href: 'https://example.com/', newTab: true, id: 'out' },
          { type: 'panel', id: 'note', hidden: true, blocks: [{ type: 'text', text: 'A note' }] },
          { type: 'row', blocks: [{ type: 'stamp', n: 7 }, { type: 'rule' }] },
        ],
        two: [{ type: 'heading', text: 'Second' }, { type: 'button', text: 'Back', to: 'home', id: 'back' }],
      },
    };
    const heard = [];
    const site = dotSite(document.body, json, { onAction: (detail) => heard.push(detail.name) });
    const root = site.element;
    const $ = (id) => root.querySelector(`#${id}`);
    await frames();
    const out = { types: blockTypes().includes('stamp') };
    out.start = [site.page, site.pages, document.title, root.getAttribute('theme'), root.pitch];
    out.nav = [...root.querySelectorAll('dot-header dot-button')].map((b) => [b.textContent, b.getAttribute('href'), b.hasAttribute('current')]);
    out.safeText = [$('unsafe').textContent.startsWith('<img'), root.querySelectorAll('img').length];
    out.custom = root.querySelector('.stamp').textContent;
    out.link = [$('out').control.href, $('out').control.target, $('out').control.rel];

    $('toggle').control.click();
    const shown = !$('note').hidden;
    $('toggle').control.click();
    out.toggle = [shown, $('note').hidden];
    let event = '';
    root.addEventListener('dot-action', (e) => (event = e.detail.name));
    $('ping').control.click();
    out.action = [event, heard];

    // pages: a link changes the hash, and the hash changes the page
    root.querySelectorAll('dot-header dot-button')[1].control.click();
    await frames();
    out.second = [site.page, location.hash, site.view.querySelector('dot-heading').textContent, document.title];
    out.navNow = [...root.querySelectorAll('dot-header dot-button')].map((b) => b.hasAttribute('current'));
    site.go('home');
    await frames();
    out.back = [site.page, location.hash];

    // mistakes are reported with the place they are in
    const fails = (change) => {
      const copy = structuredClone(json);
      change(copy);
      try {
        dotSite(document.createElement('div'), copy, { hash: false });
        return 'no error';
      } catch (error) {
        return error.message;
      }
    };
    out.errors = [
      fails((j) => (j.pages.home[0].type = 'headline')),
      fails((j) => delete j.pages.two[0].text),
      fails((j) => (j.pages.home[4].href = 'javascript:alert(1)')),
      fails((j) => (j.pages.two[1].to = 'nowhere')),
      fails((j) => (j.pages.home[5].blocks[0] = { type: 'image', src: 'file:///etc/passwd' })),
      fails((j) => delete j.pages),
    ];

    site.update({ blocks: [{ type: 'text', text: 'Only one page now' }] });
    out.updated = [site.pages, site.view.querySelector('dot-text').textContent, root.hasAttribute('theme')];
    site.destroy();
    out.gone = document.querySelector('dot-page') === null;
    return out;
  });
  assert.equal(out.types, true);
  assert.deepEqual(out.start, ['home', ['home', 'two'], 'Test: home', 'amber', 4]);
  assert.deepEqual(out.nav, [['Home', '#/home', true], ['Two', '#/two', false]]);
  assert.deepEqual(out.safeText, [true, 0], 'text is never read as HTML');
  assert.equal(out.custom, 'stamp 7');
  assert.deepEqual(out.link, ['https://example.com/', '_blank', 'noopener']);
  assert.deepEqual(out.toggle, [true, true]);
  assert.deepEqual(out.action, ['ping', ['ping']]);
  assert.deepEqual(out.second, ['two', '#/two', 'Second', 'Test: two']);
  assert.deepEqual(out.navNow, [false, true]);
  assert.deepEqual(out.back, ['home', '#/home']);
  assert.match(out.errors[0], /pages\.home\[0\]: unknown block type "headline"\. The types are: heading, text,/);
  assert.match(out.errors[1], /pages\.two\[0\] \(heading\): "text" is needed/);
  assert.match(out.errors[2], /pages\.home\[4\] \(button\): "href" may not be a javascript: address/);
  assert.match(out.errors[3], /pages\.two\[1\] \(button\): "to" names a page that does not exist: nowhere/);
  assert.match(out.errors[4], /pages\.home\[5\] \(panel\)\.blocks\[0\] \(image\): "src" may not be a file: address/);
  assert.match(out.errors[5], /give "pages"/);
  assert.deepEqual(out.updated, [['home'], 'Only one page now', false]);
  assert.equal(out.gone, true);
});

await test('dot-ui: lists, forms, progress, details, charts and backdrop', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    const { dotSite } = await import('/src/dot-site.js');
    const frames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    document.body.style.cssText = 'margin:0;background:#000';
    document.body.innerHTML = `
      <dot-page pitch="4" style="padding:40px;--dot-width:600px">
        <dot-list id="list"><div>One</div><div>Two is a longer item that has to wrap on to another line</div></dot-list>
        <dot-list id="steps" ordered><div>First</div><div>Second</div></dot-list>
        <dot-quote id="quote">Quoted</dot-quote>
        <dot-badge id="badge">NEW</dot-badge>
        <form id="form">
          <dot-input id="name" name="name" label="Your name" placeholder="Type here"></dot-input>
          <dot-check id="news" name="news" checked>News</dot-check>
          <dot-check id="sw" name="sw" switch>Switch</dot-check>
        </form>
        <dot-progress id="bar" value="30" max="60"></dot-progress>
        <dot-progress id="busy"></dot-progress>
        <dot-details id="more" summary="More"><dot-text id="inside">Inside</dot-text></dot-details>
        <dot-chart id="chart" values="1,3,2" labels="a,b,c"></dot-chart>
        <dot-row id="row" gap="5"><dot-text>L</dot-text><dot-text>R</dot-text></dot-row>
        <dot-spacer id="gap" size="10"></dot-spacer>
      </dot-page>`;
    const root = document.querySelector('dot-page');
    const $ = (id) => document.getElementById(id);
    await frames();
    const lit = (element) => {
      const box = element.getBoundingClientRect();
      const doc = new DOMParser().parseFromString(root.screen.toSVG(), 'image/svg+xml');
      const shift = new DOMMatrix(getComputedStyle(root.shadowRoot.querySelector('canvas')).transform);
      return [...doc.querySelectorAll('circle')].filter((c) => {
        const x = Number(c.getAttribute('cx')) + shift.e;
        const y = Number(c.getAttribute('cy')) + shift.f;
        return x > box.left && x < box.right && y > box.top && y < box.bottom;
      }).length;
    };
    const height = (id) => $(id).getBoundingClientRect().height;
    const out = {};

    out.list = [$('list').getAttribute('role'), $('list').children[0].getAttribute('role'), height('list')];
    out.quote = [$('quote').getAttribute('role'), height('quote'), lit($('quote')) > 20];
    out.badge = [$('badge').getBoundingClientRect().width, lit($('badge')) > 80];

    // the text field: a real input, drawn in dots
    const field = $('name');
    const empty = lit(field);
    out.input = [field.control.tagName, field.control.getAttribute('aria-label'), height('name')];
    let changes = 0;
    field.addEventListener('change', () => changes++);
    field.control.focus();
    field.control.value = 'Nessie';
    field.control.dispatchEvent(new Event('input', { bubbles: true }));
    field.control.dispatchEvent(new Event('change', { bubbles: true }));
    await frames();
    out.typed = [field.value, lit(field) > empty, changes, root.screen.settling === false];
    field.value = 'Kelpie';
    out.set = field.control.value;

    // tick boxes
    const before = lit($('sw'));
    $('sw').control.click();
    await frames();
    out.checks = [$('news').checked, $('sw').checked, lit($('sw')) !== before, $('sw').control.getAttribute('role')];
    out.form = Object.fromEntries(new FormData($('form')));

    out.progress = [$('bar').getAttribute('role'), $('bar').getAttribute('aria-valuenow'), $('busy').hasAttribute('aria-valuenow'), $('busy').animated];
    $('bar').scrollIntoView({ block: 'center' }); // parts off the screen are not drawn
    await frames();
    const half = lit($('bar'));
    $('bar').setAttribute('value', '60');
    await frames();
    out.fuller = lit($('bar')) > half * 1.4;

    // details: shut hides what is inside
    const shut = [$('more').open, $('inside').getBoundingClientRect().height];
    $('more').shadowRoot.querySelector('button').click();
    $('more').scrollIntoView();
    await frames(4);
    out.details = [shut, $('more').open, $('more').hasAttribute('open'), $('inside').getBoundingClientRect().height, lit($('inside')) > 10];

    $('chart').scrollIntoView();
    await frames();
    out.chart = [$('chart').getAttribute('role'), $('chart').getAttribute('aria-label'), lit($('chart')) > 300];
    const [left, right] = $('row').children;
    const stacked = right.getBoundingClientRect().top > left.getBoundingClientRect().top;
    left.style.flexBasis = right.style.flexBasis = '0'; // let two fit in 600 pixels
    out.row = [stacked, left.getBoundingClientRect().top === right.getBoundingClientRect().top, right.getBoundingClientRect().left - left.getBoundingClientRect().right];
    out.spacer = height('gap');

    // a backdrop fills the page behind everything
    $('gap').scrollIntoView();
    await frames();
    const blank = lit($('gap'));
    root.prepend(document.createElement('dot-backdrop'));
    await frames();
    out.backdrop = [blank, lit($('gap')) > 100, root.querySelector('dot-backdrop').animated];
    root.remove();

    // from JSON, a button's action carries the values of the fields
    let detail = null;
    const site = dotSite(document.body, {
      blocks: [
        { type: 'input', name: 'who', value: 'Nessie', label: 'Who' },
        { type: 'check', name: 'ok', text: 'Agree', checked: true },
        { type: 'list', items: ['a', 'b'], ordered: true },
        { type: 'quote', text: 'q' },
        { type: 'badge', text: 'b' },
        { type: 'progress', value: 5, max: 10 },
        { type: 'details', summary: 's', blocks: [{ type: 'text', text: 't' }] },
        { type: 'chart', values: [1, 2], labels: ['x', 'y'], kind: 'line' },
        { type: 'backdrop', strength: 0.2 },
        { type: 'spacer', size: 3 },
        { type: 'button', text: 'Go', action: 'go', id: 'go' },
      ],
    }, { hash: false, onAction: (d) => (detail = d) });
    await frames();
    site.element.querySelector('#go').control.click();
    out.json = [detail.values, site.element.querySelector('dot-chart').getAttribute('type'), site.element.querySelectorAll('dot-list > div').length];
    const fails = (block) => {
      try {
        dotSite(document.createElement('div'), { blocks: [block] }, { hash: false });
        return 'no error';
      } catch (error) {
        return error.message;
      }
    };
    out.errors = [fails({ type: 'list', items: [] }), fails({ type: 'chart', values: ['a'] }), fails({ type: 'input' })];
    return out;
  });
  assert.deepEqual(out.list, ['list', 'listitem', (4 * 10 - 1 + 5) * 4], 'two items on four lines of 23 characters, and half a line between them');
  assert.deepEqual(out.quote, ['blockquote', 36, true]);
  assert.deepEqual(out.badge, [(3 * 6 - 1 + 6) * 4, true]);
  assert.deepEqual(out.input, ['INPUT', 'Your name', (15 + 12) * 4]);
  assert.deepEqual(out.typed, ['Nessie', true, 1, true]);
  assert.equal(out.set, 'Kelpie');
  assert.deepEqual(out.checks, [true, true, true, 'switch']);
  assert.deepEqual(out.form, { name: 'Kelpie', news: 'on', sw: 'on' });
  assert.deepEqual(out.progress, ['progressbar', '50', false, true]);
  assert.equal(out.fuller, true);
  assert.deepEqual(out.details, [[false, 0], true, true, 36, true]);
  assert.deepEqual(out.chart, ['img', 'Chart: a 1, b 3, c 2', true]);
  assert.deepEqual(out.row, [true, true, 20], 'wraps when narrow; else side by side, 5 dots apart');
  assert.equal(out.spacer, 40);
  assert.deepEqual(out.backdrop, [0, true, true]);
  assert.deepEqual(out.json, [{ who: 'Nessie', ok: true }, 'line', 2]);
  assert.match(out.errors[0], /blocks\[0\] \(list\): "items" must be a list of texts/);
  assert.match(out.errors[1], /\(chart\): "values" must be a list of numbers/);
  assert.match(out.errors[2], /\(input\): "name" is needed/);
});

await test('dot-ui: inline links, table, tabs, select, radio, slider and text area', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    const { dotSite } = await import('/src/dot-site.js');
    const frames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    document.body.style.cssText = 'margin:0;background:#000';
    document.body.innerHTML = `
      <dot-page pitch="4" style="padding:40px;--dot-width:600px">
        <dot-text id="rich">Go <a id="link" href="#there">there now</a> or <strong>stay</strong></dot-text>
        <dot-table id="table"><table>
          <tr><th>Name</th><th>Seats</th></tr>
          <tr><td>Morning</td><td>12</td></tr>
          <tr><td>Noon</td><td>4</td></tr>
        </table></dot-table>
        <dot-tabs id="tabs">
          <dot-tab label="One"><dot-text id="first">First</dot-text></dot-tab>
          <dot-tab label="Two"><dot-text id="second">Second</dot-text></dot-tab>
        </dot-tabs>
        <form id="form">
          <dot-select id="pick" name="pick" label="Pick" value="b"><option value="a">Alpha</option><option value="b">Beta</option></dot-select>
          <dot-radio id="deck" name="deck" label="Deck"><option>Inside</option><option selected>Outside</option></dot-radio>
          <dot-slider id="seats" name="seats" label="Seats" min="1" max="11" value="6"></dot-slider>
          <dot-textarea id="notes" name="notes" label="Notes" rows="3"></dot-textarea>
        </form>
      </dot-page>`;
    const root = document.querySelector('dot-page');
    const $ = (id) => document.getElementById(id);
    await frames();
    const dots = () => {
      const doc = new DOMParser().parseFromString(root.screen.toSVG(), 'image/svg+xml');
      const shift = new DOMMatrix(getComputedStyle(root.shadowRoot.querySelector('canvas')).transform);
      return [...doc.querySelectorAll('circle')].map((c) => [Number(c.getAttribute('cx')) + shift.e, Number(c.getAttribute('cy')) + shift.f]);
    };
    const lit = (element, all = dots()) => {
      const box = element.getBoundingClientRect();
      return all.filter(([x, y]) => x > box.left && x < box.right && y > box.top && y < box.bottom).length;
    };
    const out = {};

    // a link inside text: underlined, with an unseen copy over its words
    const rich = $('rich');
    const hit = rich.shadowRoot.querySelector('.hit');
    const box = hit.getBoundingClientRect();
    const origin = rich.getBoundingClientRect();
    out.link = {
      text: rich.source.text,
      href: hit.getAttribute('href'),
      at: [(box.left - origin.left) / 4, box.width / 4, box.height / 4], // after "Go ": 3 characters in
      real: $('link').href.endsWith('#there'),
    };
    const underline = dots().filter(([x, y]) => Math.abs(y - (origin.top + 8 * 4 + 2)) < 1 && x > box.left && x < box.right).length;
    const plain = lit(rich);
    $('link').focus();
    $('link').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    await frames();
    out.linkDots = [underline, lit(rich) > plain + 100];
    $('link').blur();
    hit.click();
    out.followed = location.hash;

    out.table = [$('table').getBoundingClientRect().height, $('table').querySelector('th').textContent, lit($('table')) > 150];

    // tabs: one panel at a time, arrows move, buttons are real tabs
    const tabs = $('tabs');
    const buttons = () => [...tabs.shadowRoot.querySelectorAll('[role=tab]')];
    let changes = 0;
    tabs.addEventListener('change', () => changes++);
    out.tabs = [buttons().map((b) => [b.textContent, b.getAttribute('aria-selected'), b.tabIndex]), $('first').offsetHeight > 0, $('second').offsetHeight];
    buttons()[1].click();
    await frames();
    out.second = [tabs.selected, $('first').offsetHeight, $('second').offsetHeight > 0, lit($('second')) > 30, changes];
    buttons()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await frames();
    out.wrapped = [tabs.selected, tabs.shadowRoot.activeElement?.textContent];

    // the fields
    out.select = [$('pick').value, $('pick').control.options.length, $('pick').getBoundingClientRect().height];
    $('pick').control.value = 'a';
    $('pick').control.dispatchEvent(new Event('change'));
    out.radio = [$('deck').value, $('deck').shadowRoot.querySelectorAll('input[type=radio]').length, $('deck').getBoundingClientRect().height];
    $('deck').shadowRoot.querySelector('input').click();
    const knob = lit($('seats'));
    $('seats').value = 11;
    await frames();
    out.slider = [$('seats').value, $('seats').control.type, lit($('seats')) > knob];
    const area = $('notes');
    const empty = lit(area);
    area.control.focus();
    area.control.value = 'one two three four five six seven eight nine ten eleven twelve thirteen';
    area.control.dispatchEvent(new Event('input', { bubbles: true }));
    await frames();
    out.area = [area.value.length, lit(area) > empty + 100, area.getBoundingClientRect().height, area.animated];
    out.form = Object.fromEntries(new FormData($('form')));
    root.remove();
    history.replaceState(null, '', location.pathname);

    // from JSON
    let detail = null;
    const site = dotSite(document.body, {
      blocks: [
        { type: 'text', text: 'See [the docs](https://example.com/docs) and *this*. <b>not html</b>', id: 't' },
        { type: 'table', columns: ['A', 'B'], rows: [['x', 1], ['y', 22]] },
        { type: 'tabs', tabs: [{ label: 'One', blocks: [{ type: 'text', text: 'a' }] }, { label: 'Two', blocks: [] }], selected: 1 },
        { type: 'select', name: 's', options: ['p', { value: 'q', text: 'Q' }], value: 'q' },
        { type: 'radio', name: 'r', options: ['m', 'n'], value: 'n' },
        { type: 'slider', name: 'n', min: 0, max: 10, value: 3 },
        { type: 'textarea', name: 'x', value: 'hi' },
        { type: 'button', text: 'Go', action: 'go', id: 'go' },
      ],
    }, { hash: false, onAction: (d) => (detail = d) });
    await frames();
    const t = site.element.querySelector('#t');
    site.element.querySelector('#go').control.click();
    out.json = {
      links: [...t.querySelectorAll('a')].map((a) => [a.textContent, a.href]),
      strong: t.querySelector('strong').textContent,
      noHtml: t.querySelector('b') === null && t.textContent.includes('<b>not html</b>'),
      cells: site.element.querySelectorAll('dot-table td').length,
      tab: site.element.querySelector('dot-tabs').selected,
      values: detail.values,
    };
    const fails = (block) => {
      try {
        dotSite(document.createElement('div'), { blocks: [block] }, { hash: false });
        return 'no error';
      } catch (error) {
        return error.message;
      }
    };
    out.errors = [
      fails({ type: 'text', text: '[x](javascript:alert(1))' }),
      fails({ type: 'select', name: 's', options: [] }),
      fails({ type: 'tabs', tabs: [{ blocks: [] }] }),
      fails({ type: 'table', rows: 'no' }),
    ];
    return out;
  });
  assert.deepEqual(out.link, { text: 'Go there now or stay', href: '#there', at: [18, 9 * 6 - 1, 9], real: true });
  assert.deepEqual(out.linkDots, [53, true], 'underlined, and filled when it has the keyboard');
  assert.equal(out.followed, '#there');
  assert.deepEqual(out.table, [(3 * 10 - 1) * 4, 'Name', true]);
  assert.deepEqual(out.tabs, [[['One', 'true', 0], ['Two', 'false', -1]], true, 0]);
  assert.deepEqual(out.second, [1, 0, true, true, 1]);
  assert.deepEqual(out.wrapped, [0, 'One'], 'the right arrow goes round to the first tab');
  assert.deepEqual(out.select, ['b', 2, (15 + 12) * 4]);
  assert.deepEqual(out.radio, ['Outside', 2, (12 + 22) * 4]);
  assert.deepEqual(out.slider, ['11', 'range', true]);
  assert.deepEqual(out.area, [71, true, (3 * 10 + 5 + 12) * 4, true]);
  assert.deepEqual(out.form, { pick: 'a', deck: 'Inside', seats: '11', notes: 'one two three four five six seven eight nine ten eleven twelve thirteen' });
  assert.deepEqual(out.json, {
    links: [['the docs', 'https://example.com/docs']],
    strong: 'this',
    noHtml: true,
    cells: 4,
    tab: 1,
    values: { s: 'q', r: 'n', n: '3', x: 'hi' },
  });
  assert.match(out.errors[0], /\(text\): "link" may not be a javascript: address/);
  assert.match(out.errors[1], /\(select\): "options" must be a list/);
  assert.match(out.errors[2], /\(tabs\)\.tabs\[0\]: "label" is needed/);
  assert.match(out.errors[3], /\(table\): "rows" must be a list of rows/);
});

await test('dot-ui: icons, alert, card, header, footer, dialog, toast and tips', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    const { dotSite } = await import('/src/dot-site.js');
    const { icons } = await import('/src/dot-ui.js');
    const frames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    document.body.style.cssText = 'margin:0;background:#000';
    document.body.innerHTML = `
      <dot-page pitch="4" style="padding:40px;--dot-width:800px">
        <dot-header id="head" heading="Site" href="#top">
          <dot-button id="one" href="#one">One</dot-button>
          <dot-button href="#two">Two</dot-button>
        </dot-header>
        <dot-icon id="heart" name="heart" label="Like"></dot-icon>
        <dot-icon id="deco" name="star" scale="2"></dot-icon>
        <dot-button id="iconOnly" icon="plus" label="Add"></dot-button>
        <dot-button id="both" icon="check">Done</dot-button>
        <dot-alert id="warn" kind="warning">Careful</dot-alert>
        <dot-card id="card" heading="Card" src="/demo/assets/loch.svg" alt="Loch"><dot-text id="inCard">Inside</dot-text></dot-card>
        <dot-text id="under" tip="A tip">Hover me</dot-text>
        <dot-dialog id="dlg" heading="Sure?"><dot-text id="inDlg">Inside the dialog</dot-text><dot-button id="no">No</dot-button></dot-dialog>
        <dot-footer id="foot"><dot-text>Foot</dot-text></dot-footer>
      </dot-page>`;
    const root = document.querySelector('dot-page');
    const $ = (id) => document.getElementById(id);
    await frames(5);
    const dots = () => {
      const doc = new DOMParser().parseFromString(root.screen.toSVG(), 'image/svg+xml');
      const shift = new DOMMatrix(getComputedStyle(root.shadowRoot.querySelector('canvas')).transform);
      return [...doc.querySelectorAll('circle')].map((c) => [Number(c.getAttribute('cx')) + shift.e, Number(c.getAttribute('cy')) + shift.f]);
    };
    const lit = (target, all = dots()) => {
      const box = target instanceof Element ? target.getBoundingClientRect() : target;
      return all.filter(([x, y]) => x > box.left && x < box.right && y > box.top && y < box.bottom).length;
    };
    const out = {};

    // icons
    const count = (name) => icons[name].join('').replace(/\./g, '').length;
    out.icons = [Object.values(icons).every((rows) => rows.length === 7 && rows.every((row) => row.length === 7)), lit($('heart')) === count('heart'), lit($('deco')) === count('star') * 4];
    out.iconLabels = [$('heart').getAttribute('role'), $('heart').getAttribute('aria-label'), $('deco').getAttribute('aria-hidden')];
    out.buttons = [$('iconOnly').getBoundingClientRect().width / 4, $('iconOnly').control.getAttribute('aria-label'), $('both').getBoundingClientRect().width / 4];
    out.alert = [$('warn').getAttribute('role'), lit($('warn')) > count('warning') + 40];

    // header: wide, the links sit beside the name
    const head = $('head');
    const name = head.shadowRoot.querySelector('.name');
    out.header = [head.hasAttribute('compact'), name.getAttribute('href'), name.textContent, $('one').getBoundingClientRect().top < name.getBoundingClientRect().bottom, lit(name) > 60];

    // a card holds components in its own shadow root, and they still draw
    await new Promise((done) => setTimeout(done, 300));
    const card = $('card');
    const picture = card.shadowRoot.querySelector('dot-image');
    $('card').scrollIntoView();
    await frames(4);
    out.card = [picture.page === root, lit(picture) > 2000, card.shadowRoot.querySelector('dot-heading').textContent, lit($('inCard')) > 30];

    // a tip shows for whatever is pointed at
    $('under').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, composed: true }));
    await frames(4);
    const tip = root.shadowRoot.querySelector('dot-tooltip');
    const tipBox = tip.getBoundingClientRect();
    out.tip = [tip.textContent, tip.hidden, tipBox.bottom <= $('under').getBoundingClientRect().top, lit(tip) > 40, $('under').getAttribute('aria-description')];
    $('under').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, composed: true }));
    out.tipGone = tip.hidden;

    // a toast
    const toast = root.toast('Saved', { time: 900 });
    await frames(4);
    out.toast = [toast.getAttribute('role'), lit(toast) > 60, innerHeight - toast.getBoundingClientRect().bottom];
    await new Promise((done) => setTimeout(done, 1100));
    out.toastGone = !toast.isConnected;

    // a dialog: over everything, and the page behind loses half its dots
    scrollTo(0, 0);
    await frames(4);
    const dialog = $('dlg');
    const native = dialog.shadowRoot.querySelector('dialog');
    const headBefore = lit(name);
    out.shut = [dialog.open, native.open, $('inDlg').getBoundingClientRect().height];
    dialog.show();
    await frames(5);
    const inner = native.getBoundingClientRect();
    out.dialog = {
      open: [dialog.open, native.open, native.matches(':modal')],
      centred: Math.abs(inner.left + inner.width / 2 - innerWidth / 2) < 12,
      text: lit($('inDlg')) > 80,
      dimmed: lit(name) < headBefore * 0.7 && lit(name) > headBefore * 0.3,
      label: native.getAttribute('aria-label'),
    };
    let closed = 0;
    dialog.addEventListener('close', () => closed++);
    dialog.shadowRoot.querySelector('.shut').click();
    await frames(4);
    out.closed = [dialog.open, native.open, closed, lit(name) === headBefore];

    // narrow: the links fold behind a menu button
    root.style.setProperty('--dot-width', '400px');
    await frames(5);
    const toggle = head.shadowRoot.querySelector('.toggle');
    const folded = [head.hasAttribute('compact'), $('one').getBoundingClientRect().height];
    toggle.click();
    await frames(4);
    const opened = [head.hasAttribute('open'), toggle.getAttribute('aria-expanded'), $('one').getBoundingClientRect().height > 0];
    $('one').control.click();
    await frames();
    out.menu = [folded, opened, head.hasAttribute('open')];
    out.footer = [$('foot').getAttribute('role')];
    root.remove();
    history.replaceState(null, '', location.pathname);

    // from JSON: header and footer on every page, tips, toasts and dialogs
    const site = dotSite(document.body, {
      title: 'Shop',
      nav: [{ text: 'Home', to: 'home' }, { icon: 'search', label: 'Search', to: 'find' }],
      footer: [{ type: 'text', text: 'The foot' }],
      pages: {
        home: [
          { type: 'card', heading: 'C', blocks: [{ type: 'alert', kind: 'ok', text: 'Fine' }] },
          { type: 'icon', name: 'heart', tip: 'Like it' },
          { type: 'button', text: 'Ask', show: 'ask', id: 'open' },
          { type: 'button', text: 'Say', toast: 'Hello', id: 'say' },
          { type: 'dialog', id: 'ask', heading: 'Sure?', blocks: [{ type: 'button', text: 'No', hide: 'ask', id: 'no' }] },
        ],
        find: [{ type: 'heading', text: 'Find' }],
      },
    }, { hash: false });
    await frames();
    const page = site.element;
    const q = (id) => page.querySelector(`#${id}`);
    const header = page.querySelector('dot-header');
    q('open').control.click();
    const opens = q('ask').open;
    q('no').control.click();
    q('say').control.click();
    await frames();
    out.json = {
      header: [header.getAttribute('heading'), header.getAttribute('href'), header.querySelectorAll('dot-button').length, header.querySelector('dot-button[icon]').control.getAttribute('aria-label')],
      footer: page.querySelector('dot-footer dot-text').textContent,
      tip: page.querySelector('dot-icon').getAttribute('tip'),
      dialog: [opens, q('ask').open],
      toast: page.shadowRoot.querySelector('dot-toast')?.textContent,
    };
    site.go('find');
    out.everyPage = [page.querySelectorAll('dot-header').length, page.querySelectorAll('dot-footer').length];
    const fails = (block) => {
      try {
        dotSite(document.createElement('div'), { blocks: [block] }, { hash: false });
        return 'no error';
      } catch (error) {
        return error.message;
      }
    };
    out.errors = [fails({ type: 'button', icon: 'plus' }), fails({ type: 'dialog', heading: 'x' })];
    return out;
  });
  assert.deepEqual(out.icons, [true, true, true], 'every icon is 7 by 7 and drawn dot for dot');
  assert.deepEqual(out.iconLabels, ['img', 'Like', 'true']);
  assert.deepEqual(out.buttons, [7 + 8 + 2, 'Add', 7 + 3 + 23 + 8 + 2]);
  assert.deepEqual(out.alert, ['alert', true]);
  assert.deepEqual(out.header, [false, '#top', 'Site', true, true]);
  assert.deepEqual(out.card, [true, true, 'Card', true]);
  assert.deepEqual(out.tip, ['A tip', false, true, true, 'A tip']);
  assert.equal(out.tipGone, true);
  assert.deepEqual(out.toast, ['status', true, 40]);
  assert.equal(out.toastGone, true);
  assert.deepEqual(out.shut, [false, false, 0]);
  assert.deepEqual(out.dialog, { open: [true, true, true], centred: true, text: true, dimmed: true, label: 'Sure?' });
  assert.deepEqual(out.closed, [false, false, 1, true]);
  assert.deepEqual(out.menu, [[true, 0], [true, 'true', true], false], 'folds, opens, and shuts when a link is chosen');
  assert.deepEqual(out.footer, ['contentinfo']);
  assert.deepEqual(out.json, {
    header: ['Shop', '#/home', 2, 'Search'],
    footer: 'The foot',
    tip: 'Like it',
    dialog: [true, false],
    toast: 'Hello',
  });
  assert.deepEqual(out.everyPage, [1, 1]);
  assert.match(out.errors[0], /\(button\): "label" is needed/);
  assert.match(out.errors[1], /\(dialog\): "id" is needed/);
});

await test('dot-ui: code, ticker, avatar, stat, countdown, breadcrumb, pagination, carousel, menu, grid', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    const { dotSite } = await import('/src/dot-site.js');
    const frames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    document.body.style.cssText = 'margin:0;background:#000';
    const soon = new Date(Date.now() + 90061500).toISOString(); // 1 day, 1 hour, 1 minute, 1.5 seconds
    document.body.innerHTML = `
      <dot-page pitch="4" style="padding:40px;--dot-width:800px">
        <dot-breadcrumb id="crumb"><a href="#a">Home</a> <a href="#b">Docs</a> <span>Page</span></dot-breadcrumb>
        <dot-code id="code">
            if (x) {
              go();
            }
        </dot-code>
        <dot-ticker id="tick" speed="40">Round and round</dot-ticker>
        <dot-avatar id="ada" name="Ada Lovelace" size="20"></dot-avatar>
        <dot-skeleton id="bones" lines="2"></dot-skeleton>
        <dot-stat id="stat" value="42" label="Answers"></dot-stat>
        <dot-countdown id="count" to="${soon}"></dot-countdown>
        <dot-pagination id="pages" name="p" pages="20" page="10"></dot-pagination>
        <dot-carousel id="show"><dot-text id="s1">One</dot-text><dot-text id="s2">Two</dot-text><dot-text id="s3">Three</dot-text></dot-carousel>
        <dot-menu id="menu" label="More"><dot-button id="m1">First</dot-button><dot-button id="m2">Second</dot-button></dot-menu>
        <dot-grid id="grid" min="40" gap="5"><dot-text>A</dot-text><dot-text>B</dot-text><dot-text>C</dot-text></dot-grid>
      </dot-page>`;
    const root = document.querySelector('dot-page');
    const $ = (id) => document.getElementById(id);
    await frames(5);
    const dots = () => {
      const doc = new DOMParser().parseFromString(root.screen.toSVG(), 'image/svg+xml');
      const shift = new DOMMatrix(getComputedStyle(root.shadowRoot.querySelector('canvas')).transform);
      return [...doc.querySelectorAll('circle')].map((c) => [Number(c.getAttribute('cx')) + shift.e, Number(c.getAttribute('cy')) + shift.f, Number(c.getAttribute('r'))]);
    };
    const lit = (target, all = dots()) => {
      const box = target instanceof Element ? target.getBoundingClientRect() : target;
      return all.filter(([x, y]) => x > box.left && x < box.right && y > box.top && y < box.bottom).length;
    };
    const out = {};

    out.crumb = [$('crumb').source.text, $('crumb').getAttribute('role'), $('crumb').shadowRoot.querySelectorAll('.hit').length];
    out.code = [$('code').getBoundingClientRect().height, lit($('code')) > 100];
    await new Promise((done) => setTimeout(done, 300));
    await frames(2);
    out.ticker = [$('tick').animated, lit($('tick')) > 50, $('tick').textContent];
    out.avatar = [$('ada').getBoundingClientRect().width, $('ada').getAttribute('aria-label'), lit($('ada')) > 40];
    out.skeleton = [$('bones').getAttribute('aria-hidden'), dots().filter(([x, y, r]) => lit($('bones'), [[x, y]]) && r < 1.2).length > 100];
    out.stat = [$('stat').getAttribute('aria-label'), $('stat').shadowRoot.querySelector('.value').textContent, lit($('stat')) > 60];
    out.countdown = [/^1d 01:0[01]:\d\d$/.test($('count').shadowRoot.querySelector('dot-text').textContent), $('count').getAttribute('role'), $('count').remaining > 90000];
    let done = 0;
    $('count').addEventListener('done', () => done++);
    $('count').setAttribute('to', new Date(Date.now() - 1000).toISOString());
    out.countdownDone = [$('count').shadowRoot.querySelector('dot-text').textContent, done];

    // pagination: first, last, the page and its neighbours, with gaps
    const pages = $('pages');
    const labels = () => [...pages.shadowRoot.querySelectorAll('button')].map((b) => b.dataset.page);
    let turned = 0;
    pages.addEventListener('change', () => turned++);
    out.pagination = [labels(), pages.value];
    pages.shadowRoot.querySelector('button[aria-label="Next page"]').click();
    pages.shadowRoot.querySelector('button[data-page="20"]').click();
    out.paged = [pages.value, turned, labels(), pages.shadowRoot.querySelector('button[aria-label="Next page"]').disabled];

    // carousel: one slide at a time, round the ends
    const show = $('show');
    const seen = () => ['s1', 's2', 's3'].map((id) => $(id).getBoundingClientRect().height > 0);
    out.carousel = [seen(), show.getAttribute('aria-roledescription')];
    show.shadowRoot.querySelector('.prev').click();
    await frames();
    out.wrapped = [show.selected, seen()];
    show.dispatchEvent(new PointerEvent('pointerdown', { clientX: 300 }));
    show.dispatchEvent(new PointerEvent('pointerup', { clientX: 200 })); // a swipe to the left
    out.swiped = show.selected;

    // menu: opens over the page, shuts on a choice, on Escape and on a click outside
    const menu = $('menu');
    const toggle = menu.shadowRoot.querySelector('.toggle');
    menu.scrollIntoView();
    await frames();
    const shut = [$('m1').getBoundingClientRect().height, toggle.getAttribute('aria-expanded')];
    toggle.click();
    await frames(4);
    const open = [$('m1').getBoundingClientRect().height > 0, toggle.getAttribute('aria-expanded'), lit($('m1')) > 40, lit(menu.shadowRoot.querySelector('.list')) > 150];
    $('m1').control.click();
    const afterChoice = menu.hasAttribute('open');
    toggle.click();
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const afterEscape = menu.hasAttribute('open');
    toggle.click();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    out.menu = [shut, open, afterChoice, afterEscape, menu.hasAttribute('open')];

    const cells = [...$('grid').children].map((c) => c.getBoundingClientRect());
    out.grid = [cells.every((c) => c.top === cells[0].top), Math.round(cells[1].left - cells[0].right)];
    root.remove();

    // from JSON
    let detail = null;
    const site = dotSite(document.body, {
      pages: {
        home: [
          { type: 'breadcrumb', items: [{ text: 'Home', to: 'home' }, { text: 'Out', href: 'https://example.com/' }, { text: 'Here' }] },
          { type: 'grid', blocks: [{ type: 'stat', value: 7, label: 'Days' }, { type: 'avatar', name: 'Bo Peep' }] },
          { type: 'code', text: 'a\n  b' },
          { type: 'ticker', text: 'news' },
          { type: 'skeleton' },
          { type: 'countdown', to: '2030-01-01T00:00:00Z' },
          { type: 'carousel', blocks: [{ type: 'text', text: 'x' }, { type: 'text', text: 'y' }] },
          { type: 'menu', label: 'Menu', items: [{ text: 'Hi', toast: 'Hi' }] },
          { type: 'pagination', name: 'p', pages: 5, page: 2, action: 'turn' },
        ],
      },
    }, { hash: false, onAction: (d) => (detail = d) });
    await frames();
    const page = site.element;
    page.querySelector('dot-pagination').go(4);
    out.json = {
      crumb: [...page.querySelectorAll('dot-breadcrumb > *')].map((n) => [n.localName, n.getAttribute('href')]),
      action: [detail.name, detail.values.p],
      made: ['dot-stat', 'dot-avatar', 'dot-code', 'dot-ticker', 'dot-skeleton', 'dot-countdown', 'dot-carousel', 'dot-menu'].every((tag) => page.querySelector(tag)),
      code: page.querySelector('dot-code').textContent,
      menuItems: page.querySelectorAll('dot-menu dot-button').length,
    };
    const fails = (block) => {
      try {
        dotSite(document.createElement('div'), { blocks: [block] }, { hash: false });
        return 'no error';
      } catch (error) {
        return error.message;
      }
    };
    out.errors = [fails({ type: 'countdown', to: 'tomorrow-ish' }), fails({ type: 'pagination' }), fails({ type: 'stat', label: 'x' }), fails({ type: 'breadcrumb', items: [{ text: 'a', to: 'nowhere' }] })];
    return out;
  });
  assert.deepEqual(out.crumb, ['Home > Docs > Page', 'navigation', 2]);
  assert.deepEqual(out.code, [(3 * 10 - 1 + 10) * 4, true], 'three lines, with their shared indent taken off');
  assert.deepEqual(out.ticker, [true, true, 'Round and round']);
  assert.deepEqual(out.avatar, [80, 'Ada Lovelace', true]);
  assert.deepEqual(out.skeleton, ['true', true], 'drawn in small, faint dots');
  assert.deepEqual(out.stat, ['Answers: 42', '42', true]);
  assert.deepEqual(out.countdown, [true, 'timer', true]);
  assert.deepEqual(out.countdownDone, ['00:00:00', 1]);
  assert.deepEqual(out.pagination, [['9', '1', '9', '10', '11', '20', '11'], 10]);
  assert.deepEqual(out.paged, [20, 2, ['19', '1', '19', '20', '21'], true]);
  assert.deepEqual(out.carousel, [[true, false, false], 'carousel']);
  assert.deepEqual(out.wrapped, [2, [false, false, true]]);
  assert.equal(out.swiped, 0);
  assert.deepEqual(out.menu, [[0, 'false'], [true, 'true', true, true], false, false, false]);
  assert.deepEqual(out.grid, [true, 20]);
  assert.deepEqual(out.json, {
    crumb: [['a', '#/home'], ['a', 'https://example.com/'], ['span', null]],
    action: ['turn', 4],
    made: true,
    code: 'a\n  b',
    menuItems: 1,
  });
  assert.match(out.errors[0], /\(countdown\): "to" must be a date and time/);
  assert.match(out.errors[1], /\(pagination\): "pages" must be a number/);
  assert.match(out.errors[2], /\(stat\): "value" is needed/);
  assert.match(out.errors[3], /items\[0\]: "to" names a page that does not exist: nowhere/);
});

await test('dot-ui: own shading and colour, bold, split, file, dates, validation, video, sound', async (page) => {
  await blank(page);
  const out = await page.evaluate(async () => {
    await import('/src/dot-ui.js');
    const frames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    document.body.style.cssText = 'margin:0;background:#000';
    document.body.innerHTML = `
      <dot-page pitch="4" color="#00ff00" style="padding:40px;--dot-width:800px">
        <dot-heading id="bold" level="2">Hm</dot-heading>
        <dot-heading id="plain" level="2" weight="normal">Hm</dot-heading>
        <dot-grid min="40">
          <dot-image id="colour" src="/demo/assets/loch.svg" color-mode="picture" ratio="2/1"></dot-image>
          <dot-image id="mono" src="/demo/assets/loch.svg" ratio="2/1"></dot-image>
          <dot-image id="dither" src="/demo/assets/loch.svg" mode="dither" ratio="2/1"></dot-image>
        </dot-grid>
        <dot-split id="split" side="30" main="60"><dot-text id="side">Side</dot-text><dot-text id="main">Main</dot-text></dot-split>
        <form id="form">
          <dot-input id="name" name="name" label="Name" required></dot-input>
          <dot-input id="day" name="day" label="Day" type="date"></dot-input>
          <dot-input id="code" name="code" label="Code" pattern="[A-Z]{3}" value="abc"></dot-input>
          <dot-select id="pick" name="pick" label="Pick" required><option value="">Choose</option><option>One</option></dot-select>
          <dot-file id="file" name="file" label="File"></dot-file>
          <dot-slider id="bare" name="bare" plain></dot-slider>
        </form>
        <dot-video id="film" src="/demo/assets/boat.webm" alt="A boat"></dot-video>
        <dot-visualiser id="sound" src="/demo/assets/tune.wav" bars="16"></dot-visualiser>
      </dot-page>`;
    const root = document.querySelector('dot-page');
    const $ = (id) => document.getElementById(id);
    await wait(500);
    await frames(4);
    const circles = (element) => {
      const box = element.getBoundingClientRect();
      const doc = new DOMParser().parseFromString(root.screen.toSVG(), 'image/svg+xml');
      const shift = new DOMMatrix(getComputedStyle(root.shadowRoot.querySelector('canvas')).transform);
      return [...doc.querySelectorAll('circle')]
        .map((c) => ({ x: Number(c.getAttribute('cx')) + shift.e, y: Number(c.getAttribute('cy')) + shift.f, r: Number(c.getAttribute('r')), fill: c.getAttribute('fill') }))
        .filter((c) => c.x > box.left && c.x < box.right && c.y > box.top && c.y < box.bottom);
    };
    const out = {};

    // bold headings
    out.bold = [$('bold').source.options.weight, $('plain').source.options.weight, circles($('bold')).length > circles($('plain')).length * 1.2];

    // one picture in colour puts the screen in colour; the rest keep the dot colour
    const fills = (id) => new Set(circles($(id)).map((c) => c.fill));
    const sizes = (id) => new Set(circles($(id)).map((c) => c.r));
    out.shading = {
      screen: root.screen.options.colorMode,
      colour: fills('colour').size > 30,
      mono: [...fills('mono')],
      dither: [[...fills('dither')], [...sizes('dither')]],
      shaded: sizes('mono').size > 10,
      text: [...fills('bold')],
    };

    // the split: side by side when there is room, stacked when not
    const beside = $('side').getBoundingClientRect().top === $('main').getBoundingClientRect().top;
    const narrower = $('side').getBoundingClientRect().width < $('main').getBoundingClientRect().width;
    root.style.setProperty('--dot-width', '300px');
    await frames(4);
    const stacked = $('main').getBoundingClientRect().top > $('side').getBoundingClientRect().top;
    root.style.setProperty('--dot-width', '800px');
    await frames(4);
    out.split = [beside, narrower, stacked];

    // rules on fields: nothing shown until the field is left or checked
    const name = $('name');
    const quiet = [name.error, name.getBoundingClientRect().height, $('form').checkValidity()];
    const failed = name.check();
    await frames();
    const loud = [failed, name.error.length > 5, name.getBoundingClientRect().height];
    name.control.value = 'Nessie';
    name.control.dispatchEvent(new Event('input', { bubbles: true }));
    name.refresh();
    await frames();
    out.rules = [quiet, loud, [name.error, name.getBoundingClientRect().height]];
    out.pattern = [$('code').check(), $('pick').check(), $('pick').error.length > 5];
    $('code').value = 'ABC';
    $('pick').value = 'One';
    $('code').setAttribute('error', 'Taken');
    out.own = [$('code').error, $('pick').check()];
    $('code').removeAttribute('error');
    await frames();
    out.formGood = $('form').checkValidity();

    // dates and files
    $('day').value = '2027-06-21';
    const chosen = new DataTransfer();
    chosen.items.add(new File(['hello'], 'ticket.png', { type: 'image/png' }));
    $('file').control.files = chosen.files;
    $('file').control.dispatchEvent(new Event('change', { bubbles: true }));
    const sent = new FormData($('form'));
    out.fields = [$('day').control.type, $('file').value, sent.get('day'), sent.get('file') instanceof File && sent.get('file').name, $('bare').getBoundingClientRect().height];

    // video: its own controls
    const film = $('film');
    film.scrollIntoView();
    await wait(900);
    const $$ = (name) => film.shadowRoot.querySelector(name);
    const still = [film.media.tagName, film.media.paused, Number.isFinite(film.media.duration), $$('.play').getAttribute('icon'), $$('.time').textContent];
    const picture = circles($$('dot-image')).length;
    $$('.play').control.click();
    await wait(900);
    const playing = [film.media.paused, $$('.play').getAttribute('icon'), $$('.play').control.getAttribute('aria-label'), film.media.currentTime > 0.3];
    $$('.sound').control.click();
    $$('.seek').control.value = 500;
    $$('.seek').control.dispatchEvent(new Event('input', { bubbles: true, composed: true })); // as a real drag is
    await wait(250);
    const moved = [film.media.muted, $$('.sound').getAttribute('icon'), Math.abs(film.media.currentTime - film.media.duration / 2) < 1.2];
    $$('.play').control.click();
    await wait(150);
    out.video = [still, picture > 3000, playing, moved, film.media.paused];

    // sound: bars rise while it plays
    const sound = $('sound');
    sound.scrollIntoView();
    await frames(4);
    const quietBars = circles(sound).length;
    sound.toggle();
    let most = 0;
    let state = [];
    for (let i = 0; i < 12; i++) {
      await wait(120);
      most = Math.max(most, circles(sound).length);
      if (i === 4) state = [sound.animated, sound.shadowRoot.querySelector('button').getAttribute('aria-label')];
    }
    sound.toggle();
    await wait(100);
    out.sound = [sound.media.tagName, state, most > quietBars + 100, sound.animated];
    return out;
  });
  assert.deepEqual(out.bold, ['bold', 'normal', true]);
  assert.deepEqual(out.shading, {
    screen: 'picture',
    colour: true,
    mono: ['#00ff00'],
    dither: [['#00ff00'], [1.8]],
    shaded: true,
    text: ['#00ff00'],
  });
  assert.deepEqual(out.split, [true, true, true]);
  assert.deepEqual(out.rules, [['', 108, false], [false, true, 156], ['', 108]], 'a message, and room for it, only once checked');
  assert.deepEqual(out.pattern, [false, false, true]);
  assert.deepEqual(out.own, ['Taken', true]);
  assert.equal(out.formGood, true);
  assert.deepEqual(out.fields, ['date', 'ticket.png', '2027-06-21', 'ticket.png', 44]);
  assert.deepEqual(out.video[0], ['VIDEO', true, true, 'play', '0:00 / 0:05']);
  assert.equal(out.video[1], true);
  assert.deepEqual(out.video[2], [false, 'pause', 'Pause', true]);
  assert.deepEqual(out.video[3], [true, 'mute', true]);
  assert.equal(out.video[4], true);
  assert.deepEqual(out.sound, ['AUDIO', [true, 'Pause'], true, false]);
});

await test('dot-site: written out as HTML, and brought back to life', async (page) => {
  await blank(page);
  const html = await page.evaluate(async () => {
    const { dotSite } = await import('/src/dot-site.js');
    const site = dotSite(document.body, {
      title: 'Export <me>',
      theme: { preset: 'paper', pitch: 4, width: 700 },
      nav: [{ text: 'Home', to: 'home' }, { text: 'Two', to: 'two' }],
      footer: [{ type: 'text', text: 'The foot' }],
      start: 'home',
      pages: {
        home: [
          { type: 'heading', text: 'Welcome & hello' },
          { type: 'text', text: 'Read me without scripts. See [two](#/two).' },
          { type: 'input', name: 'who', label: 'Who', required: true },
          { type: 'button', text: 'Toggle', toggle: 'note', id: 'toggle' },
          { type: 'button', text: 'Send', action: 'send', validate: true, toast: 'Sent', id: 'send' },
          { type: 'panel', id: 'note', hidden: true, blocks: [{ type: 'text', text: 'A note' }] },
        ],
        two: [{ type: 'heading', text: 'Second page' }],
      },
    }, { hash: false });
    await new Promise((done) => setTimeout(done, 200));
    site.go('two'); // the file still opens on the start page
    return site.toHTML({ scripts: '/src/' });
  });
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<title>Export &lt;me><\/title>/);
  assert.match(html, /Read me without scripts\./, 'the words are in the file');
  assert.match(html, /<section data-page="two" hidden="">/);
  assert.doesNotMatch(html, /<section data-page="home" hidden/);
  assert.doesNotMatch(html, /<dot-(heading|text|button|input)[^>]*style=/, 'no sizes worked out by script are kept');
  assert.match(html, /<dot-page[^>]*style="--dot-width: ?700px;?"/);
  assert.match(html, /import \{ hydrate \} from '\/src\/dot-site\.js'/);

  await page.route('**/exported.html', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto(`${base}/exported.html`);
  await page.waitForFunction(() => document.querySelector('dot-page')?.screen);
  const out = await page.evaluate(async () => {
    const frames = async (n = 4) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    const root = document.querySelector('dot-page');
    const q = (id) => root.querySelector(`#${id}`);
    await frames();
    const visible = () => [...root.querySelectorAll('section')].filter((s) => !s.hidden).map((s) => s.dataset.page);
    const out = { theme: [root.getAttribute('theme'), root.pitch, getComputedStyle(document.body).backgroundColor], title: document.title, start: visible() };
    out.drawn = (root.screen.toSVG().match(/<circle/g) || []).length > 500;
    q('toggle').control.click();
    out.toggle = !q('note').hidden;
    let heard = null;
    root.addEventListener('dot-action', (event) => (heard = event.detail));
    q('send').control.click();
    await frames();
    const blocked = [heard, root.querySelector('dot-input').error.length > 5, root.shadowRoot.querySelector('dot-toast')];
    root.querySelector('dot-input').value = 'Nessie';
    q('send').control.click();
    await frames();
    out.send = [blocked, heard?.name, heard?.values, root.shadowRoot.querySelector('dot-toast')?.textContent];
    root.querySelectorAll('dot-header dot-button')[1].control.click();
    await frames();
    out.second = [visible(), location.hash, root.querySelectorAll('dot-header dot-button')[1].hasAttribute('current'), document.title];
    return out;
  });
  assert.deepEqual(out.theme, ['paper', 4, 'rgb(244, 239, 230)']);
  assert.equal(out.title, 'Export <me>: home');
  assert.deepEqual(out.start, ['home']);
  assert.equal(out.drawn, true);
  assert.equal(out.toggle, true);
  assert.deepEqual(out.send, [[null, true, null], 'send', { who: 'Nessie' }, 'Sent'], 'a button that validates does nothing until the fields are good');
  assert.deepEqual(out.second, [['two'], '#/two', true, 'Export <me>: two']);
});

await test('example site: what a screen reader is told', async (page) => {
  await page.goto(`${base}/demo/site.html#/forms`);
  await page.waitForFunction(() => window.site?.element?.screen);
  await page.waitForTimeout(400);
  const tree = await page.locator('body').ariaSnapshot();
  for (const line of [
    '- banner:',
    '- link "dot-site":',
    '- navigation:',
    '- link "Forms":',
    '- heading "Forms" [level=1]',
    '- textbox "Your name" [required]',
    '- textbox "Email" [required]',
    '- combobox "Sailing":',
    '- group "Where to sit":',
    '- radio "On deck" [checked]',
    '- slider "Seats": "2"',
    '- textbox "Anything else"',
    '- checkbox "Send me the newsletter" [checked]',
    '- switch "A switch"',
    '- button "Send"',
    '- contentinfo:',
  ]) {
    assert.ok(tree.includes(line), `the page should have: ${line}\n${tree}`);
  }
  assert.ok(!tree.includes('- text: Send me the newsletter'), 'a tick box says its label once');
  assert.ok(!tree.includes('canvas'), 'the dots themselves are hidden from it');

  // the keyboard reaches the header, then every field in turn
  const stops = [];
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Tab');
    stops.push(
      await page.evaluate(() => {
        let element = document.activeElement;
        while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
        return element.getAttribute('aria-label') || element.textContent.trim() || element.getRootNode().host?.textContent.trim();
      }),
    );
  }
  assert.deepEqual(stops, ['dot-site', 'Home', 'Blocks', 'Forms', 'More blocks', 'How', 'Your name', 'Email', 'Day']);
});

await test('example site: built from one JSON file', async (page) => {
  await page.goto(`${base}/demo/site.html`);
  await page.waitForFunction(() => window.site?.element?.screen);
  await page.waitForTimeout(700);
  const out = await page.evaluate(async () => {
    const root = window.site.element;
    const picture = root.querySelector('dot-image');
    picture.scrollIntoView();
    await new Promise((done) => setTimeout(done, 300));
    const fills = new Set(root.screen.toSVG().match(/fill="#[0-9a-f]{6}"/g));
    location.hash = '#/blocks';
    await new Promise((done) => setTimeout(done, 300));
    const clock = root.querySelector('dot-text[scale="3"]').textContent;
    [...root.querySelectorAll('dot-button')].find((button) => button.textContent === 'Count').control.click();
    return { colours: fills.size, page: window.site.page, clock, count: root.querySelector('#count').textContent };
  });
  assert.ok(out.colours > 50, `the picture is drawn in colour: ${out.colours} colours`);
  assert.equal(out.page, 'blocks');
  assert.match(out.clock, /^\d\d:\d\d:\d\d$/);
  assert.equal(out.count, 'Count: 1');
});

await test('page draws its own pointer and scroll bar', async (page) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`${base}/test/blank.html`);
  await page.evaluate(async () => {
    await import('/src/dot-ui.js');
    document.body.style.margin = '0';
    document.body.innerHTML =
      '<dot-page pitch="4"><dot-button id="b">Press</dot-button><dot-input id="i" label="Name"></dot-input>' +
      '<div style="height:3000px"></div></dot-page>';
    await new Promise((done) => setTimeout(done, 300));
    window.root = document.querySelector('dot-page');
    window.dots = () => {
      const doc = new DOMParser().parseFromString(window.root.screen.toSVG(), 'image/svg+xml');
      return [...doc.querySelectorAll('circle')].map((c) => ['cx', 'cy', 'r'].map((n) => Number(c.getAttribute(n))));
    };
    // The dots within a box round a place in the window.
    window.near = (x, y, reach = 48) =>
      window.dots().filter((d) => Math.abs(d[0] - x) < reach && Math.abs(d[1] - y) < reach).length;
    window.frames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
  });
  const control = () =>
    page.evaluate(() => getComputedStyle(document.querySelector('#b').shadowRoot.querySelector('button')).cursor);

  // without the attributes the browser's own are left alone
  await page.mouse.move(400, 300);
  await page.evaluate(() => window.frames());
  const plain = await page.evaluate(() => ({ near: window.near(400, 300), bar: innerWidth - document.documentElement.clientWidth }));
  assert.equal(plain.near, 0, 'no pointer is drawn');
  assert.notEqual(await control(), 'none');

  // cursor: an arrow in dots where the mouse is
  await page.evaluate(() => window.root.setAttribute('cursor', ''));
  await page.mouse.move(401, 301);
  await page.evaluate(() => window.frames());
  assert.equal(await page.evaluate(() => window.near(400, 300)), 37, 'the arrow has 37 dots');
  assert.equal(await control(), 'none', "the browser's pointer is hidden inside components");
  // a press sends out a ring, which is gone again soon after
  await page.mouse.move(500, 400);
  await page.mouse.down();
  const ringed = await page.evaluate(async () => {
    await window.frames(1);
    return window.near(500, 400);
  });
  await page.mouse.up();
  await page.waitForTimeout(450);
  const after = await page.evaluate(() => window.near(500, 400));
  assert.ok(ringed > after, `a ring spreads from a press: ${ringed} dots, then ${after}`);
  assert.equal(after, 37);
  // the pointer leaves with the mouse, and with the attribute
  await page.evaluate(() => window.root.setAttribute('cursor', 'auto'));
  await page.evaluate(() => window.frames());
  assert.equal(await page.evaluate(() => window.near(500, 400)), 0);
  assert.notEqual(await control(), 'none');

  // scrollbar: the browser's goes, and a thumb in dots follows the page
  const bar = await page.evaluate(async () => {
    window.root.setAttribute('scrollbar', '');
    await window.frames();
    const thumb = () => {
      const full = window.dots().filter((d) => d[0] > innerWidth - 24 && d[2] > 1.5);
      return { top: Math.min(...full.map((d) => d[1])), bottom: Math.max(...full.map((d) => d[1])), dots: full.length };
    };
    const out = { native: innerWidth - document.documentElement.clientWidth, start: thumb() };
    out.track = window.dots().filter((d) => d[0] > innerWidth - 24 && d[2] <= 1.5).length;
    scrollTo(0, document.documentElement.scrollHeight);
    await window.frames();
    out.end = thumb();
    scrollTo(0, 0);
    await window.frames();
    return out;
  });
  assert.equal(bar.native, 0, "the browser's scroll bar takes no room");
  assert.ok(bar.start.dots > 20 && bar.track > 50, `thumb ${bar.start.dots} dots, track ${bar.track}`);
  assert.ok(bar.start.top < 16 && bar.end.bottom > 584, `the thumb runs from top to bottom: ${bar.start.top} to ${bar.end.bottom}`);
  // dragging the thumb scrolls the page; pressing the track brings it
  await page.mouse.move(790, 30);
  await page.mouse.down();
  await page.mouse.move(790, 230, { steps: 4 });
  await page.mouse.up();
  const dragged = await page.evaluate(() => scrollY);
  assert.ok(dragged > 800 && dragged < 1400, `dragged to ${dragged}`);
  await page.mouse.click(790, 560);
  const jumped = await page.evaluate(() => scrollY);
  assert.ok(jumped > dragged + 500, `pressed the track: ${jumped}`);
  const off = await page.evaluate(async () => {
    window.root.removeAttribute('scrollbar');
    await window.frames();
    return window.dots().filter((d) => d[0] > innerWidth - 24).length;
  });
  assert.equal(off, 0, 'the scroll bar goes with the attribute');
});

await test('audit: contrast of dots, targets, names, headings and movement', async (page) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`${base}/test/blank.html`);
  const out = await page.evaluate(async () => {
    await import('/src/dot-ui.js');
    const { audit, dotContrast, coverage } = await import('/src/dot-audit.js');
    document.documentElement.lang = '';
    document.body.innerHTML =
      '<dot-page pitch="2" theme="paper" dot-size="0.9">' +
      '<dot-heading level="1">One</dot-heading><dot-heading level="3">Three</dot-heading>' +
      '<dot-text>Read <a href="#x">here</a>.</dot-text>' +
      '<dot-image src="/demo/assets/loch.svg"></dot-image>' +
      '<dot-button icon="cross"></dot-button><dot-ticker>Round and round</dot-ticker>' +
      '<div id="small" tabindex="0" style="width:20px;height:20px"></div></dot-page>';
    await new Promise((done) => setTimeout(done, 400));
    const root = document.querySelector('dot-page');
    const failing = (report) => report.failures.map((failure) => failure.criterion).sort();
    const bad = audit(root);
    const out = { bad: failing(bad), ratio: bad.contrast.ratio, solid: bad.contrast.solid, where: bad.failures.find((f) => f.criterion === '4.1.2').where };
    out.aa = failing(audit(root, { level: 'A' }));
    // put each thing right
    document.documentElement.lang = 'en';
    root.removeAttribute('dot-size'); // the paper preset's own, larger dots
    root.setAttribute('motion', 'reduce');
    root.querySelector('dot-heading[level="3"]').setAttribute('level', '2');
    root.querySelector('a').textContent = 'the timetable';
    root.querySelector('dot-image').setAttribute('alt', 'A loch');
    root.querySelector('dot-button').setAttribute('label', 'Close');
    root.querySelector('#small').remove();
    await new Promise((done) => setTimeout(done, 300));
    const good = audit(root);
    out.good = failing(good);
    out.goodRatio = good.contrast.ratio;
    out.manual = good.manual.length;
    out.button = (() => {
      const box = root.querySelector('dot-button').control.getBoundingClientRect();
      const seen = root.querySelector('dot-button').getBoundingClientRect();
      return [box.width, box.height, seen.width, seen.height, box.left + box.width / 2 - (seen.left + seen.width / 2)];
    })();
    out.cover = [coverage(0.9), coverage(1), coverage(1.3), coverage(1.5)].map((n) => Number(n.toFixed(3)));
    out.led = dotContrast({ color: '#fff', paper: '#000', dotSize: 0.9 }).ratio;
    return out;
  });
  assert.deepEqual(out.bad, ['1.1.1', '1.3.1', '1.4.11', '1.4.3', '1.4.6', '2.2.2', '2.4.9', '2.5.5', '2.5.8', '3.1.1', '4.1.2']);
  assert.deepEqual(out.aa, ['1.1.1', '1.3.1', '2.2.2', '3.1.1', '4.1.2'], 'level A leaves out the AA and AAA checks');
  assert.ok(out.ratio > 2 && out.ratio < 3 && out.solid > 15, `apart, dark dots on paper are ${out.ratio.toFixed(2)}:1`);
  assert.match(out.where[0], /^<dot-button>/);
  assert.deepEqual(out.good, [], 'nothing fails once each is put right');
  assert.ok(out.goodRatio >= 7, `the paper preset reaches ${out.goodRatio.toFixed(2)}:1`);
  assert.ok(out.manual >= 6, 'it says what a person must check');
  assert.ok(out.button[0] >= 44 && out.button[1] >= 44, `an icon button can be pressed over ${out.button[0]} by ${out.button[1]}`);
  assert.ok(out.button[2] < 44 && Math.abs(out.button[4]) < 0.6, 'while it is drawn smaller, about its middle');
  assert.deepEqual(out.cover, [0.636, 0.785, 0.987, 1]);
  assert.ok(Math.abs(out.led - 13.7) < 0.1, `white dots on black are ${out.led.toFixed(2)}:1`);
});

await test('the reader chooses: less movement, more contrast', async (page) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`${base}/test/blank.html`);
  await page.evaluate(async () => {
    await import('/src/dot-ui.js');
    document.body.innerHTML =
      '<dot-page pitch="4" transition="200"><dot-text id="t" speed="5" cursor>Typed out slowly, a letter at a time.</dot-text>' +
      '<dot-ticker id="k">Round and round</dot-ticker><dot-progress id="p"></dot-progress>' +
      '<dot-button id="m" data-motion="toggle">Less movement</dot-button>' +
      '<dot-button id="c" data-contrast="toggle">More contrast</dot-button></dot-page>';
    await new Promise((done) => setTimeout(done, 300));
    window.root = document.querySelector('dot-page');
    window.state = () => ({
      reader: window.root.reader,
      moving: ['t', 'k', 'p'].map((id) => document.getElementById(id).animated),
      transition: window.root.screen.options.transition,
      dotSize: window.root.screen.options.dotSize,
      pressed: ['m', 'c'].map((id) => document.getElementById(id).control.getAttribute('aria-pressed')),
      kept: [localStorage.getItem('dot-ui:motion'), localStorage.getItem('dot-ui:contrast')],
    });
  });
  const state = () => page.evaluate(() => window.state());
  const before = await state();
  assert.deepEqual(before.reader, { motion: 'full', contrast: 'normal' });
  assert.deepEqual(before.moving, [true, true, true]);
  assert.deepEqual([before.transition, before.dotSize], [200, 0.9]);
  assert.deepEqual(before.pressed, ['false', 'false']);

  // the buttons are switches, and what is chosen is kept
  await page.click('#m');
  await page.click('#c');
  await page.waitForTimeout(200);
  const chosen = await state();
  assert.deepEqual(chosen.reader, { motion: 'reduce', contrast: 'more' });
  assert.deepEqual(chosen.moving, [false, false, false], 'typing, the ticker and the busy bar all stop');
  assert.deepEqual([chosen.transition, chosen.dotSize], [0, 1.3]);
  assert.deepEqual(chosen.pressed, ['true', 'true']);
  assert.deepEqual(chosen.kept, ['reduce', 'more']);
  const whole = await page.evaluate(() => {
    const doc = new DOMParser().parseFromString(window.root.screen.toSVG(), 'image/svg+xml');
    const box = document.getElementById('t').getBoundingClientRect();
    return [...doc.querySelectorAll('circle')].filter((c) => Number(c.getAttribute('cy')) < box.bottom && Number(c.getAttribute('cy')) > box.top).length;
  });
  assert.ok(whole > 300, `the text is all there at once: ${whole} dots`);
  await page.click('#m');
  await page.click('#c');
  assert.deepEqual((await state()).reader, { motion: 'full', contrast: 'normal' });

  // with no attribute, the device's own settings decide
  await page.evaluate(() => {
    window.root.removeAttribute('motion');
    window.root.removeAttribute('contrast');
  });
  await page.emulateMedia({ reducedMotion: 'reduce', contrast: 'more' });
  await page.waitForTimeout(600);
  const device = await state();
  assert.deepEqual(device.reader, { motion: 'reduce', contrast: 'more' });
  assert.deepEqual([device.transition, device.dotSize], [0, 1.3]);
  await page.emulateMedia({ reducedMotion: 'no-preference', contrast: 'no-preference' });
  await page.waitForTimeout(600);
  assert.deepEqual((await state()).reader, { motion: 'full', contrast: 'normal' });
});

await test('example site passes the audit at AAA, on a desk and on a phone', async (page) => {
  const found = [];
  for (const [width, theme] of [[1280, 'led'], [1280, 'paper'], [1280, 'amber'], [1280, 'terminal'], [400, 'led'], [400, 'paper'], [400, 'amber'], [400, 'terminal']]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${base}/demo/site.html`);
    await page.waitForFunction(() => window.site?.element?.screen);
    for (const name of ['home', 'blocks', 'forms', 'more', 'how']) {
      const failures = await page.evaluate(async ([name, theme]) => {
        window.site.element.setAttribute('theme', theme);
        location.hash = `#/${name}`;
        await new Promise((done) => setTimeout(done, 350));
        const { audit } = await import('/src/dot-audit.js');
        return audit(window.site.element).failures.map((f) => `${f.criterion} ${f.where.join(', ')}`);
      }, [name, theme]);
      for (const failure of failures) found.push(`${width} ${theme} ${name}: ${failure}`);
    }
  }
  assert.deepEqual(found, []);
});

await test('examples: snake keeps its rules and plays on the dots', async (page) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`${base}/examples/games/snake/`);
  await page.waitForFunction(() => window.snake?.game);
  const rules = await page.evaluate(async () => {
    const { createGame } = await import('./snake.js');
    const out = {};
    // food always in the first free cell, so the game is the same every time
    const game = createGame({ cols: 8, rows: 6, random: () => 0, length: 3 });
    out.start = [game.snake.map((p) => `${p.x},${p.y}`).join(' '), game.direction, `${game.food.x},${game.food.y}`];
    out.back = game.turn('left'); // straight back on itself
    out.same = game.turn('right');
    out.turns = [game.turn('up'), game.turn('left'), game.turn('down')]; // two are kept, the third is not
    out.moved = [game.step(), game.direction, game.step(), game.direction];
    // head is at 2,2 going left; go up the left side to the food at 0,0
    game.step(); // 1,2
    game.step(); // 0,2
    game.turn('up');
    game.step(); // 0,1
    out.ate = [game.step(), game.score, game.snake.length, `${game.snake[0].x},${game.snake[0].y}`];
    out.wall = [game.step(), game.over, game.step()];
    // a snake that turns into itself dies
    const coil = createGame({ cols: 10, rows: 10, random: () => 0.99, length: 5 });
    for (const way of ['down', 'left', 'up']) {
      coil.turn(way);
      coil.step();
    }
    out.self = coil.over;
    return out;
  });
  assert.deepEqual(rules.start, ['3,3 2,3 1,3', 'right', '0,0']);
  assert.deepEqual([rules.back, rules.same, rules.turns], [false, false, [true, true, false]]);
  assert.deepEqual(rules.moved, ['moved', 'up', 'moved', 'left']);
  assert.deepEqual(rules.ate, ['ate', 1, 4, '0,0'], 'eating scores a point and grows the snake by one');
  assert.deepEqual(rules.wall, ['dead', true, 'dead']);
  assert.equal(rules.self, true);

  // on the page: a key starts it, the snake is drawn in dots, and it ends at the wall
  const lit = () => page.evaluate(() => (window.snake.screen.toSVG().match(/<circle/g) || []).length);
  assert.equal(await page.evaluate(() => window.snake.state), 'ready');
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(300);
  const playing = await page.evaluate(() => [window.snake.state, window.snake.game.direction]);
  assert.deepEqual(playing, ['playing', 'up']);
  assert.ok((await lit()) > 500, 'the board is drawn');
  await page.keyboard.press(' ');
  assert.equal(await page.evaluate(() => window.snake.state), 'paused');
  await page.keyboard.press(' ');
  await page.waitForFunction(() => window.snake.state === 'over', null, { timeout: 15000 });
  assert.match(await page.evaluate(() => document.getElementById('status').textContent), /^Game over\. Score \d+\. Best \d+\.$/);
  await page.keyboard.press(' ');
  assert.equal(await page.evaluate(() => window.snake.state), 'playing', 'space plays again');

  await page.goto(`${base}/examples/`);
  await page.waitForFunction(() => document.querySelector('dot-page')?.screen);
  assert.equal(await page.evaluate(() => document.querySelector('dot-button[href="games/snake/"]').control.getAttribute('href')), 'games/snake/');

  // <dot-snake>: a snake that eats the page it is on, and gives it back
  await page.setViewportSize({ width: 800, height: 400 }); // short, so that the page scrolls
  const eaten = await page.evaluate(async () => {
    const root = document.querySelector('dot-page');
    const snake = document.querySelector('dot-snake');
    const wait = (time) => new Promise((done) => setTimeout(done, time));
    // the full-size dots: the faint ones of the empty page do not count
    const dots = () => (root.screen.toSVG().match(/ r="1\.[2-9]/g) || []).length;
    document.querySelector('dot-text').scrollIntoView({ block: 'center' }); // words for it to eat
    await wait(500);
    const home = scrollY;
    const out = { label: snake.shadowRoot.querySelector('.start').textContent, before: dots(), tall: document.documentElement.scrollHeight, home };
    snake.start();
    await wait(900); // it sets off across the middle of the window, through the words
    out.during = dots();
    out.playing = [snake.playing, snake.score > 0, document.documentElement.style.overflow, snake.dotLayer];
    out.said = snake.shadowRoot.querySelector('.say').textContent;
    // going down, the page scrolls to follow
    snake.steer('down');
    await wait(1500);
    out.down = [scrollY > home + 60, snake.over];
    // and the bottom of the page is a wall
    await new Promise((done) => {
      const check = () => (snake.over ? done() : setTimeout(check, 100));
      check();
    });
    out.end = [snake.over, snake.head.y === snake.head.rows - 1, snake.shadowRoot.querySelector('.say').textContent];
    // space goes again; the side is a wall too
    dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    await wait(100);
    out.again = [snake.over, snake.score];
    await new Promise((done) => {
      const check = () => (snake.over ? done() : setTimeout(check, 100));
      check();
    });
    out.side = [snake.head.x === snake.head.cols - 1, snake.shadowRoot.querySelector('.say').textContent];
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await wait(300);
    out.stopped = [snake.playing, document.documentElement.style.overflow, snake.dotLayer, scrollY];
    out.focus = snake.shadowRoot.activeElement?.className; // back on the button that started it
    snake.shadowRoot.querySelector('.start').control.blur(); // a focused button is drawn filled
    await wait(200);
    out.after = dots();
    return out;
  });
  assert.equal(eaten.label, 'Eat this page');
  assert.ok(eaten.tall > 500, 'the page is taller than the window');
  assert.deepEqual(eaten.playing, [true, true, 'hidden', 4], 'it eats dots, and only the snake scrolls the page');
  assert.match(eaten.said, /^The snake is loose/);
  assert.deepEqual(eaten.down, [true, false], 'the page follows the snake down');
  assert.deepEqual(eaten.end.slice(0, 2), [true, true], 'it dies at the bottom of the page');
  assert.match(eaten.end[2], /^Game over: the snake hit the bottom of the page\. \d+ dots eaten\.$/);
  assert.equal(eaten.again[0], false, 'space goes again');
  assert.equal(eaten.side[0], true);
  assert.match(eaten.side[1], /hit the side/);
  assert.deepEqual(eaten.stopped, [false, '', 0, eaten.home], 'stopping puts the page back where it was');
  assert.equal(eaten.focus, 'start');
  assert.ok(eaten.before > 1500 && eaten.during !== eaten.before, `dots go: ${eaten.before} before, ${eaten.during} during`);
  assert.equal(eaten.after, eaten.before, 'the page is as it was');
});

await test('examples: bubbles pop in threes, fall when left hanging, and are shot off the walls', async (page) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`${base}/examples/games/bubbles/`);
  await page.waitForFunction(() => window.bubbles?.board);
  const rules = await page.evaluate(async () => {
    const { createBoard, SIZE, DROP, LEAN } = await import('./bubbles.js');
    const out = {};
    const board = createBoard({ across: 6, colours: 3, random: () => 0 });
    board.addRow([0, 0, 1, 1, 2, 2]);
    out.lean = [board.lean, board.leans(0), board.leans(1)];
    out.centres = [board.centre(0, 0), board.centre(1, 0)].map((p) => `${p.x},${p.y}`);
    out.touch = board.neighbours(1, 0).map((cell) => cell.join(':')).sort();
    // a third 2 under the two 2s pops all three
    const two = board.place(1, 5, 2);
    out.two = [two.popped.length, board.count];
    // a third 0 pops the three of them
    const zeros = board.place(1, 1, 0);
    out.zeros = [zeros.popped.length, zeros.fell.length, board.rows[0].map((cell) => cell ?? '-').join('')];
    // a 0 hung under the 1s, a 2 hung under that; then a third 1 pops the 1s and both fall
    board.place(1, 3, 0);
    board.place(2, 3, 2);
    const third = board.place(1, 2, 1);
    out.third = [third.popped.length, third.fell.map((b) => `${b.row}:${b.col}:${b.colour}`).sort()];
    out.count = board.count;
    // a new row pushes the pack down, and the rows keep their lean
    const leaned = board.leans(0);
    board.addRow([2, 2, 2, 2, 2, 2]);
    out.pushed = [board.rows.length, board.leans(1) === leaned, board.leans(0) !== leaned];
    out.gap = board.nearestGap(3.5, DROP * 2 + 3.5);
    out.sizes = [SIZE, DROP, LEAN];
    return out;
  });
  assert.deepEqual(rules.lean, [1, true, false]);
  assert.deepEqual(rules.centres, ['6.5,3.5', '3.5,9.5']);
  assert.deepEqual(rules.touch, ['0:0', '1:1', '2:0'], 'a cell at the left of a straight row touches one above, one beside, one below');
  assert.deepEqual(rules.two, [3, 4], 'a third 2 under two 2s pops all three');
  assert.deepEqual(rules.zeros, [3, 0, '--11--']);
  assert.deepEqual(rules.third, [3, ['1:3:0', '2:3:2']], 'three 1s pop, and what hung from them falls');
  assert.equal(rules.count, 0, 'the board is clear');
  assert.deepEqual(rules.pushed.slice(1), [true, true], 'the rows keep their lean when a new one comes in');
  assert.ok(rules.gap && rules.gap.row >= 1, 'a gap is found beside the pack');
  assert.deepEqual(rules.sizes, [7, 6, 3]);

  // on the page: space starts, then shoots; the shot bounces and comes to rest in the pack
  assert.equal(await page.evaluate(() => window.bubbles.state), 'ready');
  await page.keyboard.press(' ');
  const before = await page.evaluate(() => window.bubbles.board.count);
  await page.evaluate(() => (window.bubbles.angle = 0.5)); // low to the right: off the wall first
  await page.keyboard.press(' ');
  const flying = await page.evaluate(() => Boolean(window.bubbles.shot));
  await page.waitForFunction(() => !window.bubbles.shot, null, { timeout: 8000 });
  const after = await page.evaluate(() => [window.bubbles.state, window.bubbles.board.count, window.bubbles.score]);
  assert.equal(flying, true);
  assert.equal(after[0], 'playing');
  assert.ok(after[1] === before + 1 || after[2] > 0, `the shot joined the pack or popped some: ${before} then ${after[1]}, score ${after[2]}`);
  const colours = await page.evaluate(() => new Set(window.bubbles.screen.toSVG().match(/fill="#[0-9a-f]{6}"/g)).size);
  assert.ok(colours >= 5, `the bubbles are in colour: ${colours} colours`);

  // <dot-bubbles>: the same game as an element, in a page's own dots
  await page.goto(`${base}/examples/`);
  await page.waitForFunction(() => document.querySelector('dot-page')?.screen && document.querySelector('dot-bubbles:not([page])')?.board);
  const inPage = await page.evaluate(async () => {
    const game = document.querySelector('dot-bubbles:not([page])');
    const root = document.querySelector('dot-page');
    const wait = (time) => new Promise((done) => setTimeout(done, time));
    game.scrollIntoView({ block: 'center' });
    await wait(500);
    const out = { ready: game.state, mode: root.screen.options.colorMode, name: game.shadowRoot.querySelector('button').getAttribute('aria-label') };
    const box = game.getBoundingClientRect();
    out.fits = [box.width > 300, box.height < innerHeight, box.height > 200];
    out.colours = new Set(root.screen.toSVG().match(/fill="#[0-9a-f]{6}"/g)).size;
    game.shadowRoot.querySelector('button').click(); // start
    const before = game.board.count;
    game.angle = 2.4; // up and to the left
    game.shadowRoot.querySelector('button').click(); // shoot
    out.flying = game.flying;
    for (let i = 0; i < 80 && game.flying; i++) await wait(100);
    out.landed = [game.state, game.flying, game.board.count === before + 1 || game.score > 0];
    // dragging aims, and letting go shoots where the pointer was let go
    const field = game.shadowRoot.querySelector('button');
    const at = (type, x, y) => field.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 7, bubbles: true }));
    at('pointerdown', box.left + box.width / 2, box.top + box.height / 2);
    at('pointermove', box.left + box.width * 0.8, box.top + box.height / 2);
    out.aimedRight = game.angle < Math.PI / 2;
    at('pointerup', box.left + box.width * 0.8, box.top + box.height / 2);
    out.released = game.flying;
    for (let i = 0; i < 80 && game.flying; i++) await wait(100);
    // the arrow keys aim
    const was = game.angle;
    game.shadowRoot.querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    out.turned = game.angle > was;
    return out;
  });
  assert.deepEqual([inPage.ready, inPage.mode], ['ready', 'picture'], 'a game on the page puts the page in colour');
  assert.match(inPage.name, /^Bubbles: a game/);
  assert.deepEqual(inPage.fits, [true, true, true], 'it leaves room in the window to scroll the page by');
  assert.ok(inPage.colours >= 5, `drawn in the page's dots, in colour: ${inPage.colours}`);
  assert.equal(inPage.flying, true);
  assert.deepEqual(inPage.landed, ['playing', false, true]);
  assert.deepEqual([inPage.aimedRight, inPage.released], [true, true], 'letting go after a drag shoots');
  assert.equal(inPage.turned, true);

  // <dot-bubbles page>: played on the page itself, which it wrecks and then gives back
  const wrecked = await page.evaluate(async () => {
    const game = document.querySelector('dot-bubbles[page]');
    const root = document.querySelector('dot-page');
    const wait = (time) => new Promise((done) => setTimeout(done, time));
    // the white dots are the page's words; the game's bubbles are in colour
    const words = () => (root.screen.toSVG().match(/ r="1\.[2-9][^>]*fill="#ffffff"/g) || []).length;
    scrollTo(0, 0);
    await wait(500);
    const out = { label: game.shadowRoot.querySelector('.start').textContent, idle: [game.playing, game.dotLayer], before: words() };
    game.start();
    await wait(400);
    out.on = [game.playing, game.state, game.dotLayer, document.documentElement.style.overflow];
    out.crushed = words(); // the pack is on the top of the page
    for (const angle of [0.7, 1.2, 1.9, 2.5]) {
      game.angle = angle;
      game.press();
      for (let i = 0; i < 80 && game.flying; i++) await wait(100);
    }
    await wait(300);
    out.torn = words();
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await wait(400);
    out.off = [game.playing, game.dotLayer, document.documentElement.style.overflow];
    game.shadowRoot.querySelector('.start').control.blur(); // a focused button is drawn filled
    await wait(300);
    out.after = words();
    return out;
  });
  assert.equal(wrecked.label, 'Shoot this page');
  assert.deepEqual(wrecked.idle, [false, 0]);
  assert.deepEqual(wrecked.on, [true, 'playing', 4, 'hidden']);
  assert.ok(wrecked.crushed < wrecked.before, `the pack crushes the top of the page: ${wrecked.before} dots, then ${wrecked.crushed}`);
  assert.ok(wrecked.torn < wrecked.crushed - 100, `shots tear through it: ${wrecked.crushed}, then ${wrecked.torn}`);
  assert.deepEqual(wrecked.off, [false, 0, '']);
  assert.equal(wrecked.after, wrecked.before, 'and the page is as it was');
});

await test('element demo page shows nine screens', async (page) => {
  await page.goto(`${base}/demo/element.html`);
  await page.waitForFunction(
    () => [...document.querySelectorAll('dot-screen')].filter((el) => el.screen?.running).length === 9,
  );
  await page.waitForTimeout(300);
  await page.screenshot({ path: '/tmp/dot-screen-element.png' });
});

await test('speed at 1280 x 720', async (page) => {
  await page.goto(`${base}/demo/`);
  await page.waitForFunction(() => window.screenApi?.running);
  const out = await page.evaluate(async () => {
    const s = window.screenApi;
    const lines = [];
    let worst = 0;
    for (const cell of [6, 3, 2]) {
      s.set({ cell });
      // Script time for one frame, then display frames over a second.
      const began = performance.now();
      for (let i = 0; i < 20; i++) s.render(i * 40);
      const script = (performance.now() - began) / 20;
      let frames = 0;
      const until = performance.now() + 1000;
      while (performance.now() < until) {
        await new Promise(requestAnimationFrame);
        frames++;
      }
      if (cell >= 3) worst = Math.max(worst, script);
      lines.push(`${s.grid.dots} dots ${script.toFixed(1)} ms, ${frames} fps`);
    }
    return { lines, worst };
  });
  assert.ok(out.worst < 16, `script time ${out.worst.toFixed(1)} ms a frame`);
  return out.lines.join('; ');
});

await browser.close();
server.close();
console.log(results.join('\n'));
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
