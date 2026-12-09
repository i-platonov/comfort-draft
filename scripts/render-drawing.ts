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
import { cutaway, floorSlab, isometric, renderAxoSvg, wallBoxes } from '../src/export/drawing/axo';
import { perspectiveCamera } from '../src/export/drawing/perspective';
import { createTheme } from '../src/export/drawing/theme';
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

const variants: Array<{ name: string; language: 'cs' | 'en' | 'de'; options: SheetOptions; image?: boolean }> = [
  { name: 'heating-a3-auto-cs', language: 'cs', options: { kind: 'heating', paper: 'A3', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'heating-a3-50-color-cs', language: 'cs', options: { kind: 'heating', paper: 'A3', scale: 50, color: true, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'heating-a4-auto-en', language: 'en', options: { kind: 'heating', paper: 'A4', scale: 'auto', color: false, locale: 'en', date: '12/2026', titleBlock } },
  { name: 'ventilation-a3-auto-cs', language: 'cs', options: { kind: 'ventilation', paper: 'A3', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'ventilation-a4-color-en', language: 'en', options: { kind: 'ventilation', paper: 'A4', scale: 'auto', color: true, locale: 'en', date: '12/2026', titleBlock } },
  { name: 'electrical-a4-auto-cs', language: 'cs', options: { kind: 'electrical', paper: 'A4', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'axonometric-a3-iso-cutaway-cs', language: 'cs', options: { kind: 'axonometric', view: 'isometric', cutaway: true, paper: 'A3', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'axonometric-a4-perspective-en', language: 'en', options: { kind: 'axonometric', view: 'perspective', cutaway: false, paper: 'A4', scale: 'auto', color: true, locale: 'en', date: '12/2026', titleBlock } },
  { name: 'axonometric-a3-perspective-cutaway-de', language: 'de', options: { kind: 'axonometric', view: 'perspective', cutaway: true, paper: 'A3', scale: 'auto', color: true, locale: 'de', date: '12/2026', titleBlock } },
  { name: 'heating-image-a3-auto-cs', image: true, language: 'cs', options: { kind: 'heating', paper: 'A3', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'ventilation-image-a4-color-en', image: true, language: 'en', options: { kind: 'ventilation', paper: 'A4', scale: 'auto', color: true, locale: 'en', date: '12/2026', titleBlock } },
  { name: 'schedule-a3-cs', language: 'cs', options: { kind: 'schedule', paper: 'A3', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock } },
  { name: 'schedule-a4-en', language: 'en', options: { kind: 'schedule', paper: 'A4', scale: 'auto', color: false, locale: 'en', date: '12/2026', titleBlock } },
  { name: 'electrical-a3-color-de', language: 'de', options: { kind: 'electrical', paper: 'A3', scale: 'auto', color: true, locale: 'de', date: '12/2026', titleBlock } },
];

const outDir = resolve(process.argv[2] ?? 'drawing-renders');
mkdirSync(outDir, { recursive: true });
const chrome = findChrome();
const source = loadSampleProject();
// The same house as an uploaded scan instead of drawn walls: outer walls and partitions as thin lines on a tinted sheet.
const scanSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="780"><rect width="1000" height="780" fill="#f4efe4"/><g fill="none" stroke="#333" stroke-width="6"><rect x="50" y="40" width="900" height="700"/><path d="M460 40V740M600 40V740M460 420H950"/></g></svg>';
const imageSource = {
  ...source,
  walls: [],
  openings: [],
  background: { kind: 'image' as const, src: `data:image/svg+xml;base64,${Buffer.from(scanSvg).toString('base64')}`, naturalWidth: 1000, naturalHeight: 780, x: -500, y: -400, mmPerPixel: 10 },
};

for (const variant of variants) {
  const sheet = renderDrawingSheet(variant.image ? imageSource : source, variant.options, sampleTranslator(variant.language));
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

// Axonometric and perspective views of the sample building's walls.
const { boxes: walls } = wallBoxes(source.walls, source.openings, { wallHeightMm: 2600 });
const slab = floorSlab(walls, 200);
const scene = slab ? [slab, ...walls] : walls;
const cut = cutaway(scene, { origin: { x: 4500, y: 3500 }, toward: { x: 1, y: 1 }, heightMm: 1200, stepMm: 400, runMm: 1500, minHeightMm: 300 });
const camera = perspectiveCamera({ position: { x: 15500, y: 14500, z: 8500 }, target: { x: 4500, y: 3500, z: 1000 }, focalLengthMm: 40 });
const views = [
  { name: 'axo-iso', svg: renderAxoSvg(scene, isometric, { theme: createTheme(false), scale: 100 }) },
  { name: 'axo-iso-cutaway-color', svg: renderAxoSvg(cut, isometric, { theme: createTheme(true), scale: 100 }) },
  { name: 'axo-perspective', svg: renderAxoSvg(scene, camera, { theme: createTheme(false), scale: 100, view: camera.frame }) },
  { name: 'axo-perspective-cutaway', svg: renderAxoSvg(cut, camera, { theme: createTheme(true), scale: 100, view: camera.frame }) },
];
for (const view of views) {
  const size = /width="([\d.]+)mm" height="([\d.]+)mm"/.exec(view.svg);
  const width = Math.round(Number(size?.[1]) * PX_PER_PAPER_MM);
  const height = Math.round(Number(size?.[2]) * PX_PER_PAPER_MM);
  const htmlPath = join(outDir, `${view.name}.html`);
  const pngPath = join(outDir, `${view.name}.png`);
  writeFileSync(join(outDir, `${view.name}.svg`), view.svg);
  writeFileSync(htmlPath, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff}svg{display:block;width:${width}px;height:${height}px}</style>${view.svg}`);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${width},${height}`, `--screenshot=${pngPath}`, pathToFileURL(htmlPath).href], { stdio: 'ignore' });
  console.log(`${view.name}: ${width}×${height}px → ${pngPath}`);
}
