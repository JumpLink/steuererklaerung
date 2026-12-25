/**
 * `@steuererklaerung/scan` — from the photo of a receipt to a page like from a scanner.
 *
 * {@link findPaper} → {@link makePage} (straighten, rotate, clean) → {@link readText} → {@link buildPdf}. Every step takes plain pixels and gives plain pixels, so the person's corrections
 * run the same steps again. Decoding and encoding pictures is up to the platform.
 */

export * from './clean.ts';
export * from './corners.ts';
export * from './find-paper.ts';
export * from './page.ts';
export * from './pdf.ts';
export * from './pixels.ts';
export * from './read-text.ts';
