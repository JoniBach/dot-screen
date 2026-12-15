/**
 * dot-site: build a whole one-page app from JSON.
 *
 *   import { dotSite } from './dot-site.js';
 *   const site = dotSite(document.body, {
 *     theme: { preset: 'paper', pitch: 3 },
 *     pages: {
 *       home: [
 *         { type: 'heading', text: 'Loch Ness Tours' },
 *         { type: 'button', text: 'Book', to: 'book' },
 *       ],
 *       book: [{ type: 'heading', text: 'Book a sailing' }],
 *     },
 *   });
 *
 * The JSON is shorthand for the dot-ui components and nothing more: each block
 * becomes one element. Behaviour stays in script: give a button an `action`
 * and listen for the `dot-action` event, or add a block type of your own with
 * defineBlock().
 */
import './dot-ui.js';

const STYLE_ID = 'dot-site-style';
const STYLE = 'dot-page [hidden]{display:none!important}';

const blocks = new Map();
const SAFE_LINKS = new Set(['http:', 'https:', 'mailto:', 'tel:']);
const SAFE_MEDIA = new Set(['http:', 'https:', 'data:', 'blob:']);

class SiteError extends Error {
  constructor(path, message) {
    super(`dotSite: ${path}: ${message}`);
    this.name = 'DotSiteError';
    this.path = path;
  }
}

/**
 * Add a block type, or replace one. `build(block, tools)` returns an element.
 * `tools.build(list)` builds child blocks, `tools.path` says where the block
 * is in the JSON, and `tools.site` is the running site.
 */
export function defineBlock(type, build) {
  if (typeof type !== 'string' || !type) throw new TypeError('defineBlock: a type name is needed');
  if (typeof build !== 'function') throw new TypeError('defineBlock: a build function is needed');
  blocks.set(type, build);
}

/** The block types that can be used now. */
export function blockTypes() {
  return [...blocks.keys()];
}

// ---- checking -----------------------------------------------------------------

function need(block, key, kind, path) {
  const value = block[key];
  if (value === undefined || value === null || value === '') {
    throw new SiteError(path, `"${key}" is needed`);
  }
  if (typeof value !== kind) throw new SiteError(path, `"${key}" must be a ${kind}`);
  return value;
}

function safeUrl(value, allowed, path, key) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new SiteError(path, `"${key}" must be a web address`);
  }
  let url;
  try {
    url = new URL(value, document.baseURI);
  } catch {
    throw new SiteError(path, `"${key}" is not a web address: ${value}`);
  }
  if (!allowed.has(url.protocol)) {
    throw new SiteError(path, `"${key}" may not be a ${url.protocol} address`);
  }
  return value;
}

/** Copy the simple settings of a block onto an element as attributes. */
function settings(element, block, names) {
  for (const name of names) {
    const value = block[name];
    if (value === undefined || value === null || value === false) continue;
    const attribute = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    element.setAttribute(attribute, value === true ? '' : String(value));
  }
  return element;
}

/**
 * Put text in an element, turning [words](address) into a link and *words*
 * into emphasis. Everything else stays plain text: nothing is read as HTML.
 */
function inline(element, text, path) {
  const pattern = /\[([^\]\n]+)\]\(([^)\s]+)\)|\*([^*\n]+)\*/g;
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    element.append(text.slice(from, match.index));
    if (match[1] !== undefined) {
      const link = document.createElement('a');
      link.href = safeUrl(match[2], SAFE_LINKS, path, 'link');
      link.textContent = match[1];
      element.append(link);
    } else {
      element.append(Object.assign(document.createElement('strong'), { textContent: match[3] }));
    }
    from = match.index + match[0].length;
  }
  element.append(text.slice(from));
  return element;
}

/** The fields a block of choices needs: a list of texts, or of { value, text }. */
function choices(element, block, path) {
  if (!Array.isArray(block.options) || !block.options.length) {
    throw new SiteError(path, '"options" must be a list');
  }
  block.options.forEach((option, index) => {
    const given = typeof option === 'object' && option !== null ? option : { text: option };
    if (typeof given.text !== 'string' && typeof given.text !== 'number') {
      throw new SiteError(`${path}.options[${index}]`, 'must be a text, or { "value", "text" }');
    }
    const made = document.createElement('option');
    made.textContent = String(given.text);
    if (given.value !== undefined) made.value = String(given.value);
    element.append(made);
  });
  return element;
}

// ---- the built-in blocks --------------------------------------------------------

defineBlock('heading', (block, { path }) => {
  const element = document.createElement('dot-heading');
  inline(element, need(block, 'text', 'string', path), path);
  return settings(element, block, ['level', 'scale', 'align', 'speed', 'cursor']);
});

defineBlock('text', (block, { path }) => {
  const element = document.createElement('dot-text');
  inline(element, need(block, 'text', 'string', path), path);
  return settings(element, block, ['scale', 'align', 'speed', 'cursor', 'backdrop', 'margin']);
});

defineBlock('image', (block, { path }) => {
  const element = document.createElement('dot-image');
  element.setAttribute('src', safeUrl(need(block, 'src', 'string', path), SAFE_MEDIA, path, 'src'));
  return settings(element, block, ['alt', 'ratio', 'fit']);
});

defineBlock('button', (block, { path, site }) => {
  const element = document.createElement('dot-button');
  if (block.icon === undefined || block.text !== undefined) {
    element.textContent = need(block, 'text', 'string', path);
  } else {
    need(block, 'label', 'string', path); // a button that is only an icon must say what it is
  }
  settings(element, block, ['scale', 'disabled', 'icon', 'label']);
  if (block.to !== undefined) {
    const name = need(block, 'to', 'string', path);
    if (!site.pages.includes(name)) {
      throw new SiteError(path, `"to" names a page that does not exist: ${name}`);
    }
    element.setAttribute('href', `#/${name}`);
    element.dataset.page = name;
  } else if (block.href !== undefined) {
    element.setAttribute('href', safeUrl(block.href, SAFE_LINKS, path, 'href'));
    if (block.newTab) element.setAttribute('target', '_blank');
  }
  for (const verb of ['show', 'hide', 'toggle', 'toast']) {
    if (block[verb] !== undefined) need(block, verb, 'string', path);
  }
  if (block.action !== undefined) need(block, 'action', 'string', path);
  element.addEventListener('click', () => site.act(block, element));
  return element;
});

defineBlock('rule', (block) =>
  settings(document.createElement('dot-rule'), block, ['dashed', 'weight']),
);

defineBlock('panel', (block, { build, path }) => {
  const element = settings(document.createElement('dot-panel'), block, ['dashed']);
  element.append(build(block.blocks ?? [], `${path}.blocks`));
  return element;
});

defineBlock('row', (block, { build, path }) => {
  const element = settings(document.createElement('dot-row'), block, ['gap']);
  element.append(build(block.blocks ?? [], `${path}.blocks`));
  return element;
});

defineBlock('spacer', (block) => settings(document.createElement('dot-spacer'), block, ['size']));

defineBlock('backdrop', (block, { path }) => {
  const element = document.createElement('dot-backdrop');
  if (block.src !== undefined) element.setAttribute('src', safeUrl(block.src, SAFE_MEDIA, path, 'src'));
  return settings(element, block, ['pattern', 'strength', 'fit']);
});

defineBlock('quote', (block, { path }) => {
  const element = document.createElement('dot-quote');
  inline(element, need(block, 'text', 'string', path), path);
  return settings(element, block, ['scale', 'speed', 'cursor']);
});

defineBlock('list', (block, { path }) => {
  if (!Array.isArray(block.items) || !block.items.length) {
    throw new SiteError(path, '"items" must be a list of texts');
  }
  const element = settings(document.createElement('dot-list'), block, ['ordered', 'scale']);
  block.items.forEach((item, index) => {
    if (typeof item !== 'string') throw new SiteError(`${path}.items[${index}]`, 'must be a text');
    element.append(Object.assign(document.createElement('div'), { textContent: item }));
  });
  return element;
});

defineBlock('badge', (block, { path }) => {
  const element = document.createElement('dot-badge');
  element.textContent = need(block, 'text', 'string', path);
  return element;
});

defineBlock('input', (block, { path }) => {
  need(block, 'name', 'string', path);
  return settings(document.createElement('dot-input'), { ...block, type: block.kind }, [
    'name',
    'label',
    'value',
    'placeholder',
    'type',
    'required',
    'disabled',
  ]);
});

defineBlock('check', (block, { path }) => {
  need(block, 'name', 'string', path);
  const element = document.createElement('dot-check');
  element.textContent = need(block, 'text', 'string', path);
  return settings(element, block, ['name', 'checked', 'switch', 'disabled']);
});

defineBlock('progress', (block) =>
  settings(document.createElement('dot-progress'), block, ['value', 'max']),
);

defineBlock('details', (block, { build, path }) => {
  const element = document.createElement('dot-details');
  element.setAttribute('summary', need(block, 'summary', 'string', path));
  if (block.open) element.setAttribute('open', '');
  element.append(build(block.blocks ?? [], `${path}.blocks`));
  return element;
});

defineBlock('chart', (block, { path }) => {
  const numbers = Array.isArray(block.values) && block.values.every((value) => Number.isFinite(value));
  if (!numbers || !block.values.length) throw new SiteError(path, '"values" must be a list of numbers');
  const element = document.createElement('dot-chart');
  element.setAttribute('values', block.values.join(','));
  if (Array.isArray(block.labels)) {
    element.setAttribute('labels', block.labels.map((label) => String(label).replace(/,/g, ' ')).join(','));
  }
  return settings(element, { ...block, type: block.kind }, ['type', 'alt', 'ratio']);
});

defineBlock('table', (block, { path }) => {
  if (!Array.isArray(block.rows) || !block.rows.every(Array.isArray)) {
    throw new SiteError(path, '"rows" must be a list of rows, each a list of cells');
  }
  const table = document.createElement('table');
  const add = (cells, tag) => {
    const row = table.insertRow();
    for (const cell of cells) {
      row.append(Object.assign(document.createElement(tag), { textContent: String(cell ?? '') }));
    }
  };
  if (block.columns !== undefined) {
    if (!Array.isArray(block.columns)) throw new SiteError(path, '"columns" must be a list of headings');
    add(block.columns, 'th');
  }
  block.rows.forEach((row) => add(row, 'td'));
  const element = document.createElement('dot-table');
  element.append(table);
  return element;
});

defineBlock('tabs', (block, { build, path }) => {
  if (!Array.isArray(block.tabs) || !block.tabs.length) {
    throw new SiteError(path, '"tabs" must be a list of { "label", "blocks" }');
  }
  const element = settings(document.createElement('dot-tabs'), block, ['selected']);
  block.tabs.forEach((tab, index) => {
    const at = `${path}.tabs[${index}]`;
    const panel = document.createElement('dot-tab');
    panel.setAttribute('label', need(tab ?? {}, 'label', 'string', at));
    panel.append(build(tab.blocks ?? [], `${at}.blocks`));
    element.append(panel);
  });
  return element;
});

defineBlock('select', (block, { path }) => {
  need(block, 'name', 'string', path);
  const element = choices(document.createElement('dot-select'), block, path);
  return settings(element, block, ['name', 'label', 'value', 'disabled']);
});

defineBlock('radio', (block, { path }) => {
  need(block, 'name', 'string', path);
  const element = choices(document.createElement('dot-radio'), block, path);
  return settings(element, block, ['name', 'label', 'value', 'disabled']);
});

defineBlock('slider', (block, { path }) => {
  need(block, 'name', 'string', path);
  return settings(document.createElement('dot-slider'), block, [
    'name',
    'label',
    'min',
    'max',
    'step',
    'value',
    'disabled',
  ]);
});

defineBlock('textarea', (block, { path }) => {
  need(block, 'name', 'string', path);
  return settings(document.createElement('dot-textarea'), block, [
    'name',
    'label',
    'value',
    'placeholder',
    'rows',
    'required',
    'disabled',
  ]);
});

defineBlock('icon', (block, { path }) => {
  need(block, 'name', 'string', path);
  return settings(document.createElement('dot-icon'), block, ['name', 'scale', 'label']);
});

defineBlock('alert', (block, { path }) => {
  const element = document.createElement('dot-alert');
  inline(element, need(block, 'text', 'string', path), path);
  return settings(element, block, ['kind', 'scale']);
});

defineBlock('card', (block, { build, path }) => {
  const element = document.createElement('dot-card');
  if (block.src !== undefined) element.setAttribute('src', safeUrl(block.src, SAFE_MEDIA, path, 'src'));
  settings(element, block, ['alt', 'ratio', 'heading']);
  element.append(build(block.blocks ?? [], `${path}.blocks`));
  return element;
});

defineBlock('dialog', (block, { build, path }) => {
  need(block, 'id', 'string', path); // a button opens it by its id
  const element = settings(document.createElement('dot-dialog'), block, ['heading', 'open']);
  element.append(build(block.blocks ?? [], `${path}.blocks`));
  return element;
});

defineBlock('footer', (block, { build, path }) => {
  const element = document.createElement('dot-footer');
  element.append(build(block.blocks ?? [], `${path}.blocks`));
  return element;
});

defineBlock('grid', (block, { build, path }) => {
  const element = settings(document.createElement('dot-grid'), block, ['min', 'gap']);
  element.append(build(block.blocks ?? [], `${path}.blocks`));
  return element;
});

defineBlock('code', (block, { path }) => {
  const element = document.createElement('dot-code');
  element.textContent = need(block, 'text', 'string', path);
  return element;
});

defineBlock('ticker', (block, { path }) => {
  const element = document.createElement('dot-ticker');
  element.textContent = need(block, 'text', 'string', path);
  return settings(element, block, ['speed', 'scale']);
});

defineBlock('avatar', (block, { path }) => {
  const element = document.createElement('dot-avatar');
  if (block.src !== undefined) element.setAttribute('src', safeUrl(block.src, SAFE_MEDIA, path, 'src'));
  else need(block, 'name', 'string', path);
  return settings(element, block, ['alt', 'name', 'size']);
});

defineBlock('skeleton', (block) =>
  settings(document.createElement('dot-skeleton'), block, ['lines', 'ratio']),
);

defineBlock('stat', (block, { path }) => {
  if (block.value === undefined) throw new SiteError(path, '"value" is needed');
  need(block, 'label', 'string', path);
  return settings(document.createElement('dot-stat'), block, ['value', 'label']);
});

defineBlock('countdown', (block, { path }) => {
  if (!Number.isFinite(Date.parse(need(block, 'to', 'string', path)))) {
    throw new SiteError(path, '"to" must be a date and time, as 2027-01-01T00:00:00Z');
  }
  return settings(document.createElement('dot-countdown'), block, ['to', 'scale']);
});

defineBlock('breadcrumb', (block, { path, site }) => {
  if (!Array.isArray(block.items) || !block.items.length) {
    throw new SiteError(path, '"items" must be a list of { "text", "to" or "href" }');
  }
  const element = document.createElement('dot-breadcrumb');
  block.items.forEach((item, index) => {
    const at = `${path}.items[${index}]`;
    const text = need(item ?? {}, 'text', 'string', at);
    let step = document.createElement('span');
    if (item.to !== undefined || item.href !== undefined) {
      step = document.createElement('a');
      if (item.to !== undefined) {
        if (!site.pages.includes(item.to)) throw new SiteError(at, `"to" names a page that does not exist: ${item.to}`);
        step.href = `#/${item.to}`;
      } else step.href = safeUrl(item.href, SAFE_LINKS, at, 'href');
    }
    step.textContent = text;
    element.append(step);
  });
  return element;
});

defineBlock('pagination', (block, { path, site }) => {
  if (!(Number(block.pages) >= 1)) throw new SiteError(path, '"pages" must be a number, 1 or more');
  const element = settings(document.createElement('dot-pagination'), block, ['name', 'pages', 'page']);
  if (block.action !== undefined) {
    need(block, 'action', 'string', path);
    element.addEventListener('change', () => site.act({ action: block.action }, element));
  }
  return element;
});

defineBlock('carousel', (block, { build, path }) => {
  const element = settings(document.createElement('dot-carousel'), block, ['auto', 'selected']);
  element.append(build(block.blocks ?? [], `${path}.blocks`));
  return element;
});

defineBlock('menu', (block, { build, path }) => {
  const element = document.createElement('dot-menu');
  element.setAttribute('label', need(block, 'label', 'string', path));
  if (!Array.isArray(block.items) || !block.items.length) {
    throw new SiteError(path, '"items" must be a list of buttons');
  }
  element.append(build(block.items.map((item) => ({ type: 'button', ...item })), `${path}.items`));
  return element;
});

// ---- the site -------------------------------------------------------------------

/**
 * Build a site in `target` from `json`. Returns the running site:
 *   element       the <dot-page>
 *   page          the name of the page showing
 *   pages         all the page names
 *   go(name)      show a page
 *   update(json)  build again from new JSON
 *   destroy()     remove it
 * @param {Element} target
 * @param {object} json
 * @param {{ onAction?: (detail: object) => void, hash?: boolean }} [options]
 */
export function dotSite(target, json, options = {}) {
  if (!target || typeof target.append !== 'function') {
    throw new TypeError('dotSite: the first argument must be an element to build in');
  }
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLE;
    document.head.append(style);
  }

  const root = document.createElement('dot-page');
  const useHash = options.hash !== false;
  let data = null;
  let pages = {};
  let current = '';

  const site = {
    element: root,
    get page() {
      return current;
    },
    get pages() {
      return Object.keys(pages);
    },
    go,
    act,
    update,
    destroy,
  };

  function build(list, path) {
    if (!Array.isArray(list)) throw new SiteError(path, 'must be a list of blocks');
    const fragment = document.createDocumentFragment();
    list.forEach((block, index) => {
      const at = `${path}[${index}]`;
      if (!block || typeof block !== 'object' || Array.isArray(block)) {
        throw new SiteError(at, 'a block must be an object with a "type"');
      }
      const make = blocks.get(block.type);
      if (!make) {
        throw new SiteError(
          at,
          `unknown block type "${block.type}". The types are: ${blockTypes().join(', ')}`,
        );
      }
      const where = `${at} (${block.type})`;
      const element = make(block, { build, path: where, site });
      if (!(element instanceof Node)) throw new SiteError(where, 'the block built nothing');
      if (element instanceof Element) {
        if (block.id !== undefined) element.id = String(block.id);
        if (block.hidden) element.hidden = true;
        if (block.tip !== undefined) element.setAttribute('tip', String(block.tip));
      }
      fragment.append(element);
    });
    return fragment;
  }

  /** Carry out what a button asks for. Links and pages are plain hrefs. */
  function act(block, element) {
    for (const verb of ['show', 'hide', 'toggle']) {
      if (block[verb] === undefined) continue;
      const other = root.querySelector(`#${CSS.escape(block[verb])}`);
      if (!other) continue;
      if (other.localName === 'dot-dialog') {
        // A dialog is opened and closed, not hidden.
        if (verb === 'hide' || (verb === 'toggle' && other.open)) other.close();
        else other.show();
      } else {
        other.hidden = verb === 'toggle' ? !other.hidden : verb === 'hide';
      }
    }
    if (block.toast !== undefined) root.toast(block.toast);
    if (block.action !== undefined) {
      // What the fields on the page hold now, by name.
      const values = {};
      for (const field of root.querySelectorAll('[name]')) {
        if (field.localName === 'dot-check') values[field.name] = field.checked;
        else if (field.localName.startsWith('dot-') && 'value' in field) values[field.name] = field.value;
      }
      const detail = { name: block.action, block, element, values, site };
      root.dispatchEvent(new CustomEvent('dot-action', { detail, bubbles: true }));
      options.onAction?.(detail);
    }
  }

  function render(name) {
    current = name;
    const content = document.createDocumentFragment();
    if (Array.isArray(data.nav) && data.nav.length) {
      // The site's name and its links, which fold into a menu on a phone.
      const header = document.createElement('dot-header');
      if (data.title) header.setAttribute('heading', data.title);
      if (data.start in pages || site.pages.length) {
        header.setAttribute('href', `#/${data.start in pages ? data.start : site.pages[0]}`);
      }
      header.append(build(data.nav.map((item) => ({ type: 'button', ...item })), 'nav'));
      for (const button of header.querySelectorAll('dot-button')) {
        if (button.dataset.page === name) button.setAttribute('current', '');
      }
      content.append(header);
    }
    content.append(build(pages[name], pathOf(name)));
    if (Array.isArray(data.footer) && data.footer.length) {
      const footer = document.createElement('dot-footer');
      footer.append(build(data.footer, 'footer'));
      content.append(footer);
    }
    root.replaceChildren(content);
    if (data.title) document.title = site.pages.length > 1 ? `${data.title}: ${name}` : data.title;
    root.dispatchEvent(new CustomEvent('dot-page-change', { detail: { page: name, site }, bubbles: true }));
  }

  /** Where a page's blocks are in the JSON, for messages. */
  function pathOf(name) {
    return data.pages ? `pages.${name}` : 'blocks';
  }

  function fromHash() {
    const name = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    return name in pages ? name : null;
  }

  function go(name, { scroll = true } = {}) {
    if (!(name in pages)) throw new SiteError('go', `there is no page called "${name}"`);
    if (useHash && fromHash() !== name) {
      location.hash = `#/${encodeURIComponent(name)}`; // the hashchange event renders it
      return site;
    }
    render(name);
    if (scroll) scrollTo(0, 0);
    return site;
  }

  function onHash() {
    const name = fromHash();
    if (name && name !== current) {
      render(name);
      scrollTo(0, 0);
    }
  }

  function update(next) {
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      throw new SiteError('site', 'the site must be an object');
    }
    const nextPages = next.pages ?? (next.blocks ? { home: next.blocks } : null);
    if (!nextPages || typeof nextPages !== 'object' || !Object.keys(nextPages).length) {
      throw new SiteError('site', 'give "pages" (named lists of blocks) or "blocks" (one page)');
    }
    data = next;
    pages = nextPages;

    const theme = next.theme ?? {};
    if (typeof theme !== 'object') throw new SiteError('theme', 'must be an object');
    for (const name of ['theme', 'pitch', 'pitch-narrow', 'grid', 'transition', 'color', 'paper', 'mode', 'color-mode', 'dot-size', 'min-size', 'invert']) {
      root.removeAttribute(name);
    }
    settings(root, { ...theme, theme: theme.preset }, [
      'theme',
      'pitch',
      'pitchNarrow',
      'grid',
      'transition',
      'color',
      'paper',
      'mode',
      'colorMode',
      'dotSize',
      'minSize',
    ]);
    if (theme.invert !== undefined) root.setAttribute('invert', String(Boolean(theme.invert)));
    if (theme.width) root.style.setProperty('--dot-width', `${Number(theme.width)}px`);

    // Build every page once now, so that a mistake anywhere is reported at
    // the start and not when someone first opens that page.
    for (const name of Object.keys(pages)) build(pages[name], pathOf(name));
    if (Array.isArray(next.nav)) build(next.nav.map((item) => ({ type: 'button', ...item })), 'nav');
    if (Array.isArray(next.footer)) build(next.footer, 'footer');

    const start = (useHash && fromHash()) || (current in pages ? current : null) || next.start;
    render(start in pages ? start : Object.keys(pages)[0]);
    return site;
  }

  function destroy() {
    removeEventListener('hashchange', onHash);
    root.remove();
  }

  update(json);
  target.append(root);
  if (useHash) addEventListener('hashchange', onHash);
  return site;
}

export default dotSite;
