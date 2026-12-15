export type DotMode =
  | 'size'
  | 'opacity'
  | 'threshold'
  | 'dither'
  | ((
      brightness: number,
      col: number,
      row: number,
    ) => number | { size?: number; alpha?: number } | null | undefined);

export interface FrameSource {
  /**
   * Called for every frame with the time and the grid size. A picture of
   * exactly cols x rows pixels is shown one pixel per dot, with no scaling.
   * It may also return an ImageData of that size, which is used as it is,
   * with nothing copied: the quickest way to feed the screen.
   */
  frame(
    now: number,
    grid: { cols: number; rows: number; overlay: boolean },
  ): CanvasImageSource | ImageData | null | undefined;
  animated?: boolean;
  close?(): void;
}

export type DotSource = CanvasImageSource | FrameSource;

export interface DotScreenOptions {
  source?: DotSource | null;
  /**
   * A source, or a list of them, laid over the picture. Its solid white
   * pixels are full dots, its solid black pixels are no dot, and its clear
   * pixels let the picture through.
   */
  overlay?: DotSource | DotSource[] | null;
  /**
   * A source that says where dots may be: where it is clear or dark there is
   * no dot at all, not even the smallest. For a round or shaped piece.
   */
  mask?: DotSource | null;
  /** Grid pitch in CSS pixels. Default 6. */
  cell?: number;
  /** Largest dot diameter as a fraction of the pitch, up to 2. Default 0.9. */
  dotSize?: number;
  mode?: DotMode;
  /** Smallest dot, as a fraction of the largest. Above 0, every dot shows. Default 0. */
  minSize?: number;
  /** Largest dot, as a fraction of `dotSize`. Default 1. */
  maxSize?: number;
  /** Faintest dot in the 'opacity' mode. Above 0, every dot shows. Default 0. */
  minOpacity?: number;
  /** Strongest dot. Default 1. */
  maxOpacity?: number;
  /**
   * Milliseconds a dot takes to reach a new size or opacity, which smears
   * movement like the slow glow of an old display. Default 0: at once.
   */
  transition?: number;
  layout?: 'square' | 'hex';
  color?: string;
  /**
   * 'mono': every dot is `color`. 'picture': each dot takes the colour of the
   * picture at its place. Default 'mono'.
   */
  colorMode?: 'mono' | 'picture';
  /** Any CSS colour, or null for a transparent canvas. */
  background?: string | null;
  invert?: boolean;
  brightness?: number;
  contrast?: number;
  gamma?: number;
  threshold?: number;
  fit?: 'cover' | 'contain' | 'fill';
  /** Frame rate cap, 0 for every display frame. */
  fps?: number;
  animate?: 'auto' | boolean;
  /** 0 uses the device's pixel ratio. */
  pixelRatio?: number;
  autoSize?: boolean;
  /** Fixed once the screen is made. Default 'auto'. */
  renderer?: 'auto' | 'webgl' | '2d';
  /** WebGL only: keep the picture readable for toDataURL(). */
  preserve?: boolean;
}

export interface DotScreen {
  /** The element drawn on (the same as `element`). */
  readonly canvas: HTMLCanvasElement | SVGSVGElement;
  readonly element: HTMLCanvasElement | SVGSVGElement;
  /**
   * The dots as they are now, as the text of an SVG file. With a width or a
   * height it is scaled to that, and with a unit that is its real size on
   * paper: `{ width: 85, unit: 'mm' }`. `background: false` leaves the
   * background out.
   */
  toSVG(options?: {
    width?: number;
    height?: number;
    unit?: 'px' | 'mm' | 'cm' | 'in' | 'pt' | 'pc';
    background?: boolean;
  }): string;
  readonly options: Required<DotScreenOptions>;
  readonly running: boolean;
  /** With a transition: true while dots are still on their way. */
  readonly settling: boolean;
  readonly renderer: 'webgl' | '2d' | 'svg';
  readonly grid: { cols: number; rows: number; dots: number };
  render(now?: number): void;
  start(): DotScreen;
  stop(): DotScreen;
  set(changes: DotScreenOptions): DotScreen;
  setSource(source: DotSource | null): DotScreen;
  destroy(): void;
}

/** Give it a canvas, or an svg element to draw the dots as circles. */
export function dotScreen(
  canvas: HTMLCanvasElement | SVGSVGElement,
  options?: DotScreenOptions,
): DotScreen;

export function loadSource(
  input: string | Blob,
): Promise<DotSource & { close?(): void }>;

export function animatedImageSource(
  data: Blob | ArrayBuffer,
  type?: string,
): Promise<FrameSource & { width: number; height: number; frameCount: number; duration: number }>;

export function webcamSource(
  constraints?: MediaTrackConstraints,
): Promise<HTMLVideoElement & { close(): void }>;

export { textSource, printable, wrapLines } from './dot-text.js';
export type { TextSource, TextSourceOptions } from './dot-text.js';

export const defaults: Readonly<Required<DotScreenOptions>>;

export default dotScreen;
