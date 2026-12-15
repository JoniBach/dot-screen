import type { DotPage } from './dot-ui.js';

export interface SiteTheme {
  preset?: 'led' | 'paper' | 'amber' | 'terminal';
  pitch?: number;
  /** The pitch on windows under 600 pixels wide. */
  pitchNarrow?: number;
  /**
   * 'page': the dots are fixed to the page and scroll with it (default).
   * 'window': the dots are fixed to the window and the page scrolls through them.
   */
  grid?: 'page' | 'window';
  /** Milliseconds a dot takes to change. Default 0. */
  transition?: number;
  /** Draw the mouse pointer in dots, in place of the browser's. */
  cursor?: boolean | 'dots' | 'auto';
  /** 'reduce' stops what moves by itself; 'full' lets it move. Default: the reader's device setting. */
  motion?: 'reduce' | 'full';
  /** 'more' joins the dots into solid strokes. Default: the reader's device setting. */
  contrast?: 'more' | 'normal';
  /** Draw the page's scroll bar in dots, in place of the browser's. */
  scrollbar?: boolean | 'dots' | 'auto';
  color?: string;
  paper?: string;
  invert?: boolean;
  mode?: 'size' | 'opacity' | 'threshold' | 'dither';
  colorMode?: 'mono' | 'picture';
  dotSize?: number;
  minSize?: number;
  /** Widest the content goes, in CSS pixels. Default 960. */
  width?: number;
}

export interface Block {
  type: string;
  id?: string;
  hidden?: boolean;
  /** A short tip shown when the block is pointed at or focused. */
  tip?: string;
  [setting: string]: unknown;
}

export interface SiteJson {
  title?: string;
  theme?: SiteTheme;
  /** Links shown in the header of every page, beside the title. */
  nav?: Array<Omit<Block, 'type'>>;
  /** Blocks shown at the foot of every page. */
  footer?: Block[];
  /** The page shown first. Default: the first one. */
  start?: string;
  pages?: Record<string, Block[]>;
  /** For a site of one page, in place of `pages`. */
  blocks?: Block[];
}

export interface ActionDetail {
  name: string;
  /** The button (or pagination) that asked. */
  element: HTMLElement;
  /** What the named fields on the page hold: text for an input, true or false for a check. */
  values: Record<string, string | boolean>;
  site: Site;
}

export interface Site {
  readonly element: DotPage;
  readonly page: string;
  readonly pages: string[];
  /** The <section> of the page showing. */
  readonly view: HTMLElement | null;
  go(name: string, options?: { scroll?: boolean }): Site;
  /** Only on a site built by dotSite(), not on one brought to life by hydrate(). */
  update?(json: SiteJson): Site;
  /**
   * The whole site as the text of one HTML file, with every page's words in
   * it. `scripts` is the folder dot-site.js is loaded from.
   */
  toHTML(options?: { scripts?: string; lang?: string }): string;
  destroy(): void;
}

export interface BlockTools {
  /** Build child blocks; `path` says where they are in the JSON. */
  build(blocks: Block[], path: string): DocumentFragment;
  path: string;
  site: Site;
}

/** Build a site in `target` from JSON. */
export function dotSite(
  target: Element,
  json: SiteJson,
  options?: { onAction?: (detail: ActionDetail) => void; hash?: boolean },
): Site;

/** Bring to life a site already in the page as HTML, as written by toHTML(). */
export function hydrate(
  root: DotPage,
  options?: { onAction?: (detail: ActionDetail) => void; hash?: boolean },
): Site;

/** Add a block type, or replace one. */
export function defineBlock(type: string, build: (block: Block, tools: BlockTools) => Node): void;

/** The block types that can be used now. */
export function blockTypes(): string[];

export default dotSite;
