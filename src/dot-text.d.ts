export interface TextSourceOptions {
  text?: string;
  /** Dots per font pixel. 1 is the smallest, densest text. Default 1. */
  scale?: number;
  /** Characters printed per second; 0 shows the text at once. Default 0. */
  speed?: number;
  /** 'bold' thickens the strokes, at scale 2 and above. Default 'normal'. */
  weight?: 'normal' | 'bold';
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  /**
   * Over a picture: 'outline' clears a margin round each letter, 'box' clears
   * a block behind each line, 'none' leaves the picture alone. Default 'outline'.
   */
  backdrop?: 'outline' | 'box' | 'none';
  /** Dots the backdrop clears round the text. Default null: scale + 1. */
  margin?: number | null;
  /** Break lines between words to fit the screen. Default true. */
  wrap?: boolean;
  /** When the text is too long, show the end. Default true. */
  follow?: boolean;
  /** A blinking block after the last printed character. Default false. */
  cursor?: boolean;
  /** Dots left empty round the edge. Default 2. */
  padding?: number;
  /** Font pixels between characters. Default 1. */
  letterSpacing?: number;
  /** Font pixels between lines; descenders use two of them. Default 3. */
  lineSpacing?: number;
}

export interface TextSource {
  readonly animated: true;
  frame(
    now?: number,
    grid?: { cols: number; rows: number; overlay?: boolean },
  ): CanvasImageSource;
  set(changes: TextSourceOptions): TextSource;
  /** Add to the end of the text, as a printer would. */
  print(more: string): TextSource;
  /** Print the whole text again from the start. */
  restart(): TextSource;
  text: string;
  readonly options: Required<TextSourceOptions>;
  /** The lines as laid out on the last frame. */
  readonly lines: string[];
  /** How many characters are printed so far. */
  readonly printed: number;
  readonly printing: boolean;
  readonly width: number;
  readonly height: number;
}

/** Text in a 5 x 7 dot matrix font, as a source for dotScreen. */
export function textSource(options?: TextSourceOptions | string): TextSource;

/** Reduce any text to line breaks and the characters the font can print. */
export function printable(text: string): string;

/** Break text into lines; returns [start, end) index pairs. */
export function wrapLines(text: string, width: number, wrap?: boolean): Array<[number, number]>;

export default textSource;
