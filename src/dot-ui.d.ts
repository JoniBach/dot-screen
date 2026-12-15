import type { DotScreen, TextSource } from './dot-screen.js';

export interface DotTheme {
  color: string;
  paper: string;
  invert: boolean;
}

/** Theme presets: led, paper, amber, terminal. */
export const themes: Record<'led' | 'paper' | 'amber' | 'terminal', DotTheme>;

/** What a component is given to paint with, at one pixel per dot. */
export interface DotArea {
  /** Pictures: shaded by brightness. */
  base: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  /** Ink and gaps: white is a full dot, black is no dot. */
  over: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  cols: number;
  rows: number;
  now: number;
  pitch: number;
}

/**
 * <dot-page>. Attributes: theme, pitch, pitch-narrow, grid, transition, color, paper, mode,
 * color-mode, dot-size, min-size, invert.
 */
export class DotPage extends HTMLElement {
  readonly pitch: number;
  readonly theme: DotTheme & { mode: string; colorMode: string; dotSize: number; minSize: number };
  readonly screen: DotScreen | null;
  register(part: DotPart): void;
  unregister(part: DotPart): void;
  /** Ask for the page to be drawn again on the next frame. */
  invalidate(): void;
}

/** The base for components: extend it to make your own. */
export class DotPart extends HTMLElement {
  page: DotPage | null;
  readonly pitch: number;
  readonly animated: boolean;
  /** Lay out again and ask the page for a new frame. */
  refresh(): void;
  /** Set the element's own size from its content. */
  layout(): void;
  paintDots(area: DotArea): void;
}

/** <dot-text>. Attributes: scale, align, speed, cursor, backdrop, margin. */
export class DotText extends DotPart {
  readonly defaultScale: number;
  readonly source: TextSource;
}
/** <dot-heading>. As <dot-text>, with level (1 to 6). */
export class DotHeading extends DotText {
  readonly level: number;
}
/** <dot-image>. Attributes: src, alt, ratio, fit. */
export class DotImage extends DotPart {}
/** <dot-button>. Attributes: href, target, scale, current, disabled. */
export class DotButton extends DotPart {
  readonly control: HTMLAnchorElement | HTMLButtonElement | null;
}
/** <dot-rule>. Attributes: dashed, weight. */
export class DotRule extends DotPart {}
/** <dot-panel>. Attributes: dashed. */
export class DotPanel extends DotPart {}

declare global {
  interface HTMLElementTagNameMap {
    'dot-page': DotPage;
    'dot-text': DotText;
    'dot-heading': DotHeading;
    'dot-image': DotImage;
    'dot-button': DotButton;
    'dot-rule': DotRule;
    'dot-panel': DotPanel;
  }
}
