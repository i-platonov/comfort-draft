import { escapeXml } from './svg';
import type { RenderedSheet } from './types';

/**
 * A standalone HTML page that prints the sheet at its exact scale: `@page` sets the paper
 * size with no margins and the SVG is sized in mm to fill it, so "Save as PDF", or a real
 * printer at 100 %, reproduces 1:N exactly.
 */
export function buildPrintDocument(sheet: RenderedSheet, title: string): string {
  const w = `${sheet.paperWidthMm}mm`;
  const h = `${sheet.paperHeightMm}mm`;
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${escapeXml(title)}</title><style>` +
    `@page{size:${w} ${h};margin:0}` +
    `html,body{margin:0;padding:0}` +
    `svg{display:block;width:${w};height:${h}}` +
    `</style></head><body>${sheet.svg}</body></html>`
  );
}
