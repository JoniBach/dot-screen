/**
 * dot-screen: draws any image, video or animation as a grid of tiny
 * monochrome circles on a canvas. One ES module, no dependencies.
 *
 *   import { dotScreen } from './dot-screen.js';
 *   const screen = dotScreen(canvas, { source: videoElement, mode: 'size' });
 *
 * Each frame: the source is scaled down to one pixel per dot, each pixel's
 * brightness becomes a dot size and opacity, and the dots are drawn by a
 * WebGL shader (or by Canvas 2D where WebGL is missing). Given an <svg>
 * element instead of a canvas, the dots are <circle> elements.
 */

const DEFAULTS = {
  source: null, // image, video, canvas, ImageBitmap, or { frame(now, grid) }
  overlay: null, // a source, or a list of them, laid over the picture
  mask: null, // a source; where it is clear or dark there is no dot at all
  cell: 6, // grid pitch in CSS pixels
  dotSize: 0.9, // largest dot diameter as a fraction of the pitch, up to 2
  mode: 'size', // 'size' | 'opacity' | 'threshold' | 'dither' | function
  minSize: 0, // smallest dot, as a fraction of the largest; above 0, every dot shows
  maxSize: 1, // largest dot, as a fraction of dotSize
  minOpacity: 0, // faintest dot in the 'opacity' mode; above 0, every dot shows
  maxOpacity: 1, // strongest dot
  transition: 0, // milliseconds a dot takes to reach a new size or opacity
  layout: 'square', // 'square' | 'hex'
  color: '#ffffff', // dot colour
  colorMode: 'mono', // 'mono': every dot is `color` | 'picture': from the picture
  background: '#000000', // any CSS colour, or null for transparent
  invert: false, // true: dark areas of the picture get the dots
  brightness: 0, // added to the brightness, -1 to 1
  contrast: 1, // multiplier around mid grey
  gamma: 1, // above 1 darkens mid tones, below 1 lightens them
  threshold: 0.5, // cut-off for the 'threshold' mode
  fit: 'cover', // 'cover' | 'contain' | 'fill'
  fps: 0, // frame rate cap for animation, 0 = every display frame
  animate: 'auto', // 'auto' | true | false
  pixelRatio: 0, // 0 = the device's pixel ratio
  autoSize: true, // match the canvas bitmap to its CSS size
  renderer: 'auto', // 'auto' | 'webgl' | '2d' (fixed once the screen is made)
  preserve: false, // WebGL: keep the picture readable for toDataURL()
};

const SIZE_LEVELS = 32; // dot sizes held in the 2D renderer's sprite strip
const BAYER = bayerMatrix(8);
// What to multiply a colour by, in 256ths, to bring its strongest channel to full.
const FULL = Uint16Array.from({ length: 256 }, (_, most) => (most ? Math.round(65280 / most) : 0));

/**
 * Create a dot screen on a canvas, or on an svg element.
 * @param {HTMLCanvasElement | SVGSVGElement} canvas
 * @param {object} [options] see DEFAULTS
 */
export function dotScreen(canvas, options = {}) {
  const isSvg = isElement(canvas, 'svg');
  if (!isSvg && (!canvas || typeof canvas.getContext !== 'function')) {
    throw new TypeError('dotScreen: the first argument must be a canvas or svg element');
  }
  const opts = { ...DEFAULTS, ...options };
  const renderer = isSvg
    ? svgRenderer(canvas)
    : (opts.renderer !== '2d' && glRenderer(canvas, opts.preserve)) ||
      (opts.renderer !== 'webgl' && canvasRenderer(canvas));
  if (!renderer) {
    throw new Error(
      `dotScreen: no ${opts.renderer === 'webgl' ? 'WebGL' : 'drawing'} context on this canvas`,
    );
  }
  const sampler = makeCanvas(1, 1);
  const sctx = sampler.getContext('2d', { willReadFrequently: true });

  let width = 0; // drawing size: device pixels, or CSS pixels for an svg
  let height = 0;
  let scale = 1; // drawing units per CSS pixel
  let cols = 0;
  let rows = 0;
  let pitch = 0; // drawing units between dot centres
  let rowPitch = 0;
  let pixels = null; // last sampled frame (RGBA, one pixel per dot)
  let overlaySampler = null;
  let octx = null;
  let overlayPixels = []; // last sampled frame of each overlay
  let maskPixels = null; // last sampled frame of the mask
  let cells = new Uint8Array(2); // size and opacity per dot, 0 to 255
  let tints = null; // red, green, blue per dot, in the 'picture' colour mode
  let shown = null; // what is drawn: `cells`, or the eased version of it
  let eased = null; // with a transition: where each dot has got to
  let easedBytes = null;
  let easedAt = 0;
  let settling = false; // some dots are still on their way
  let settleRequest = 0;
  let dotColour = [255, 255, 255]; // the color option as numbers
  const tone = new Float32Array(256);
  const sizeOf = new Uint8Array(256); // the dot for each brightness: its size
  const alphaOf = new Uint8Array(256); // and its opacity
  let raf = 0;
  let running = false;
  let lastFrame = -Infinity;
  let destroyed = false;
  let pendingLoad = null;

  const observer =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          if (layout()) render();
        })
      : null;

  // ---- set-up ------------------------------------------------------------

  function buildTone() {
    const { brightness, contrast, gamma, invert } = opts;
    for (let i = 0; i < 256; i++) {
      let v = i / 255;
      v = (v - 0.5) * contrast + 0.5 + brightness;
      v = v < 0 ? 0 : v > 1 ? 1 : v;
      if (gamma !== 1) v = Math.pow(v, gamma);
      tone[i] = invert ? 1 - v : v;
    }
    dotColour = parseColour(opts.color || '#fff')
      .slice(0, 3)
      .map((channel) => Math.round(channel * 255));
  }

  /** Size the bitmap and the grid. Returns true when anything changed. */
  function layout() {
    const dpr = isSvg ? 1 : opts.pixelRatio || globalThis.devicePixelRatio || 1;
    let changed = false;
    scale = dpr;

    if (isSvg) {
      // An svg has no bitmap: one unit is one CSS pixel.
      const rect = canvas.getBoundingClientRect();
      const w = rect.width || Number(canvas.getAttribute('width')) || 300;
      const h = rect.height || Number(canvas.getAttribute('height')) || 150;
      if (w !== width || h !== height) changed = true;
      width = w;
      height = h;
    } else if (opts.autoSize && canvas.getBoundingClientRect) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width && rect.height) {
        const w = Math.max(1, Math.round(rect.width * dpr));
        const h = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          changed = true;
          // A canvas with no CSS size takes its size from the bitmap, so
          // pin it; otherwise each resize would grow it by the pixel ratio.
          const after = canvas.getBoundingClientRect();
          if (
            Math.abs(after.width - rect.width) > 0.5 ||
            Math.abs(after.height - rect.height) > 0.5
          ) {
            canvas.style.width = `${rect.width}px`;
            canvas.style.height = `${rect.height}px`;
          }
        }
      }
    }

    if (!isSvg) {
      width = canvas.width;
      height = canvas.height;
    }

    const newPitch = Math.max(1, opts.cell * dpr);
    const newRowPitch = opts.layout === 'hex' ? newPitch * 0.8660254 : newPitch;
    const newCols = Math.max(1, Math.floor(width / newPitch));
    const newRows = Math.max(1, Math.floor(height / newRowPitch));
    if (
      newPitch !== pitch ||
      newRowPitch !== rowPitch ||
      newCols !== cols ||
      newRows !== rows
    ) {
      pitch = newPitch;
      rowPitch = newRowPitch;
      if (newCols !== cols || newRows !== rows) {
        cols = newCols;
        rows = newRows;
        sampler.width = cols;
        sampler.height = rows;
        pixels = null;
        overlayPixels = [];
        maskPixels = null;
        cells = new Uint8Array(cols * rows * 2);
      }
      changed = true;
    }
    return changed;
  }

  // ---- one frame ---------------------------------------------------------

  /**
   * Read one frame of a source at one pixel per dot. Returns the RGBA pixels,
   * or null when the source has nothing to show yet.
   */
  function read(source, now, context, fit, overlay) {
    let src = source;
    if (src && typeof src.frame === 'function') src = src.frame(now, { cols, rows, overlay });
    // Pixels handed over ready made, one for each dot: nothing to copy.
    if (src && src.data && typeof src.data.length === 'number' && !src.getContext) {
      return src.width === cols && src.height === rows ? src.data : null;
    }
    if (!src || !isReady(src)) return null;
    const sw = src.videoWidth || src.naturalWidth || src.displayWidth || src.width;
    const sh = src.videoHeight || src.naturalHeight || src.displayHeight || src.height;
    if (!sw || !sh) return null;

    const gridAspect = (cols * pitch) / (rows * rowPitch);
    const srcAspect = sw / sh;
    context.clearRect(0, 0, cols, rows);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    if (sw === cols && sh === rows) {
      // Already one pixel per dot (text, for one): copy it as it is.
      context.drawImage(src, 0, 0);
    } else if (fit === 'contain') {
      let dw = cols;
      let dh = rows;
      if (srcAspect > gridAspect) dh = (rows * gridAspect) / srcAspect;
      else dw = (cols * srcAspect) / gridAspect;
      context.drawImage(src, (cols - dw) / 2, (rows - dh) / 2, dw, dh);
    } else if (fit === 'fill') {
      context.drawImage(src, 0, 0, cols, rows);
    } else {
      let cw = sw;
      let ch = sh;
      if (srcAspect > gridAspect) cw = sh * gridAspect;
      else ch = sw / gridAspect;
      context.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, cols, rows);
    }
    try {
      return context.getImageData(0, 0, cols, rows).data;
    } catch (cause) {
      throw new Error(
        'dotScreen: cannot read the source pixels. A picture or video from ' +
          'another site needs CORS headers and the crossorigin attribute.',
        { cause },
      );
    }
  }

  /** The overlay option as a list. */
  function overlays() {
    return opts.overlay ? [].concat(opts.overlay).filter(Boolean) : [];
  }

  /** Read the current frame of the source and of each overlay. */
  function sample(now) {
    pixels = read(opts.source, now, sctx, opts.fit, false) ?? pixels;
    const list = overlays();
    if (list.length || opts.mask) {
      if (!octx) {
        overlaySampler = makeCanvas(cols, rows);
        octx = overlaySampler.getContext('2d', { willReadFrequently: true });
      }
      if (overlaySampler.width !== cols || overlaySampler.height !== rows) {
        overlaySampler.width = cols;
        overlaySampler.height = rows;
      }
    }
    for (let n = 0; n < list.length; n++) {
      overlayPixels[n] = read(list[n], now, octx, 'contain', true) ?? overlayPixels[n] ?? null;
    }
    overlayPixels.length = list.length;
    maskPixels = opts.mask ? (read(opts.mask, now, octx, 'fill', false) ?? maskPixels) : null;
  }

  /** Turn the sampled pixels into a size and an opacity for every dot. */
  function shade() {
    const layers = overlayPixels.filter(Boolean);
    const mode = opts.mode;
    const custom = typeof mode === 'function' ? mode : null;
    const threshold = opts.threshold;
    const top = layers.length - 1;
    const unit = (n, fallback) => (Number.isFinite(+n) ? Math.min(1, Math.max(0, +n)) : fallback);
    const minSize = unit(opts.minSize, 0);
    const maxSize = unit(opts.maxSize, 1);
    const minOpacity = unit(opts.minOpacity, 0);
    const maxOpacity = unit(opts.maxOpacity, 1);
    const tinted = opts.colorMode === 'picture';
    if (!tinted) tints = null;
    else if (!tints || tints.length !== cols * rows * 3) tints = new Uint8Array(cols * rows * 3);
    const ownColour = Boolean(opts.invert); // dark ink on paper keeps the picture's colour

    // What a dot of each brightness, 0 to 255, looks like: worked out once a
    // frame here, so that the loop below only has to look it up.
    const onOff = mode === 'threshold' || mode === 'dither';
    const dither = mode === 'dither';
    const byte = (n) => (n >= 1 ? 255 : n > 0 ? (n * 255 + 0.5) | 0 : 0);
    if (!custom) {
      for (let b = 0; b < 256; b++) {
        const v = b / 255;
        let size;
        let alpha;
        if (mode === 'opacity') {
          // Brightness moves the opacity between its limits.
          size = maxSize;
          alpha = v > 0 ? minOpacity + v * (maxOpacity - minOpacity) : minOpacity;
        } else {
          // Brightness moves the size between its limits; the dot's area
          // follows it. Where there is no picture the dot is at its smallest.
          size = minSize + Math.sqrt(v) * (maxSize - minSize);
          alpha = maxOpacity;
        }
        const s = byte(size);
        const o = byte(alpha);
        sizeOf[b] = o ? s : 0;
        alphaOf[b] = s ? o : 0;
      }
    }

    let i = 0;
    let k = 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++, i += 4, k += 2) {
        // Outside the mask there is no dot, not even the smallest.
        if (maskPixels) {
          const seen = maskPixels[i + 3];
          const light = (maskPixels[i] * 54 + maskPixels[i + 1] * 183 + maskPixels[i + 2] * 19) >> 8;
          if (seen < 128 || light < 128) {
            cells[k] = 0;
            cells[k + 1] = 0;
            continue;
          }
        }
        // Most of a page of text is empty: nothing in the picture here and
        // nothing in any overlay. Such a dot is settled at once.
        let any = pixels ? pixels[i + 3] : 0;
        for (let n = 0; n <= top && !any; n++) any = layers[n][i + 3];
        if (!any && !custom) {
          const s = sizeOf[0];
          cells[k] = s;
          cells[k + 1] = alphaOf[0];
          if (tinted && s) {
            const t = (k >> 1) * 3;
            tints[t] = dotColour[0];
            tints[t + 1] = dotColour[1];
            tints[t + 2] = dotColour[2];
          }
          continue;
        }

        let v = -1; // brightness of this dot, or -1 for nothing here
        let from = null; // the pixels this dot is taken from

        if (pixels) {
          const a = pixels[i + 3];
          if (a !== 0) {
            // Rec. 709 luma in integers; the weights add up to 256.
            const luma = (pixels[i] * 54 + pixels[i + 1] * 183 + pixels[i + 2] * 19) >> 8;
            v = a === 255 ? tone[luma] : (tone[luma] * a) / 255;
            from = pixels;
          }
        }
        // Each overlay is laid over that, untouched by the tone options and
        // by invert: white is a full dot, black is no dot, and a part-clear
        // pixel is mixed with what is under it.
        for (let n = 0; n <= top; n++) {
          const layer = layers[n];
          const a = layer[i + 3];
          if (a === 0) continue;
          const level = ((layer[i] * 54 + layer[i + 1] * 183 + layer[i + 2] * 19) >> 8) / 255;
          if (a === 255) {
            v = level;
            from = layer;
          } else {
            const share = a / 255;
            v = share * level + (1 - share) * (v < 0 ? 0 : v);
            if (share >= 0.5 || !from) from = layer;
          }
        }

        let s;
        let o;
        if (custom) {
          let size = 0;
          let alpha = 1;
          if (v >= 0) {
            const out = custom(v, col, row);
            if (typeof out === 'number') size = out;
            else if (out) {
              size = out.size ?? 1;
              alpha = out.alpha ?? 1;
            }
          }
          s = byte(size);
          o = byte(alpha);
          if (!s || !o) s = o = 0;
        } else {
          let b = 0;
          if (v < 0) b = 0;
          else if (onOff) b = (dither ? v > BAYER[(row & 7) * 8 + (col & 7)] : v >= threshold) ? 255 : 0;
          else b = v >= 1 ? 255 : (v * 255 + 0.5) | 0;
          s = sizeOf[b];
          o = alphaOf[b];
        }
        cells[k] = s;
        cells[k + 1] = o;

        if (tinted && s && o) {
          const t = (k >> 1) * 3;
          let r = from ? from[i] : 0;
          let g = from ? from[i + 1] : 0;
          let b = from ? from[i + 2] : 0;
          const most = r > g ? (r > b ? r : b) : g > b ? g : b;
          const least = r < g ? (r < b ? r : b) : g < b ? g : b;
          if (from !== pixels || !ownColour) {
            if (most - least < 16) {
              // Black, white and grey have no colour of their own, so they
              // take the dot colour: text in an overlay, the grey parts of a
              // picture, and a smallest dot where the picture is black.
              r = dotColour[0];
              g = dotColour[1];
              b = dotColour[2];
            } else {
              // The dot's size or opacity already shows the brightness, so
              // the colour is given at full strength: a dark red is a small
              // red dot. FULL holds 255 / most, in 256ths.
              const gain = FULL[most];
              r = (r * gain + 128) >> 8;
              g = (g * gain + 128) >> 8;
              b = (b * gain + 128) >> 8;
              if (r > 255) r = 255;
              if (g > 255) g = 255;
              if (b > 255) b = 255;
            }
          }
          tints[t] = r;
          tints[t + 1] = g;
          tints[t + 2] = b;
        }
      }
    }
  }

  /** Draw one frame now. */
  function render(now = performance.now()) {
    if (destroyed) return;
    sample(now);
    shade();
    shown = ease(now);
    renderer.draw(frame());
    // Dots still on their way need more frames, even for a still picture.
    if (settling && !running && !settleRequest) {
      settleRequest = requestAnimationFrame((time) => {
        settleRequest = 0;
        render(time);
      });
    }
  }

  /**
   * With a transition, move each dot part of the way from what it shows to
   * what it should show. Returns the sizes and opacities to draw.
   */
  function ease(now) {
    const time = Math.max(0, Number(opts.transition) || 0);
    if (!time) {
      eased = null;
      settling = false;
      return cells;
    }
    if (!eased || eased.length !== cells.length) {
      eased = Float32Array.from(cells); // a new grid starts where it should be
      easedBytes = new Uint8Array(cells.length);
      easedAt = now;
    }
    let passed = now - easedAt;
    if (passed < 0) passed = 16; // the clock was set back: carry on
    easedAt = now;
    // The dot is 95% of the way there after `time` milliseconds.
    const step = 1 - Math.exp((-3 * passed) / time);
    let moving = false;
    for (let k = 0; k < cells.length; k += 2) {
      const size = cells[k];
      const was = eased[k];
      let at = was + (size - was) * step;
      if (Math.abs(size - at) < 1) at = size;
      else moving = true;
      eased[k] = at;

      // A dot that is off has no opacity of its own: it grows from nothing at
      // the opacity it is going to, and shrinks away at the one it had.
      const alpha = cells[k + 1];
      if (size !== 0) {
        let fade = was < 1 ? alpha : eased[k + 1] + (alpha - eased[k + 1]) * step;
        if (Math.abs(alpha - fade) < 1) fade = alpha;
        else moving = true;
        eased[k + 1] = fade;
      }
      easedBytes[k] = at + 0.5;
      easedBytes[k + 1] = easedBytes[k] ? eased[k + 1] + 0.5 : 0;
    }
    settling = moving;
    return easedBytes;
  }

  /** Everything a renderer needs to draw the dots as they are now. */
  function frame() {
    return {
      cells: shown && shown.length === cells.length ? shown : cells,
      tints: opts.colorMode === 'picture' ? tints : null,
      width,
      height,
      cols,
      rows,
      pitch,
      rowPitch,
      originX: (width - cols * pitch) / 2,
      originY: (height - rows * rowPitch) / 2,
      radius: (pitch * opts.dotSize) / 2,
      hex: opts.layout === 'hex',
      color: opts.color,
      background: opts.background,
    };
  }

  /**
   * The dots as they are now, as the text of an SVG file: one <circle> per
   * visible dot. Works with every renderer. By default it is in CSS pixels;
   * `{ width: 85, unit: 'mm' }` makes it that wide on paper, and
   * `{ background: false }` leaves the background out.
   */
  function toSVG(options = {}) {
    const f = frame();
    // With a width or a height the drawing is scaled to it, and with a unit
    // (mm, cm, in, pt, pc) that is its real size: 85 mm is 85 mm on paper.
    const across = f.width / scale;
    const down = f.height / scale;
    const wide = Number(options.width) > 0 ? options.width / across : 0;
    const tall = Number(options.height) > 0 ? options.height / down : 0;
    // Given both, the drawing is exactly that size (they should be in
    // proportion); given one, the other follows.
    const kx = wide || tall || 1;
    const ky = tall || wide || 1;
    const places = kx === 1 && ky === 1 ? 2 : 3;
    const unit = (n) => +((n / scale) * Math.min(kx, ky)).toFixed(places);
    const unitX = (n) => +((n / scale) * kx).toFixed(places);
    const unitY = (n) => +((n / scale) * ky).toFixed(places);
    const measure = /^(mm|cm|in|pt|pc)$/.test(options.unit ?? '') ? options.unit : '';
    const w = unitX(f.width);
    const h = unitY(f.height);
    const parts = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}${measure}" height="${h}${measure}" viewBox="0 0 ${w} ${h}">`,
    ];
    if (f.background && options.background !== false) {
      parts.push(`<rect width="100%" height="100%" fill="${escapeAttribute(f.background)}"/>`);
    }
    parts.push(`<g fill="${escapeAttribute(f.color)}">`);
    let k = 0;
    for (let row = 0; row < f.rows; row++) {
      const cy = unitY(f.originY + (row + 0.5) * f.rowPitch);
      const shift = f.hex && row & 1 ? f.pitch / 2 : 0;
      for (let col = 0; col < f.cols; col++, k += 2) {
        const r = unit((f.cells[k] / 255) * f.radius);
        if (!(r > 0)) continue;
        const cx = unitX(f.originX + (col + 0.5) * f.pitch + shift);
        const alpha = f.cells[k + 1];
        const fade = alpha < 255 ? ` fill-opacity="${+(alpha / 255).toFixed(3)}"` : '';
        const t = (k >> 1) * 3;
        const fill = f.tints ? ` fill="${hex3(f.tints[t], f.tints[t + 1], f.tints[t + 2])}"` : '';
        parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}"${fill}${fade}/>`);
      }
    }
    parts.push('</g></svg>');
    return parts.join('\n');
  }

  // ---- animation ---------------------------------------------------------

  function tick(now) {
    if (!running) return;
    raf = requestAnimationFrame(tick);
    if (opts.fps > 0 && now - lastFrame < 1000 / opts.fps - 1) return;
    lastFrame = now;
    try {
      render(now);
    } catch (error) {
      stop();
      console.error(error);
    }
  }

  function start() {
    if (running || destroyed) return api;
    running = true;
    raf = requestAnimationFrame(tick);
    return api;
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    return api;
  }

  function setSource(source) {
    if (pendingLoad) {
      pendingLoad.target.removeEventListener('load', pendingLoad.handler);
      pendingLoad = null;
    }
    opts.source = source ?? null;
    pixels = null;
    overlayPixels = [];
    maskPixels = null;
    const moving =
      opts.animate === 'auto'
        ? isMoving(opts.source) || overlays().some(isMoving) || isMoving(opts.mask)
        : Boolean(opts.animate);
    if (moving) {
      start();
    } else {
      stop();
      if (isElement(source, 'IMG') && !isReady(source)) {
        const handler = () => render();
        source.addEventListener('load', handler, { once: true });
        pendingLoad = { target: source, handler };
      }
    }
    render();
    return api;
  }

  /** Change options. Only the keys given are changed. */
  function set(changes = {}) {
    const { source, renderer: _fixed, preserve: _alsoFixed, ...rest } = changes;
    Object.assign(opts, rest);
    buildTone();
    layout();
    if ('source' in changes || 'animate' in changes || 'overlay' in changes || 'mask' in changes) {
      setSource('source' in changes ? source : opts.source);
    } else {
      render();
    }
    return api;
  }

  function destroy() {
    stop();
    cancelAnimationFrame(settleRequest);
    destroyed = true;
    observer?.disconnect();
    if (pendingLoad) {
      pendingLoad.target.removeEventListener('load', pendingLoad.handler);
    }
    renderer.dispose();
    opts.source = null;
    pixels = null;
  }

  const api = {
    canvas, // the element drawn on: a canvas, or an svg
    element: canvas,
    toSVG,
    render,
    start,
    stop,
    set,
    setSource,
    destroy,
    get options() {
      return { ...opts };
    },
    get running() {
      return running;
    },
    /** With a transition: true while dots are still on their way. */
    get settling() {
      return settling;
    },
    get grid() {
      return { cols, rows, dots: cols * rows };
    },
    /** 'webgl', '2d' or 'svg' */
    get renderer() {
      return renderer.kind;
    },
  };

  renderer.onRestore?.(() => render());
  buildTone();
  layout();
  observer?.observe(canvas);
  setSource(opts.source);
  return api;
}

// ---- renderers -------------------------------------------------------------

const VERTEX = `
attribute vec2 aCorner;
void main() { gl_Position = vec4(aCorner, 0.0, 1.0); }`;

// Each pixel finds its grid cell, reads that dot's size and opacity from a
// small texture and works out how much of the pixel the circle covers.
// REACH 1 also looks at the neighbouring cells, for dots that overlap.
const FRAGMENT = `
precision highp float;
uniform sampler2D uCells;
uniform vec2 uGrid;
uniform vec2 uOrigin;
uniform vec2 uPitch;
uniform float uRadius;
uniform float uHex;
uniform float uHeight;
uniform vec4 uColor;
uniform vec4 uBackground;
uniform sampler2D uTints;
uniform float uTinted;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uHeight - gl_FragCoord.y) - uOrigin;
  float row0 = floor(p.y / uPitch.y);
  float cover = 0.0;
  vec3 ink = uColor.rgb;
  for (int j = -REACH; j <= REACH; j++) {
    float row = row0 + float(j);
    float shift = uHex * mod(row, 2.0) * 0.5 * uPitch.x;
    float col0 = floor((p.x - shift) / uPitch.x);
    for (int i = -REACH; i <= REACH; i++) {
      float col = col0 + float(i);
      if (col < 0.0 || row < 0.0 || col >= uGrid.x || row >= uGrid.y) continue;
      vec2 at = (vec2(col, row) + 0.5) / uGrid;
      vec4 cell = texture2D(uCells, at);
      float r = cell.r * uRadius;
      vec2 centre = vec2((col + 0.5) * uPitch.x + shift, (row + 0.5) * uPitch.y);
      float c = clamp(r - distance(p, centre) + 0.5, 0.0, 1.0);
      c *= min(1.0, 4.0 * r * r); // dots under a pixel wide fade, not vanish
      c *= cell.a;
      if (c > cover) {
        cover = c;
        if (uTinted > 0.5) ink = texture2D(uTints, at).rgb;
      }
    }
  }
  float a = cover * uColor.a;
  gl_FragColor = vec4(ink * a, a) + uBackground * (1.0 - a);
}`;

function glRenderer(canvas, preserve) {
  let gl = null;
  try {
    gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: Boolean(preserve),
    });
  } catch {
    // some browsers throw when the canvas already has another context
  }
  if (!gl) return null;

  let programs = {};
  let texture = null;
  let tintTexture = null;
  let buffer = null;
  let texCols = 0;
  let texRows = 0;
  let tintCols = 0;
  let tintRows = 0;
  let restored = null;
  const colours = new Map();

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(`dotScreen: shader failed: ${gl.getShaderInfoLog(shader)}`);
    }
    return shader;
  }

  function program(reach) {
    if (programs[reach]) return programs[reach];
    const id = gl.createProgram();
    gl.attachShader(id, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(id, compile(gl.FRAGMENT_SHADER, `#define REACH ${reach}\n${FRAGMENT}`));
    gl.bindAttribLocation(id, 0, 'aCorner');
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`dotScreen: shader failed: ${gl.getProgramInfoLog(id)}`);
    }
    const uniforms = {};
    for (const name of [
      'Cells',
      'Grid',
      'Origin',
      'Pitch',
      'Radius',
      'Hex',
      'Height',
      'Color',
      'Background',
      'Tints',
      'Tinted',
    ]) {
      uniforms[name] = gl.getUniformLocation(id, `u${name}`);
    }
    return (programs[reach] = { id, uniforms });
  }

  function init() {
    programs = {};
    texCols = texRows = tintCols = tintRows = 0;
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    // one triangle that covers the whole canvas
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const makeTexture = () => {
      const made = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, made);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return made;
    };
    tintTexture = makeTexture(); // one colour per dot, for the 'picture' mode
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGB,
      1,
      1,
      0,
      gl.RGB,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255]),
    );
    texture = makeTexture();
    gl.disable(gl.BLEND);
  }

  function colour(css) {
    if (!css) return [0, 0, 0, 0];
    let rgba = colours.get(css);
    if (!rgba) {
      if (colours.size > 64) colours.clear();
      rgba = parseColour(css);
      colours.set(css, rgba);
    }
    return rgba;
  }

  const onLost = (event) => event.preventDefault();
  const onRestored = () => {
    init();
    restored?.();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  init();

  return {
    kind: 'webgl',
    onRestore(callback) {
      restored = callback;
    },
    draw(frame) {
      if (gl.isContextLost()) return;
      const overlap = frame.hex || frame.radius * 2 > frame.pitch;
      const { id, uniforms } = program(overlap ? 1 : 0);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(id);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      const format = gl.LUMINANCE_ALPHA; // luminance = size, alpha = opacity
      const bytes = gl.UNSIGNED_BYTE;
      if (texCols !== frame.cols || texRows !== frame.rows) {
        texCols = frame.cols;
        texRows = frame.rows;
        gl.texImage2D(gl.TEXTURE_2D, 0, format, texCols, texRows, 0, format, bytes, frame.cells);
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, texCols, texRows, format, bytes, frame.cells);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, tintTexture);
      if (frame.tints) {
        if (tintCols !== frame.cols || tintRows !== frame.rows) {
          tintCols = frame.cols;
          tintRows = frame.rows;
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, tintCols, tintRows, 0, gl.RGB, bytes, frame.tints);
        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, tintCols, tintRows, gl.RGB, bytes, frame.tints);
        }
      }
      gl.activeTexture(gl.TEXTURE0);
      const dot = colour(frame.color);
      const back = colour(frame.background);
      gl.uniform1i(uniforms.Cells, 0);
      gl.uniform1i(uniforms.Tints, 1);
      gl.uniform1f(uniforms.Tinted, frame.tints ? 1 : 0);
      gl.uniform2f(uniforms.Grid, frame.cols, frame.rows);
      gl.uniform2f(uniforms.Origin, frame.originX, frame.originY);
      gl.uniform2f(uniforms.Pitch, frame.pitch, frame.rowPitch);
      gl.uniform1f(uniforms.Radius, frame.radius);
      gl.uniform1f(uniforms.Hex, frame.hex ? 1 : 0);
      gl.uniform1f(uniforms.Height, canvas.height);
      gl.uniform4f(uniforms.Color, dot[0], dot[1], dot[2], dot[3]);
      gl.uniform4f(
        uniforms.Background,
        back[0] * back[3],
        back[1] * back[3],
        back[2] * back[3],
        back[3],
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      for (const { id } of Object.values(programs)) gl.deleteProgram(id);
      gl.deleteTexture(texture);
      gl.deleteTexture(tintTexture);
      gl.deleteBuffer(buffer);
    },
  };
}

/** The fallback: stamps pre-drawn dots. Slow beyond a few thousand dots. */
function canvasRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  let sprites = null;
  let spriteKey = '';
  let tile = 0;

  function buildSprites(radius, color) {
    tile = Math.ceil(radius * 2) + 2;
    const strip = makeCanvas(tile * (SIZE_LEVELS + 1), tile);
    const g = strip.getContext('2d');
    g.fillStyle = color;
    for (let level = 1; level <= SIZE_LEVELS; level++) {
      g.beginPath();
      g.arc(level * tile + tile / 2, tile / 2, (radius * level) / SIZE_LEVELS, 0, Math.PI * 2);
      g.fill();
    }
    sprites?.close?.();
    sprites = strip.transferToImageBitmap ? strip.transferToImageBitmap() : strip;
  }

  return {
    kind: '2d',
    draw(frame) {
      const { cells, cols, rows, pitch, rowPitch, originX, originY, hex } = frame;
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (frame.background) {
        ctx.fillStyle = frame.background;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      const key = `${frame.radius}|${frame.color}`;
      if (key !== spriteKey) {
        buildSprites(frame.radius, frame.color);
        spriteKey = key;
      }
      if (frame.tints) {
        // One colour per dot: draw each circle on its own.
        const { tints, radius } = frame;
        for (let row = 0, k = 0; row < rows; row++) {
          const cy = originY + (row + 0.5) * rowPitch;
          const shift = hex && row & 1 ? pitch / 2 : 0;
          for (let col = 0; col < cols; col++, k += 2) {
            if (cells[k] === 0) continue;
            const t = (k >> 1) * 3;
            ctx.globalAlpha = cells[k + 1] / 255;
            ctx.fillStyle = hex3(tints[t], tints[t + 1], tints[t + 2]);
            ctx.beginPath();
            ctx.arc(originX + (col + 0.5) * pitch + shift, cy, (cells[k] / 255) * radius, 0, 7);
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
        return;
      }
      const half = tile / 2;
      let alphaNow = 255;
      let k = 0;
      for (let row = 0; row < rows; row++) {
        const y = Math.round(originY + (row + 0.5) * rowPitch - half);
        const shift = hex && row & 1 ? pitch / 2 : 0;
        for (let col = 0; col < cols; col++, k += 2) {
          const level = Math.round((cells[k] * SIZE_LEVELS) / 255);
          if (level === 0) continue;
          const alpha = cells[k + 1];
          if (alpha !== alphaNow) {
            alphaNow = alpha;
            ctx.globalAlpha = alpha / 255;
          }
          const x = Math.round(originX + (col + 0.5) * pitch + shift - half);
          ctx.drawImage(sprites, level * tile, 0, tile, tile, x, y, tile, tile);
        }
      }
      ctx.globalAlpha = 1;
    },
    dispose() {
      sprites?.close?.();
      sprites = null;
    },
  };
}

/**
 * Draws into an <svg> element: one <circle> per grid cell, kept between
 * frames, with only the radii and opacities that changed written again.
 * Every dot is an element, so this suits a few thousand dots, not 100,000.
 */
function svgRenderer(svg) {
  const NS = 'http://www.w3.org/2000/svg';
  const back = document.createElementNS(NS, 'rect');
  back.setAttribute('width', '100%');
  back.setAttribute('height', '100%');
  const group = document.createElementNS(NS, 'g');
  svg.append(back, group);

  let dots = [];
  let sizes = new Uint8Array(0); // what each circle shows now
  let alphas = new Uint8Array(0);
  let fills = new Int32Array(0); // each circle's own colour, or -1 for none
  let gridKey = '';
  let radiusNow = -1;
  const shown = {};
  const attribute = (node, name, value) => {
    const key = `${node === back ? 'back' : node === group ? 'group' : 'svg'}.${name}`;
    if (shown[key] === value) return;
    shown[key] = value;
    node.setAttribute(name, value);
  };
  const round = (n) => Math.round(n * 100) / 100;

  return {
    kind: 'svg',
    draw(frame) {
      const { cells, cols, rows, pitch, rowPitch, originX, originY, hex, radius } = frame;
      attribute(svg, 'viewBox', `0 0 ${round(frame.width)} ${round(frame.height)}`);
      attribute(back, 'fill', frame.background || 'none');
      attribute(group, 'fill', frame.color);

      const key = [cols, rows, pitch, rowPitch, originX, originY, hex].join('|');
      const count = cols * rows;
      let all = radius !== radiusNow;
      radiusNow = radius;
      if (key !== gridKey) {
        gridKey = key;
        all = true;
        const fresh = document.createDocumentFragment();
        dots = new Array(count);
        for (let row = 0, n = 0; row < rows; row++) {
          const cy = round(originY + (row + 0.5) * rowPitch);
          const shift = hex && row & 1 ? pitch / 2 : 0;
          for (let col = 0; col < cols; col++, n++) {
            const dot = document.createElementNS(NS, 'circle');
            dot.setAttribute('cx', round(originX + (col + 0.5) * pitch + shift));
            dot.setAttribute('cy', cy);
            dots[n] = dot;
            fresh.append(dot);
          }
        }
        group.replaceChildren(fresh);
        sizes = new Uint8Array(count);
        alphas = new Uint8Array(count).fill(255);
        fills = new Int32Array(count).fill(-1);
      }
      const { tints } = frame;

      for (let n = 0, k = 0; n < count; n++, k += 2) {
        const size = cells[k];
        if (all || size !== sizes[n]) {
          sizes[n] = size;
          dots[n].setAttribute('r', round((size / 255) * radius));
        }
        const alpha = cells[k + 1];
        if (size && alpha !== alphas[n]) {
          alphas[n] = alpha;
          if (alpha === 255) dots[n].removeAttribute('fill-opacity');
          else dots[n].setAttribute('fill-opacity', Math.round((alpha / 255) * 1000) / 1000);
        }
        const t = n * 3;
        const fill = tints && size ? (tints[t] << 16) | (tints[t + 1] << 8) | tints[t + 2] : -1;
        if ((size || !tints) && fill !== fills[n]) {
          fills[n] = fill;
          if (fill < 0) dots[n].removeAttribute('fill');
          else dots[n].setAttribute('fill', hex3(fill >> 16, (fill >> 8) & 255, fill & 255));
        }
      }
    },
    dispose() {
      back.remove();
      group.remove();
      dots = [];
    },
  };
}

// ---- sources ---------------------------------------------------------------

/**
 * Load a picture, GIF or video from a URL, File or Blob and return something
 * dotScreen can use as a source. Call `source.close?.()` when finished.
 * @param {string | Blob} input
 * @returns {Promise<any>}
 */
export async function loadSource(input) {
  const isBlob = typeof Blob !== 'undefined' && input instanceof Blob;
  const name = isBlob ? input.name || '' : String(input);
  const type = isBlob ? input.type : '';
  const ext = (name.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
  const url = isBlob ? URL.createObjectURL(input) : String(input);

  const isVideo = type.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext);
  const isAnimated =
    ['image/gif', 'image/apng', 'image/webp'].includes(type) ||
    ['gif', 'apng', 'webp'].includes(ext);

  if (isVideo) {
    const video = document.createElement('video');
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.src = url;
    await new Promise((resolve, reject) => {
      video.addEventListener('loadeddata', resolve, { once: true });
      video.addEventListener('error', () => reject(new Error(`Cannot load video ${name}`)), {
        once: true,
      });
    });
    await video.play().catch(() => {}); // autoplay may need a user gesture
    video.close = () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (isBlob) URL.revokeObjectURL(url);
    };
    return video;
  }

  if (isAnimated && 'ImageDecoder' in globalThis) {
    try {
      const blob = isBlob ? input : await (await fetch(url)).blob();
      const source = await animatedImageSource(blob, type || `image/${ext}`);
      if (isBlob) URL.revokeObjectURL(url);
      return source;
    } catch {
      // fall through to a still image
    }
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode().catch(() => {
    throw new Error(`Cannot load image ${name}`);
  });
  img.close = () => {
    if (isBlob) URL.revokeObjectURL(url);
  };
  return img;
}

/**
 * Decode every frame of a GIF (or animated WebP / PNG) and play it on a loop.
 * Needs the ImageDecoder API (Chrome, Edge and recent Firefox have it).
 * @param {Blob | ArrayBuffer} data
 * @param {string} [type] MIME type, default 'image/gif'
 */
export async function animatedImageSource(data, type = 'image/gif') {
  if (!('ImageDecoder' in globalThis)) {
    throw new Error('animatedImageSource: this browser has no ImageDecoder');
  }
  const buffer = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
  const decoder = new ImageDecoder({ data: buffer, type: data.type || type });
  await decoder.tracks.ready;
  await decoder.completed;
  const count = decoder.tracks.selectedTrack.frameCount;
  const frames = [];
  const ends = []; // time each frame ends, in ms from the loop start
  let total = 0;
  for (let index = 0; index < count; index++) {
    const { image } = await decoder.decode({ frameIndex: index });
    frames.push(await createImageBitmap(image));
    // Durations are in microseconds; browsers play a zero as 100 ms.
    total += image.duration ? image.duration / 1000 : 100;
    ends.push(total);
    image.close();
  }
  decoder.close();
  if (!frames.length) throw new Error('animatedImageSource: no frames found');

  let startedAt = null;
  return {
    width: frames[0].width,
    height: frames[0].height,
    frameCount: frames.length,
    duration: total,
    animated: frames.length > 1,
    /** The loop starts at the first time asked for. */
    frame(now = performance.now()) {
      if (startedAt === null) startedAt = now;
      const t = (((now - startedAt) % total) + total) % total;
      let index = 0;
      while (index < ends.length - 1 && ends[index] <= t) index++;
      return frames[index];
    },
    close() {
      for (const bitmap of frames) bitmap.close();
      frames.length = 0;
    },
  };
}

/**
 * Open the camera and return a playing video element to use as a source.
 * @param {MediaTrackConstraints} [constraints]
 */
export async function webcamSource(constraints = { facingMode: 'user' }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: constraints,
    audio: false,
  });
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  video.close = () => {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };
  return video;
}

// ---- helpers ---------------------------------------------------------------

function makeCanvas(width, height) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** A CSS colour as [r, g, b, a], each 0 to 1. */
function parseColour(css) {
  const g = makeCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  g.fillStyle = css;
  g.fillRect(0, 0, 1, 1);
  const [r, green, b, a] = g.getImageData(0, 0, 1, 1).data;
  if (a === 0) return [0, 0, 0, 0];
  return [r / 255, green / 255, b / 255, a / 255];
}

/** Three 0 to 255 numbers as a #rrggbb colour. */
function hex3(r, g, b) {
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function escapeAttribute(text) {
  return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function isElement(value, tag) {
  return Boolean(value) && value.tagName === tag;
}

function isReady(source) {
  if (isElement(source, 'VIDEO')) return source.readyState >= 2;
  if (isElement(source, 'IMG')) return source.complete && source.naturalWidth > 0;
  return true;
}

function isMoving(source) {
  if (!source) return false;
  if (typeof source.frame === 'function') return source.animated !== false;
  return isElement(source, 'VIDEO') || isElement(source, 'CANVAS');
}

/** Ordered-dither thresholds between 0 and 1, row by row. */
function bayerMatrix(size) {
  let matrix = [0];
  for (let n = 1; n < size; n *= 2) {
    const next = new Array(4 * n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = matrix[y * n + x] * 4;
        next[y * 2 * n + x] = v;
        next[y * 2 * n + x + n] = v + 2;
        next[(y + n) * 2 * n + x] = v + 3;
        next[(y + n) * 2 * n + x + n] = v + 1;
      }
    }
    matrix = next;
  }
  return Float32Array.from(matrix, (v) => (v + 0.5) / (size * size));
}

export { textSource } from './dot-text.js';

/** The default options, for reference. */
export const defaults = Object.freeze({ ...DEFAULTS });

export default dotScreen;
