/**
 * An SVG prepared for a file snapshot: the generated hatching, which runs to hundreds of
 * kilobytes of tile coordinates per sheet, is collapsed to a placeholder. Hatching has its own
 * tests; the snapshot is for reviewing what is drawn where.
 */
export function snapshotSvg(svg: string): string {
  return svg.replace(/<path d="[^"]*" class="(h[ld]-[A-Za-z]+)"/g, '<path d="…" class="$1"');
}
