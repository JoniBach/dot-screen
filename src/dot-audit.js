/**
 * dot-audit: check a page made with dot-ui against WCAG 2.2.
 *
 *   import { audit } from 'dot-screen/audit';
 *   const report = audit();            // the first <dot-page>, to level AAA
 *   report.failures                    // what to put right
 *   report.manual                      // what only a person can check
 *
 * It checks what a program can: the contrast of the dots as drawn, the size
 * of the things that are pressed, names and text alternatives, headings,
 * the page's language and title, zooming, sideways scrolling, and movement.
 * A page that passes is not thereby conformant: `manual` lists the rest.
 */

const LEVELS = ['A', 'AA', 'AAA'];
const SOFT = ['click here', 'here', 'more', 'read more', 'learn more', 'link', 'this', 'details', 'info'];

// ---- colour and contrast -----------------------------------------------------

let probe = null;

/** Any CSS colour as [red, green, blue], each 0 to 255. */
export function rgb(colour) {
  probe ??= document.createElement('canvas').getContext('2d');
  probe.fillStyle = '#000';
  probe.fillStyle = colour;
  const value = probe.fillStyle;
  if (value.startsWith('#')) return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));
  return value.match(/[\d.]+/g).slice(0, 3).map(Number);
}

const linear = (channel) => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** WCAG relative luminance of [red, green, blue]. */
export const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** WCAG contrast ratio of two luminances. */
export const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * The share of its cell that a round dot covers. `size` is the dot's width
 * as a share of the pitch: under 1 the dots stand apart, over 1 they overlap,
 * and from about 1.41 the cell is full.
 */
export function coverage(size) {
  const r = Math.max(0, size) / 2;
  if (r <= 0.5) return Math.PI * r * r;
  if (r >= Math.SQRT1_2) return 1;
  // A circle wider than its square cell: take off the four parts outside it.
  const outside = r * r * Math.acos(0.5 / r) - 0.5 * Math.sqrt(r * r - 0.25);
  return Math.PI * r * r - 4 * outside;
}

/**
 * The contrast of text drawn in dots. A stroke of dots is not solid ink: the
 * page shows between the dots, and at reading distance the eye mixes the
 * two. So the stroke is taken to be the mix of dot and page by the share of
 * each cell the dot covers, which is the cautious reading; `solid` is the
 * plain contrast of the two colours, which is what a stroke reaches as the
 * dots grow to join.
 */
export function dotContrast({ color, paper, dotSize = 0.9, minSize = 0 }) {
  const ink = luminance(rgb(color));
  const page = luminance(rgb(paper));
  const mix = (share) => page + (ink - page) * share;
  const stroke = mix(coverage(dotSize));
  const ground = mix(coverage(dotSize * minSize)); // the faint dots of an empty page
  return { ratio: ratio(stroke, ground), solid: ratio(ink, page), coverage: coverage(dotSize) };
}

// ---- looking through the page ---------------------------------------------------

/** Every element under a root, through shadow roots. */
function* everything(root) {
  for (const element of root.querySelectorAll('*')) {
    yield element;
    if (element.shadowRoot) yield* everything(element.shadowRoot);
  }
}

/** Whether an element is laid out and not inside something hidden. */
function shown(element) {
  for (let node = element; node; node = node.assignedSlot ?? node.parentNode ?? node.host) {
    if (node.nodeType !== 1) continue;
    if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false;
    if (node.localName === 'dialog' && !node.open) return false;
  }
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
}

/** Whether an element is kept from sight for screen readers alone (looking out through slots). */
function unseen(element) {
  for (let node = element; node; node = node.assignedSlot ?? node.parentNode ?? node.host) {
    if (node.nodeType === 1 && node.classList.contains('unseen')) return true;
  }
  return false;
}

/** The words in a node, following slots to what is put in them. */
function words(node) {
  if (node.nodeType === 3) return node.nodeValue;
  if (node.nodeType !== 1) return '';
  if (node.localName === 'slot') return node.assignedNodes({ flatten: true }).map(words).join(' ');
  if (node.localName === 'style' || node.localName === 'script') return '';
  return [...node.childNodes].map(words).join(' ');
}

/** The name a screen reader would say for a control, near enough. */
function nameOf(control) {
  const labelled = (control.getAttribute('aria-labelledby') ?? '')
    .split(/\s+/)
    .map((id) => (id && control.getRootNode().getElementById?.(id)?.textContent) || '')
    .join(' ');
  const label = [...(control.labels ?? [])].map(words).join(' ');
  const text = control.matches('input,select,textarea') ? '' : words(control);
  return [control.getAttribute('aria-label'), labelled, label, text, control.getAttribute('title'), control.alt]
    .map((part) => (part ?? '').replace(/\s+/g, ' ').trim())
    .find(Boolean);
}

const describe = (element) => {
  const host = element.getRootNode().host;
  const own = element.id ? `#${element.id}` : '';
  const said = (nameOf(element) || words(element)).replace(/\s+/g, ' ').trim().slice(0, 40);
  return `<${(host ?? element).localName}${host?.id ? `#${host.id}` : own}>${said ? ` "${said}"` : ''}`;
};

// ---- the audit ------------------------------------------------------------------

/**
 * Check a <dot-page>. Options: level ('A', 'AA' or 'AAA', the default).
 * Returns { level, ok, failures, passes, manual, contrast }, where each
 * failure and pass is { criterion, name, level, message, elements }.
 */
export function audit(page = document.querySelector('dot-page'), { level = 'AAA' } = {}) {
  if (!page?.theme) throw new Error('audit: no <dot-page> to check');
  const wanted = LEVELS.indexOf(level);
  if (wanted < 0) throw new Error(`audit: level must be A, AA or AAA, not ${level}`);
  const failures = [];
  const passes = [];
  const check = (criterion, name, at, failing, message, good = '') => {
    if (LEVELS.indexOf(at) > wanted) return;
    const elements = Array.isArray(failing) ? failing : failing ? [page] : [];
    if (elements.length) {
      failures.push({ criterion, name, level: at, message, elements, where: elements.slice(0, 5).map(describe) });
    } else passes.push({ criterion, name, level: at, message: good });
  };

  const all = [...everything(page), ...everything(page.shadowRoot)];
  const visible = all.filter(shown);
  const pitch = page.pitch;
  const reader = page.reader;
  const still = reader.motion === 'reduce';

  // -- contrast: the smallest text is one dot per font pixel
  const theme = page.theme;
  const contrast = dotContrast(theme);
  const size = 10 * pitch; // a line of capitals is 7 dots: about a 10 dot font
  const large = size >= 24;
  const figure = `${contrast.ratio.toFixed(1)}:1 (dots cover ${Math.round(contrast.coverage * 100)}% of a stroke; solid colours would be ${contrast.solid.toFixed(1)}:1)`;
  const remedy = 'Use a darker and lighter pair of colours, a larger dot-size, or contrast="more".';
  for (const [criterion, name, at, need] of [
    ['1.4.3', 'Contrast (Minimum)', 'AA', large ? 3 : 4.5],
    ['1.4.6', 'Contrast (Enhanced)', 'AAA', large ? 4.5 : 7],
    ['1.4.11', 'Non-text Contrast', 'AA', 3],
  ]) {
    check(
      criterion,
      name,
      at,
      contrast.ratio < need,
      `Text and outlines have a contrast of ${figure}; ${need}:1 is needed for text about ${Math.round(size)} pixels tall. ${remedy}`,
      `Contrast is ${figure}; ${need}:1 is needed.`,
    );
  }

  // -- things that are pressed: their size and their names
  const controls = visible.filter(
    (element) =>
      element.matches('a[href],button,input:not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])') &&
      !element.matches(':disabled') &&
      element.tabIndex !== -1 &&
      !unseen(element), // a link in a sentence: its size is the text's
  );
  // A control is as big as itself or its label, whichever is bigger to press.
  const smaller = (side) =>
    controls.filter((control) =>
      [control, ...(control.labels ?? [])].every((part) => {
        const box = part.getBoundingClientRect();
        return box.width < side - 0.5 || box.height < side - 0.5;
      }),
    );
  check('2.5.8', 'Target Size (Minimum)', 'AA', smaller(24), 'Things to press are under 24 by 24 pixels.');
  check(
    '2.5.5',
    'Target Size (Enhanced)',
    'AAA',
    smaller(44),
    'Things to press are under 44 by 44 pixels. Use a larger pitch or scale.',
  );
  check(
    '4.1.2',
    'Name, Role, Value',
    'A',
    controls.filter((control) => !nameOf(control)),
    'Controls have no name for a screen reader: give them text or a label.',
  );
  const links = visible.filter((element) => element.matches('a[href]') && element.tabIndex !== -1);
  check(
    '2.4.9',
    'Link Purpose (Link Only)',
    'AAA',
    links.filter((link) => SOFT.includes((nameOf(link) ?? '').toLowerCase().replace(/[^a-z ]/g, '').trim())),
    'Links do not say where they go when read alone.',
  );

  // -- pictures
  check(
    '1.1.1',
    'Non-text Content',
    'A',
    visible.filter((element) => element.matches('dot-image,dot-video,dot-card[src]') && !element.hasAttribute('alt')),
    'Pictures have no alt: describe them, or give alt="" if they are only decoration.',
  );

  // -- headings, language, title
  const headings = visible.filter((element) => element.localName === 'dot-heading');
  const skipped = headings.filter((heading, at) => at > 0 && heading.level > headings[at - 1].level + 1);
  check('1.3.1', 'Info and Relationships', 'A', skipped, 'Heading levels are skipped: a level 3 should follow a 2.');
  check('2.4.10', 'Section Headings', 'AAA', headings.length ? [] : [page], 'The page has no headings.');
  check('3.1.1', 'Language of Page', 'A', !document.documentElement.lang, 'The <html> element has no lang.');
  check('2.4.2', 'Page Titled', 'A', !document.title.trim(), 'The page has no title.');

  // -- zooming and sideways scrolling
  const viewport = document.querySelector('meta[name=viewport]')?.content ?? '';
  const most = Number(/maximum-scale\s*=\s*([\d.]+)/.exec(viewport)?.[1] ?? Infinity);
  check(
    '1.4.4',
    'Resize Text',
    'AA',
    /user-scalable\s*=\s*(no|0)/.test(viewport) || most < 2,
    'The viewport setting stops the reader zooming in.',
  );
  const width = document.documentElement.clientWidth;
  const wide = visible.filter(
    (element) =>
      element.getBoundingClientRect().right > width + 1 &&
      getComputedStyle(element).position !== 'fixed' &&
      !unseen(element),
  );
  check('1.4.10', 'Reflow', 'AA', wide, 'Parts of the page are wider than the window.');

  // -- movement
  const moving = still
    ? []
    : visible.filter((element) => {
        if (element.localName === 'dot-ticker') return element.animated;
        if (element.localName === 'dot-image') return element.animated && !element.hasAttribute('manual');
        if (element.hasAttribute?.('cursor') && element.localName !== 'dot-page') return element.drawnScale > 0;
        const speed = Number(element.getAttribute?.('speed'));
        return element.drawnScale > 0 && speed > 0 && element.textContent.length / speed > 5;
      });
  const stop = all.some((element) => element.hasAttribute?.('data-motion'));
  check(
    '2.2.2',
    'Pause, Stop, Hide',
    'A',
    stop ? [] : moving,
    'These move for more than five seconds with no way to stop them. Give the page a button that sets motion="reduce" (in JSON, a button with "motion": "toggle").',
  );
  check(
    '2.3.3',
    'Animation from Interactions',
    'AAA',
    page.getAttribute('motion') === 'full' && (theme.transition > 0 || page.getAttribute('grid') === 'window'),
    'motion="full" keeps the dots moving for a reader who has asked their device for less movement.',
  );

  const manual = [
    '2.4.7 / 2.4.13 Focus: tab through the page and check you can always see where you are.',
    '2.1.1 / 2.1.3 Keyboard: do everything on the page with the keyboard alone.',
    '1.3.2 / 2.4.3 Order: listen with a screen reader and check the page makes sense in the order it is read.',
    '1.4.5 / 1.4.9 Images of text: the words are real text drawn in dots, and the reader cannot restyle them. contrast="more" and a larger pitch are the adjustments on offer.',
    '1.4.8 Visual presentation: readers cannot choose their own colours or spacing.',
    '2.2.1 / 2.2.3 Timing: a toast goes away by itself; do not put anything in one that the reader must act on.',
    '1.4.3 Placeholders: the hint inside an empty field is drawn faint. Do not put anything there that the reader needs; use the label.',
    '2.5.5 Target size: things to press reach out to 44 pixels past what is drawn. Leave room between them so that they do not overlap.',
    '1.2 Media: sound and video need captions, a transcript and, at AAA, sign language and extended description.',
    '3.1.5 / 3.1.3 Reading level and unusual words: these are about your writing.',
  ];

  return { level, ok: failures.length === 0, failures, passes, manual, contrast, reader };
}

/** A report as plain lines of text, for a console or a page. */
export function auditText(report) {
  const lines = [
    report.ok
      ? `No failures found at level ${report.level} in ${report.passes.length} checks.`
      : `${report.failures.length} of ${report.failures.length + report.passes.length} checks fail at level ${report.level}.`,
  ];
  for (const failure of report.failures) {
    lines.push(`${failure.criterion} ${failure.name} (${failure.level}): ${failure.message}`);
    for (const where of failure.where) lines.push(`    ${where}`);
  }
  lines.push(`${report.manual.length} things need a person to check.`);
  return lines;
}

export default audit;
