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
  /** Whether the page is being drawn in colour. */
  colour: boolean;
  /** Where another box (something inside the component) is, in its dots. */
  place(box: DOMRect): { x: number; y: number; cols: number; rows: number };
}

/**
 * <dot-page>. Attributes: theme, pitch, pitch-narrow, grid, transition, cursor, scrollbar,
 * motion, contrast,
 * color, paper, mode, color-mode, dot-size, min-size, invert.
 */
export class DotPage extends HTMLElement {
  readonly pitch: number;
  readonly theme: DotTheme & { mode: string; colorMode: string; dotSize: number; minSize: number };
  readonly screen: DotScreen | null;
  /** What the reader is given, from the page's attributes or else their device's settings. */
  readonly reader: { motion: 'reduce' | 'full'; contrast: 'more' | 'normal' };
  register(part: DotPart): void;
  unregister(part: DotPart): void;
  /** Ask for the page to be drawn again on the next frame. */
  invalidate(): void;
  /** Work out again what is drawn over what. */
  reorder(): void;
  /** Show a short message at the foot of the window. */
  toast(text: string, options?: { time?: number }): DotToast;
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
  /** Optional: 1 or more to be drawn over the rest of the page. */
  readonly dotLayer?: number;
  /** Optional: the box to paint in, when it is not the element's own. */
  dotBox?(): DOMRect | null;
}

/** <dot-text>. Attributes: scale, weight, align, speed, cursor, backdrop, margin. */
export class DotText extends DotPart {
  readonly defaultScale: number;
  readonly source: TextSource;
}
/** <dot-heading>. As <dot-text>, with level (1 to 6). */
export class DotHeading extends DotText {
  readonly level: number;
}
/** <dot-image>. Attributes: src, alt, ratio, fit, mode, color-mode, threshold. */
export class DotImage extends DotPart {
  readonly media: HTMLImageElement | HTMLVideoElement | null;
  readonly wantsColour: boolean;
}
/** <dot-button>. Attributes: href, target, scale, current, disabled, icon, label. */
export class DotButton extends DotPart {
  readonly control: HTMLAnchorElement | HTMLButtonElement | null;
}
/** <dot-rule>. Attributes: dashed, weight. */
export class DotRule extends DotPart {}
/** <dot-panel>. Attributes: dashed. */
export class DotPanel extends DotPart {}

/** <dot-row>. Attributes: gap (dots). Its children sit side by side. */
export class DotRow extends HTMLElement {}
/** <dot-spacer>. Attributes: size (dots). */
export class DotSpacer extends HTMLElement {}
/** <dot-backdrop>. Attributes: src, pattern, strength, fit. */
export class DotBackdrop extends DotImage {}
/** <dot-quote>. As <dot-text>, with a bar down the left. */
export class DotQuote extends DotText {}
/** <dot-list>. Attributes: ordered, scale. Each child element is an item. */
export class DotList extends DotPart {}
/** <dot-badge>. A short label on a solid block. */
export class DotBadge extends DotPart {}
/**
 * <dot-input>. Attributes: name, value, label, placeholder, type, required,
 * pattern, min, max, minlength, maxlength, disabled, error.
 */
export class DotInput extends DotPart {
  /** What is wrong with the value, if anything. */
  readonly error: string;
  /** Show any mistake now, and say whether the value is good. */
  check(): boolean;
  value: string;
  readonly name: string;
  readonly control: HTMLInputElement;
}
/** <dot-check>. Attributes: name, checked, switch, disabled. */
export class DotCheck extends DotPart {
  checked: boolean;
  readonly name: string;
  readonly control: HTMLInputElement;
}
/** <dot-progress>. Attributes: value, max. No value: work going on. */
export class DotProgress extends DotPart {}
/** <dot-details>. Attributes: summary, open. */
export class DotDetails extends DotPart {
  open: boolean;
}
/** <dot-chart>. Attributes: values, labels, type (bars or line), alt, ratio. */
export class DotChart extends DotPart {}

/** <dot-table>. Put a real <table> inside. */
export class DotTable extends DotPart {}
/** <dot-tab label="…">: one panel of a <dot-tabs>. */
export class DotTab extends HTMLElement {}
/** <dot-tabs>. Attributes: selected. Sends `change`. */
export class DotTabs extends DotPart {
  readonly tabs: DotTab[];
  readonly selected: number;
  select(index: number): void;
}
/** The base of the fields: a label, a real control, a place in forms. */
export class DotField extends DotPart {
  /** What is wrong with the value, if anything. */
  readonly error: string;
  /** Show any mistake now, and say whether the value is good. */
  check(): boolean;
  touched: boolean;
  focused: boolean;
  readonly name: string;
  readonly label: string;
  readonly labelRows: number;
  adopt(control: HTMLElement): void;
  sync(): void;
}
/** <dot-select>. Attributes: name, label, value, disabled. <option> children. */
export class DotSelect extends DotField {
  value: string;
  readonly control: HTMLSelectElement;
}
/** <dot-radio>. Attributes: name, label, value, disabled. <option> children. */
export class DotRadio extends DotField {
  value: string;
}
/** <dot-slider>. Attributes: name, label, min, max, step, value, disabled. */
export class DotSlider extends DotField {
  value: string;
  readonly control: HTMLInputElement;
}
/** <dot-textarea>. Attributes: name, label, value, placeholder, rows, required, disabled. */
export class DotTextarea extends DotField {
  value: string;
  readonly control: HTMLTextAreaElement;
}

/** The icons by name: seven strings of seven characters each. Add your own. */
export const icons: Record<string, string[]>;
/** <dot-icon>. Attributes: name, scale, label. */
export class DotIcon extends DotPart {}
/** <dot-alert>. Attributes: kind (info, warning, ok), and those of <dot-text>. */
export class DotAlert extends DotText {}
/** <dot-toast>. Attributes: time (ms). `page.toast(text)` makes one. */
export class DotToast extends DotText {}
/** The tip the page shows for an element with a `tip` attribute. */
export class DotTooltip extends DotText {
  point(target: Element, text: string): void;
}
/** <dot-header>. Attributes: heading, href, open. Links go inside. */
export class DotHeader extends DotPart {}
/** <dot-footer>. */
export class DotFooter extends DotPart {}
/** <dot-card>. Attributes: src, alt, ratio, heading. */
export class DotCard extends DotPart {}
/** <dot-dialog>. Attributes: heading, open. Sends `close`. */
export class DotDialog extends DotPart {
  readonly open: boolean;
  show(): void;
  close(): void;
}

/** <dot-grid>. Attributes: min (dots a column needs), gap. */
export class DotGrid extends HTMLElement {}
/** <dot-code>. Text kept line for line, in a dotted box. */
export class DotCode extends DotPart {}
/** <dot-ticker>. Attributes: speed (dots a second), scale. */
export class DotTicker extends DotPart {}
/** <dot-avatar>. Attributes: src, alt, name, size. */
export class DotAvatar extends DotImage {}
/** <dot-skeleton>. Attributes: lines, ratio. */
export class DotSkeleton extends DotPart {}
/** <dot-stat>. Attributes: value, label. */
export class DotStat extends HTMLElement {}
/** <dot-countdown>. Attributes: to, scale. Sends `done`. */
export class DotCountdown extends HTMLElement {
  readonly remaining: number;
}
/** <dot-breadcrumb>. <a> children for the steps, a <span> for the page. */
export class DotBreadcrumb extends DotText {}
/** <dot-pagination>. Attributes: page, pages, name. Sends `change`. */
export class DotPagination extends DotPart {
  readonly pages: number;
  readonly value: number;
  readonly name: string;
  go(page: number): void;
}
/** <dot-carousel>. Attributes: selected, auto. Sends `change`. */
export class DotCarousel extends DotPart {
  readonly slides: Element[];
  readonly selected: number;
  step(by: number): void;
}
/** <dot-menu>. Attributes: label, open. <dot-button> children. */
export class DotMenu extends DotPart {}

/** <dot-split>. Attributes: side, main (dots each column wants), gap. */
export class DotSplit extends HTMLElement {}
/** <dot-file>. Attributes: name, label, accept, multiple, required, disabled. */
export class DotFile extends DotField {
  readonly files: File[];
  readonly value: string;
  readonly control: HTMLInputElement;
}
/** <dot-video>. Attributes: src, alt, ratio, fit, autoplay, loop, mode, color-mode. */
export class DotVideo extends HTMLElement {
  readonly media: HTMLVideoElement | null;
}
/** <dot-visualiser>. Attributes: src, for, bars. */
export class DotVisualiser extends DotPart {
  readonly media: HTMLMediaElement | null;
  toggle(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'dot-page': DotPage;
    'dot-text': DotText;
    'dot-heading': DotHeading;
    'dot-image': DotImage;
    'dot-button': DotButton;
    'dot-rule': DotRule;
    'dot-panel': DotPanel;
    'dot-row': DotRow;
    'dot-spacer': DotSpacer;
    'dot-backdrop': DotBackdrop;
    'dot-quote': DotQuote;
    'dot-list': DotList;
    'dot-badge': DotBadge;
    'dot-input': DotInput;
    'dot-check': DotCheck;
    'dot-progress': DotProgress;
    'dot-details': DotDetails;
    'dot-chart': DotChart;
    'dot-table': DotTable;
    'dot-tab': DotTab;
    'dot-tabs': DotTabs;
    'dot-select': DotSelect;
    'dot-radio': DotRadio;
    'dot-slider': DotSlider;
    'dot-textarea': DotTextarea;
    'dot-icon': DotIcon;
    'dot-alert': DotAlert;
    'dot-toast': DotToast;
    'dot-tooltip': DotTooltip;
    'dot-header': DotHeader;
    'dot-footer': DotFooter;
    'dot-card': DotCard;
    'dot-dialog': DotDialog;
    'dot-grid': DotGrid;
    'dot-code': DotCode;
    'dot-ticker': DotTicker;
    'dot-avatar': DotAvatar;
    'dot-skeleton': DotSkeleton;
    'dot-stat': DotStat;
    'dot-countdown': DotCountdown;
    'dot-breadcrumb': DotBreadcrumb;
    'dot-pagination': DotPagination;
    'dot-carousel': DotCarousel;
    'dot-menu': DotMenu;
    'dot-split': DotSplit;
    'dot-file': DotFile;
    'dot-video': DotVideo;
    'dot-visualiser': DotVisualiser;
  }
}
