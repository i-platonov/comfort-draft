/**
 * Render the landing page's hero: the generated sample house as an axonometric drawing, from
 * the app's own drawing code, so the picture is real output rather than an illustration.
 *
 *   npx vite-node scripts/render-hero.ts
 *
 * Writes public/hero-house.svg, the file the landing page shows.
 */
import { writeFileSync } from 'node:fs';

// The store persists to localStorage; outside a browser, an in-memory one does.
const memory = new Map<string, string>();
(globalThis as { localStorage?: Storage }).localStorage ??= {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => void memory.set(key, value),
  removeItem: (key: string) => void memory.delete(key),
  clear: () => memory.clear(),
  key: (index: number) => [...memory.keys()][index] ?? null,
  get length() {
    return memory.size;
  },
} as Storage;

import { createUfhStore } from '../src/state/store';
import { generateSampleProject } from '../src/state/sampleProject';
import { cutaway, floorSlab, isometric, renderAxoSvg, wallBoxes } from '../src/export/drawing/axo';
import { createTheme } from '../src/export/drawing/theme';

const store = createUfhStore();
generateSampleProject(store);
const { walls, openings, construction } = store.getState();
const { boxes } = wallBoxes(walls, openings, { wallHeightMm: construction.wallHeightMm });
const slab = floorSlab(boxes, 200);
const scene = slab ? [slab, ...boxes] : boxes;
const cut = cutaway(scene, { origin: { x: 6000, y: 4500 }, toward: { x: 1, y: 1 }, heightMm: 1500, stepMm: 450, runMm: 2000, minHeightMm: 400 });
const drawing = renderAxoSvg(cut, isometric, { theme: createTheme(false), scale: 100 });
// Restyled for the page: no paper behind it (the page's own tint shows through), soft slate
// lines instead of black, and a size the page sets rather than paper millimetres.
const svg = drawing
  .replace(/<rect [^>]*fill="#ffffff"\/>/, '')
  .replace(/#000000/g, '#7c8399')
  .replace(/ width="[\d.]+mm" height="[\d.]+mm"/, '')
  .replace('<svg ', '<svg role="img" aria-label="Axonometric drawing of a single-storey house designed in Comfort Draft" ');
writeFileSync(process.argv[2] ?? 'public/hero-house.svg', svg);
console.log(svg.length, 'bytes');
