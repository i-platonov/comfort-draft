/**
 * Render the sample project's drawing sheets to SVG and PNG for a visual check.
 *
 *   npx vite-node scripts/render-drawing.ts [outDir]
 *
 * PNGs come from the installed Chrome in headless mode (set CHROME_PATH to override), and
 * so does a PDF of each sheet printed through the same print document the app uses; its
 * page size is checked against the paper, since that is what keeps a print to scale.
 * Each sheet's layout issues (overlapping or clipped text) are printed too; a clean sheet
 * prints none. Output defaults to ./drawing-renders, which git ignores.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPrintDocument, renderDrawingSheet } from '../src/export/drawing';
import type { SheetOptions } from '../src/export/drawing';
import { loadSampleProject, sampleTranslator } from '../src/export/drawing/fixtures/sampleProject';
import { EMPTY_TITLE_BLOCK } from '../src/export/drawing/types';

const PX_PER_PAPER_MM = 5;

function findChrome(): string {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) throw new Error('No Chrome found; set CHROME_PATH');
  return found;
}

const titleBlock = {
  ...EMPTY_TITLE_BLOCK,
  drawnBy: 'Ing. J. Novák',
  checkedBy: 'Ing. P. Svoboda',
  investor: 'Jan a Marie Dvořákovi',
  project: 'Rodinný dům Lipová 12, Brno',
  jobNumber: '2026-041',
  drawingNumber: 'D.1.4.1',
  copyNumber: '1',
};

const variants: Array<{ name: string; language: 'cs' | 'en' | 'de'; options: SheetOptions }> = [
  { name: 'heating-a3-auto-cs', language: 'cs', options: { kind: 'heating', paper: 'A3', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'heating-a3-50-color-cs', language: 'cs', options: { kind: 'heating', paper: 'A3', scale: 50, color: true, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'heating-a4-auto-en', language: 'en', options: { kind: 'heating', paper: 'A4', scale: 'auto', color: false, locale: 'en', date: '12/2026', titleBlock } },
  { name: 'ventilation-a3-auto-cs', language: 'cs', options: { kind: 'ventilation', paper: 'A3', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'ventilation-a4-color-en', language: 'en', options: { kind: 'ventilation', paper: 'A4', scale: 'auto', color: true, locale: 'en', date: '12/2026', titleBlock } },
  { name: 'electrical-a4-auto-cs', language: 'cs', options: { kind: 'electrical', paper: 'A4', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'electrical-a3-color-de', language: 'de', options: { kind: 'electrical', paper: 'A3', scale: 'auto', color: true, locale: 'de', date: '12/2026', titleBlock } },
];

const outDir = resolve(process.argv[2] ?? 'drawing-renders');
mkdirSync(outDir, { recursive: true });
const chrome = findChrome();
const source = loadSampleProject();

for (const variant of variants) {
  const sheet = renderDrawingSheet(source, variant.options, sampleTranslator(variant.language));
  const svgPath = join(outDir, `${variant.name}.svg`);
  const htmlPath = join(outDir, `${variant.name}.html`);
  const pngPath = join(outDir, `${variant.name}.png`);
  writeFileSync(svgPath, sheet.svg);
  const width = Math.round(sheet.paperWidthMm * PX_PER_PAPER_MM);
  const height = Math.round(sheet.paperHeightMm * PX_PER_PAPER_MM);
  writeFileSync(
    htmlPath,
    `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff}svg{display:block;width:${width}px;height:${height}px}</style>${sheet.svg}`,
  );
  execFileSync(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${width},${height}`,
    `--screenshot=${pngPath}`,
    pathToFileURL(htmlPath).href,
  ], { stdio: 'ignore' });
  const printPath = join(outDir, `${variant.name}.print.html`);
  const pdfPath = join(outDir, `${variant.name}.pdf`);
  writeFileSync(printPath, buildPrintDocument(sheet, variant.name));
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${pdfPath}`, pathToFileURL(printPath).href], { stdio: 'ignore' });
  console.log(`${variant.name}: 1:${sheet.scale} → ${pngPath}`);
  const mediaBox = /\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/.exec(readFileSync(pdfPath, 'latin1'));
  const pageMm = mediaBox ? [Number(mediaBox[1]), Number(mediaBox[2])].map((pt) => (pt * 25.4) / 72) : null;
  const pageOk = pageMm !== null && Math.abs(pageMm[0] - sheet.paperWidthMm) < 0.5 && Math.abs(pageMm[1] - sheet.paperHeightMm) < 0.5;
  console.log(`  PDF page ${pageMm ? pageMm.map((mm) => mm.toFixed(1)).join(' × ') : '?'} mm ${pageOk ? 'matches' : 'DOES NOT MATCH'} the paper → ${pdfPath}`);
  for (const issue of sheet.issues) console.log(`  ! ${issue}`);
}
