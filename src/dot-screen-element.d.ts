import type { DotScreen, DotSource } from './dot-screen.js';

/**
 * The <dot-screen> element. Attributes: src, for, webcam, mode, layout, fit,
 * color, background, cell, dot-size, brightness, contrast, gamma, threshold,
 * fps, pixel-ratio, invert, renderer (auto, webgl, 2d or svg), preserve.
 */
export class DotScreenElement extends HTMLElement {
  /** The dotScreen() object behind the element, while it is in the page. */
  readonly screen: DotScreen | null;
  /** A source set from script; it wins over src, for and webcam. */
  source: DotSource | null;
  /** The dots as they are now, as the text of an SVG file. */
  toSVG(): string;
}

declare global {
  interface HTMLElementTagNameMap {
    'dot-screen': DotScreenElement;
  }
}

export default DotScreenElement;
