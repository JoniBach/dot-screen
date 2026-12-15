import type { DotPage } from './dot-ui.js';

export interface Finding {
  /** The WCAG success criterion, such as '1.4.6'. */
  criterion: string;
  name: string;
  level: 'A' | 'AA' | 'AAA';
  message: string;
  /** The elements at fault (failures only). */
  elements?: Element[];
  /** Up to five of them, described in words. */
  where?: string[];
}

export interface DotContrast {
  /** The contrast of a stroke of dots against the page, as the eye mixes it. */
  ratio: number;
  /** The contrast of the two colours themselves. */
  solid: number;
  /** The share of its cell a dot covers, 0 to 1. */
  coverage: number;
}

export interface AuditReport {
  level: 'A' | 'AA' | 'AAA';
  /** No failures were found. This is not a statement of conformance: see `manual`. */
  ok: boolean;
  failures: Finding[];
  passes: Finding[];
  /** What only a person can check. */
  manual: string[];
  contrast: DotContrast;
  reader: { motion: 'reduce' | 'full'; contrast: 'more' | 'normal' };
}

/** Check a <dot-page> (by default the first on the page) against WCAG 2.2. */
export function audit(page?: DotPage | null, options?: { level?: 'A' | 'AA' | 'AAA' }): AuditReport;
export default audit;

/** A report as plain lines of text. */
export function auditText(report: AuditReport): string[];

/** The contrast of text drawn in dots of these colours and sizes. */
export function dotContrast(theme: { color: string; paper: string; dotSize?: number; minSize?: number }): DotContrast;

/** The share of its cell that a dot covers; `size` is its width as a share of the pitch. */
export function coverage(size: number): number;
export function rgb(colour: string): [number, number, number];
export function luminance(colour: [number, number, number]): number;
export function ratio(a: number, b: number): number;
