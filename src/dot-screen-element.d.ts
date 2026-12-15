import type { DotScreen, DotSource, TextSource } from './dot-screen.js';

/**
 * The <dot-screen> element. Attributes: src, for, webcam, text, text-scale,
 * text-speed, text-align, text-valign, text-backdrop, text-margin, text-cursor, mode, layout, fit, color-mode, min-size, max-size, min-opacity, max-opacity, transition,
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
  /** The text source, when the element shows text. */
  readonly textSource: TextSource | null;
}

declare global {
  interface HTMLElementTagNameMap {
    'dot-screen': DotScreenElement;
  }
}

export default DotScreenElement;
