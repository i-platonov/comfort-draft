import { describe, expect, it } from 'vitest';
import { heatingTotals } from '../../../geometry/quantities';
import { renderDrawingSheet } from '..';
import type { SheetOptions } from '..';
import { loadSampleProject, sampleTranslator } from '../fixtures/sampleProject';
import { cutWallRegions } from '../walls';
import { EMPTY_TITLE_BLOCK } from '../types';

const titleBlock = { ...EMPTY_TITLE_BLOCK, drawnBy: 'Ing. J. Novák', project: 'Rodinný dům', drawingNumber: 'D.1.4.1', jobNumber: '2026-041', copyNumber: '1' };
const base: SheetOptions = { kind: 'heating', paper: 'A3', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock };

describe('heating sheet', () => {
  const source = loadSampleProject();

  it('lays out the sample project with no overlapping, clipped or shortened text in every language and size', () => {
    for (const locale of ['cs', 'en', 'de'] as const) {
      for (const paper of ['A3', 'A4'] as const) {
        for (const color of [false, true]) {
          const sheet = renderDrawingSheet(source, { ...base, locale, paper, color, date: '8. 12. 2026' }, sampleTranslator(locale));
          expect({ locale, paper, color, issues: sheet.issues }).toEqual({ locale, paper, color, issues: [] });
        }
      }
    }
  });

  it('picks the largest standard scale that fits the paper', () => {
    expect(renderDrawingSheet(source, base, sampleTranslator('cs')).scale).toBe(50);
    expect(renderDrawingSheet(source, { ...base, paper: 'A4' }, sampleTranslator('cs')).scale).toBe(100);
  });

  it('applies the scale only at the outer svg: paper size in mm, viewBox in building mm', () => {
    const sheet = renderDrawingSheet(source, base, sampleTranslator('cs'));
    const viewBox = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(sheet.svg);
    expect(sheet.svg).toContain('width="420mm" height="297mm"');
    expect(Number(viewBox?.[3])).toBeCloseTo(420 * sheet.scale);
    expect(Number(viewBox?.[4])).toBeCloseTo(297 * sheet.scale);
  });

  it('reports content that does not fit a forced scale instead of silently clipping it', () => {
    const sheet = renderDrawingSheet(source, { ...base, paper: 'A4', scale: 20 }, sampleTranslator('cs'));
    expect(sheet.issues[0]).toMatch(/does not fit A4 at 1:20/);
  });

  it('prints the same totals the side panel computes', () => {
    const sheet = renderDrawingSheet(source, base, sampleTranslator('cs'));
    const totals = heatingTotals(source.zones, source, source.pipeOuterDiameterMm);
    expect(sheet.svg).toContain(`>${totals.totalPipeM.toFixed(1).replace('.', ',')}<`);
    expect(sheet.svg).toContain(`>${Math.round(totals.totalHeatW)}<`);
  });

  it('lists in the legend only what the sheet draws', () => {
    const svg = renderDrawingSheet({ ...source, walls: [], openings: [] }, base, sampleTranslator('cs')).svg;
    expect(svg).not.toContain('Zdivo v řezu');
    expect(svg).not.toContain('<pattern');
    expect(svg).toContain('Topná smyčka');
  });

  it('matches the snapshot (monochrome, Czech, A3)', async () => {
    await expect(renderDrawingSheet(source, base, sampleTranslator('cs')).svg).toMatchFileSnapshot('__snapshots__/heating-a3-cs.svg');
  });

  it('matches the snapshot (colour, English, A4)', async () => {
    const svg = renderDrawingSheet(source, { ...base, paper: 'A4', color: true, locale: 'en' }, sampleTranslator('en')).svg;
    await expect(svg).toMatchFileSnapshot('__snapshots__/heating-a4-en-color.svg');
  });
});

describe('cut walls', () => {
  it('merges walls meeting at a corner into one outline', () => {
    const regions = cutWallRegions(
      [
        { id: 'a', a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, thicknessMm: 300 },
        { id: 'b', a: { x: 0, y: 0 }, b: { x: 0, y: 3000 }, thicknessMm: 300 },
      ],
      [],
    );
    expect(regions).toHaveLength(1);
  });

  it('cuts an opening clean through the wall, leaving two pieces', () => {
    const regions = cutWallRegions(
      [{ id: 'a', a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, thicknessMm: 300 }],
      [{ id: 'o', kind: 'door', wallId: 'a', positionFraction: 0.5, widthMm: 900 }],
    );
    expect(regions).toHaveLength(2);
  });
});
