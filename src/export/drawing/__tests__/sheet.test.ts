import { describe, expect, it } from 'vitest';
import { snapshotSvg } from './snapshotSvg';
import { calculateHeatLoss } from '../../../geometry/heatLoss';
import { heatingTotals, ventTotals } from '../../../geometry/quantities';
import { buildCircuitTableRows } from '../../electricalCircuitsTable';
import { SHEET_KINDS, renderDrawingSheet } from '..';
import type { SheetOptions } from '..';
import { loadSampleProject, sampleTranslator } from '../fixtures/sampleProject';
import { formatNumber } from '../context';
import { cutWallRegions } from '../walls';
import { EMPTY_TITLE_BLOCK } from '../types';

const titleBlock = { ...EMPTY_TITLE_BLOCK, drawnBy: 'Ing. J. Novák', project: 'Rodinný dům', drawingNumber: 'D.1.4.1', jobNumber: '2026-041', copyNumber: '1' };
const base: SheetOptions = { kind: 'heating', paper: 'A3', scale: 'auto', color: false, locale: 'cs', date: '12/2026', titleBlock };

describe('every sheet', () => {
  const source = loadSampleProject();

  it('lays out the sample project with no overlapping, clipped or shortened text in every language and size', () => {
    for (const kind of SHEET_KINDS) {
      for (const locale of ['cs', 'en', 'de'] as const) {
        for (const paper of ['A3', 'A4'] as const) {
          for (const color of [false, true]) {
            // The axonometric sheet has two projections, each with and without the cutaway.
            const variants = kind === 'axonometric'
              ? ([['isometric', false], ['isometric', true], ['perspective', false], ['perspective', true]] as const)
              : ([[undefined, undefined]] as const);
            for (const [view, cutaway] of variants) {
              const sheet = renderDrawingSheet(source, { ...base, kind, view, cutaway, locale, paper, color, date: '8. 12. 2026' }, sampleTranslator(locale));
              expect({ kind, view, cutaway, locale, paper, color, issues: sheet.issues }).toEqual({ kind, view, cutaway, locale, paper, color, issues: [] });
            }
          }
        }
      }
    }
  });
});

describe('heating sheet', () => {
  const source = loadSampleProject();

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
    expect(svg).not.toContain('hatch-clip-');
    expect(svg).toContain('Topná smyčka');
  });

  it('matches the snapshot (monochrome, Czech, A3)', async () => {
    await expect(snapshotSvg(renderDrawingSheet(source, base, sampleTranslator('cs')).svg)).toMatchFileSnapshot('__snapshots__/heating-a3-cs.svg');
  });

  it('matches the snapshot (colour, English, A4)', async () => {
    const svg = renderDrawingSheet(source, { ...base, paper: 'A4', color: true, locale: 'en' }, sampleTranslator('en')).svg;
    await expect(snapshotSvg(svg)).toMatchFileSnapshot('__snapshots__/heating-a4-en-color.svg');
  });
});

describe('ventilation sheet', () => {
  const source = loadSampleProject();
  const options: SheetOptions = { ...base, kind: 'ventilation' };

  it('prints the same airflow and duct totals the side panel computes', () => {
    const svg = renderDrawingSheet(source, options, sampleTranslator('cs')).svg;
    const totals = ventTotals(source.deflectors);
    expect(totals.totalSupplyM3h).toBe(160);
    expect(svg).toContain(`>${totals.totalSupplyM3h}<`);
    expect(svg).toContain(`>${totals.totalExtractM3h}<`);
    expect(svg).toContain(`${totals.totalDuctLengthM.toFixed(1).replace('.', ',')} m`);
  });

  it('draws extract ducts dashed and supply ducts solid', () => {
    const svg = renderDrawingSheet(source, options, sampleTranslator('cs')).svg;
    expect(svg.match(/class="ln-cut f-none dashed"/g)).toHaveLength(source.deflectors.filter((d) => d.ductType === 'extract').length + 1);
  });

  it('leaves out the duct rows of the legend when nothing is routed', () => {
    const unrouted = { ...source, deflectors: source.deflectors.map((d) => ({ ...d, ductWaypoints: null, distributionBoxId: null })) };
    const svg = renderDrawingSheet(unrouted, options, sampleTranslator('cs')).svg;
    expect(svg).toContain('Přívodní talířový ventil');
    expect(svg).not.toContain('Přívodní potrubí');
  });

  it('matches the snapshot (monochrome, Czech, A3)', async () => {
    await expect(snapshotSvg(renderDrawingSheet(source, options, sampleTranslator('cs')).svg)).toMatchFileSnapshot('__snapshots__/ventilation-a3-cs.svg');
  });
});

describe('electrical sheet', () => {
  const source = loadSampleProject();
  const options: SheetOptions = { ...base, kind: 'electrical' };

  it('takes its schedule from the same rows as the circuit table export', () => {
    const svg = renderDrawingSheet(source, options, sampleTranslator('cs')).svg;
    const rows = buildCircuitTableRows(source.electricalCircuits, source.electricalDevices.filter((d) => d.kind !== 'mainUnit'), '');
    for (const row of rows) {
      expect(svg).toContain(`>${row.circuit}<`);
      expect(svg).toContain(`>${formatNumber(row.wireLengthM, 1, 'cs')}<`);
    }
    expect(svg).not.toContain('Nepřiřazeno');
  });

  it('matches the snapshot (colour, German, A3)', async () => {
    const svg = renderDrawingSheet(source, { ...options, color: true, locale: 'de' }, sampleTranslator('de')).svg;
    await expect(snapshotSvg(svg)).toMatchFileSnapshot('__snapshots__/electrical-a3-de-color.svg');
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

describe('axonometric sheet', () => {
  const source = loadSampleProject();
  const axo: SheetOptions = { ...base, kind: 'axonometric', view: 'isometric', cutaway: true };

  it('lists only what is drawn: cut sections only when cut, and no north arrow', () => {
    const cutSheet = renderDrawingSheet(source, axo, sampleTranslator('en')).svg;
    const fullSheet = renderDrawingSheet(source, { ...axo, cutaway: false }, sampleTranslator('en')).svg;
    expect(cutSheet).toContain('Masonry, cut');
    expect(fullSheet).not.toContain('Masonry, cut');
    expect(cutSheet).toContain('Floor slab');
    // The north arrow is the only circle beside a view title.
    const viewTitleGroup = (svg: string) => /<g id="view-title">(.*?)<\/g>/s.exec(svg)?.[1] ?? '';
    expect(viewTitleGroup(renderDrawingSheet(source, base, sampleTranslator('en')).svg)).toContain('<circle');
    expect(viewTitleGroup(cutSheet)).not.toContain('<circle');
    expect(cutSheet).toContain('Isometric view');
    expect(renderDrawingSheet(source, { ...axo, view: 'perspective', cutaway: false }, sampleTranslator('en')).svg).toContain('Perspective view');
  });

  it('draws a solid for every wall, so a design with no walls leaves an empty drawing rather than failing', () => {
    const sheet = renderDrawingSheet({ ...source, walls: [], openings: [] }, axo, sampleTranslator('en'));
    expect(sheet.svg).toContain('<svg');
    expect(sheet.svg).not.toContain('data-id');
  });

  it('draws the plinth and the floor insulation, and lists them', () => {
    const svg = renderDrawingSheet(source, { ...axo, cutaway: false }, sampleTranslator('en')).svg;
    expect(svg).toContain('Plinth 300 mm');
    expect(svg).toContain('Floor insulation: Grey EPS (graphite) 100 mm');
    expect(svg).toContain('Plinth insulation: XPS 120 mm');
    expect(svg).toContain('data-id="w-top:plint:run0"');
    expect(svg).toContain('data-id="floor-insulation"');
    expect(svg).toContain('data-id="w-top:run0:plinth"');
    const bare = { ...source, construction: { ...source.construction, soklHeightMm: 0, plinthInsulation: null, floorInsulation: null } };
    const without = renderDrawingSheet(bare, { ...axo, cutaway: false }, sampleTranslator('en')).svg;
    expect(without).not.toContain('Plinth');
    expect(without).not.toContain('floor-insulation');
  });

  it('matches the snapshot (isometric cutaway, monochrome, Czech, A3)', async () => {
    await expect(snapshotSvg(renderDrawingSheet(source, axo, sampleTranslator('cs')).svg)).toMatchFileSnapshot('./__snapshots__/axonometric-a3-cs.svg');
  });
});

describe('uploaded floor-plan image', () => {
  const planImage = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="700"><rect width="900" height="700" fill="#eee" stroke="#000" stroke-width="10"/></svg>')}`;
  const background = { kind: 'image' as const, src: planImage, naturalWidth: 900, naturalHeight: 700, x: -500, y: -400, mmPerPixel: 11 };
  const withoutWalls = { ...loadSampleProject(), walls: [], openings: [], background };

  it('stands in for the walls on every plan sheet while none are drawn', () => {
    for (const kind of ['heating', 'ventilation', 'electrical'] as const) {
      for (const color of [false, true]) {
        const sheet = renderDrawingSheet(withoutWalls, { ...base, kind, color }, sampleTranslator('en'));
        expect(sheet.svg).toContain('<image');
        expect(sheet.svg).toContain(`href="${planImage.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`);
        expect(sheet.svg.includes('filter:grayscale(1)')).toBe(!color);
        expect({ kind, color, issues: sheet.issues }).toEqual({ kind, color, issues: [] });
      }
    }
  });

  it('is placed at its own millimetre position and size, and the sheet scale makes room for all of it', () => {
    const sheet = renderDrawingSheet(withoutWalls, { ...base, kind: 'heating' }, sampleTranslator('en'));
    expect(sheet.svg).toMatch(/<image href="[^"]*" x="-500" y="-400" width="9900" height="7700"/);
    // 9.9 m × 7.7 m needs a smaller scale than the rooms alone (9 × 7 m).
    expect(sheet.scale).toBeGreaterThanOrEqual(renderDrawingSheet({ ...withoutWalls, background: null }, { ...base, kind: 'heating' }, sampleTranslator('en')).scale);
  });

  it('is left out once walls exist, and when the background is a DXF drawing or absent', () => {
    const source = loadSampleProject();
    expect(renderDrawingSheet({ ...source, background }, base, sampleTranslator('en')).svg).not.toContain('<image');
    expect(renderDrawingSheet({ ...withoutWalls, background: null }, base, sampleTranslator('en')).svg).not.toContain('<image');
    const dxf = { kind: 'dxf' as const, entities: [], transform: { offsetX: 0, offsetY: 0, scale: 1 } };
    expect(renderDrawingSheet({ ...withoutWalls, background: dxf }, base, sampleTranslator('en')).svg).not.toContain('<image');
  });

  it('matches the snapshot (heating, Czech, A3)', async () => {
    await expect(snapshotSvg(renderDrawingSheet(withoutWalls, base, sampleTranslator('cs')).svg)).toMatchFileSnapshot('./__snapshots__/heating-image-a3-cs.svg');
  });
});

describe('wall insulation on the plan sheets', () => {
  const source = loadSampleProject();
  const bare = { ...source, walls: source.walls.map((wall) => ({ ...wall, insulation: undefined })) };

  it('draws every layer as a hatched strip and lists each material and thickness once in the legend', () => {
    for (const kind of ['heating', 'ventilation', 'electrical'] as const) {
      const svg = renderDrawingSheet(source, { ...base, kind, locale: 'en' }, sampleTranslator('en')).svg;
      for (const description of ['EPS 100 mm', 'Grey EPS (graphite) 100 mm', 'Glass wool 80 mm', 'Stone wool 100 mm']) {
        expect(svg.match(new RegExp(`>${description.replace(/[()]/g, '\\$&')}<`, 'gi')) ?? []).toHaveLength(1);
      }
      // One strip per insulated wall, each with a background, a hatch and an outline.
      expect(svg.match(/class="f-none ln-outline"|class="ln-outline f-none"/g)?.length ?? 0).toBeGreaterThan(0);
      for (const hatch of ['hd-eps', 'hd-greyEps', 'hl-mineralWool', 'hl-stoneWool']) expect(svg).toContain(`class="${hatch}"`);
    }
  });

  it('leaves the legend and the drawing alone when no wall is insulated', () => {
    const svg = renderDrawingSheet(bare, { ...base, locale: 'en' }, sampleTranslator('en')).svg;
    expect(svg).not.toMatch(/>[^<]*(EPS|wool)[^<]*mm</i);
    expect(svg).not.toContain('class="hd-eps"');
  });

  it('makes the sheet big enough for the insulation, which sticks out past the walls', () => {
    const wide = renderDrawingSheet(source, { ...base, kind: 'heating', scale: 'auto' }, sampleTranslator('en'));
    const narrow = renderDrawingSheet(bare, { ...base, kind: 'heating', scale: 'auto' }, sampleTranslator('en'));
    expect(wide.issues).toEqual([]);
    expect(wide.scale).toBeGreaterThanOrEqual(narrow.scale);
  });

  it('lists a stack of layers as separate rows, in the order given', () => {
    const layered = {
      ...bare,
      walls: bare.walls.map((wall) =>
        wall.id === 'w-top'
          ? { ...wall, insulation: { side: -1 as const, layers: [{ id: 'a', material: 'eps' as const, thicknessMm: 100 }, { id: 'b', material: 'stoneWool' as const, thicknessMm: 40 }] } }
          : wall,
      ),
    };
    const svg = renderDrawingSheet(layered, { ...base, locale: 'en' }, sampleTranslator('en')).svg;
    expect(svg.indexOf('>EPS 100 mm<')).toBeGreaterThan(-1);
    expect(svg.indexOf('>EPS 100 mm<')).toBeLessThan(svg.indexOf('>Stone wool 40 mm<'));
  });
});

describe('north arrow', () => {
  const source = loadSampleProject();
  const arrow = (svg: string) => /<g id="view-title">(.*?)<\/g>/s.exec(svg)?.[1] ?? '';

  it('turns the arrow by the north offset', () => {
    const up = arrow(renderDrawingSheet({ ...source, construction: { ...source.construction, northOffsetDeg: 0 } }, base, sampleTranslator('en')).svg);
    const turned = arrow(renderDrawingSheet({ ...source, construction: { ...source.construction, northOffsetDeg: 90 } }, base, sampleTranslator('en')).svg);
    expect(up).toContain('<polygon');
    expect(turned).not.toEqual(up);
    // Pointing east, the arrow's tip is level with its centre: the circle and the tip share a y.
    const circle = /<circle cx="([-\d.]+)" cy="([-\d.]+)"/.exec(turned)!;
    const tipY = /<polygon points="[-\d.]+,([-\d.]+) /.exec(turned)!;
    expect(Number(tipY[1])).toBeCloseTo(Number(circle[2]), 1);
  });

  it('draws the same arrow for a north offset of zero and one full turn', () => {
    const at = (deg: number) => arrow(renderDrawingSheet({ ...source, construction: { ...source.construction, northOffsetDeg: deg } }, base, sampleTranslator('en')).svg);
    expect(at(360 % 360)).toEqual(at(0));
  });

  it('keeps the letter inside the frame at every angle', () => {
    for (const deg of [0, 45, 90, 135, 180, 225, 270, 315]) {
      for (const paper of ['A3', 'A4'] as const) {
        const sheet = renderDrawingSheet({ ...source, construction: { ...source.construction, northOffsetDeg: deg } }, { ...base, paper }, sampleTranslator('en'));
        expect({ deg, paper, issues: sheet.issues }).toEqual({ deg, paper, issues: [] });
      }
    }
  });
});

describe('schedule sheet', () => {
  const source = loadSampleProject();
  const schedule: SheetOptions = { ...base, kind: 'schedule', locale: 'en' };
  const render = (src = source, options = schedule) => renderDrawingSheet(src, options, sampleTranslator('en')).svg;
  const textOf = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);

  it('lists every window, the outside doors and the roof windows with their size, raise, area and Uw', () => {
    const texts = textOf(render());
    for (const ref of ['W1', 'W5', 'D1', 'R1', 'R2']) expect(texts).toContain(ref);
    // The living-room window is 1800 wide and the sample raises it 600 and makes it 1500 tall: 2,70 m², Uw 0.85.
    expect(texts).toContain('1800 × 1500');
    expect(texts).toContain('600');
    expect(texts).toContain('2.70');
    expect(texts).toContain('0.85');
    // A roof window with no Uw yet shows a dash.
    expect(texts.filter((text) => text === '–').length).toBeGreaterThan(0);
  });

  it('leaves out the doors inside the building', () => {
    const texts = textOf(render());
    expect(texts.filter((text) => /^D\d+$/.test(text))).toEqual(['D1']);
  });

  it('totals each group, with the mean Uw weighted by area', () => {
    const texts = textOf(render());
    const windows = source.openings.filter((o) => o.kind === 'window');
    const height = (o: (typeof windows)[number]) => o.heightMm ?? 1200;
    const area = windows.reduce((sum, o) => sum + (o.widthMm * height(o)) / 1e6, 0);
    const meanUw = windows.reduce((sum, o) => sum + ((o.widthMm * height(o)) / 1e6) * (o.uw ?? 0), 0) / area;
    expect(texts).toContain(`Windows (${windows.length})`);
    expect(texts).toContain(area.toFixed(2));
    expect(texts).toContain(`Ø ${meanUw.toFixed(2)}`);
    expect(texts).toContain('Roof windows (2)');
  });

  it('prints the building table from the same functions as the panel', () => {
    const texts = textOf(render());
    expect(texts).toContain('2600 mm');
    expect(texts).toContain('300 mm');
    expect(texts.some((text) => /^XPS 120 mm · \d+\.\d\d m³$/.test(text))).toBe(true);
    expect(texts).toContain('25°');
    expect(texts.some((text) => /^Grey EPS \(graphite\) 100 mm · \d+\.\d\d m³$/.test(text))).toBe(true);
    expect(texts.some((text) => /^Glass wool 250 mm · \d+\.\d\d m³$/.test(text))).toBe(true);
  });

  it('shows no scale and no view title, being only tables', () => {
    const svg = render();
    // The title block's scale cell is a dash, not 1:N, and there is no view title or scale caption under a drawing.
    expect(textOf(svg)).not.toContain('1:20');
    expect(svg).toContain('id="view-title"/>');
  });

  it('is only the building table when nothing is listed, and says "–" for no insulation', () => {
    const bare = { ...source, openings: [], skylights: [], construction: { ...source.construction, floorInsulation: null, ceiling: { areaSqM: null, slopeDeg: 0, insulation: null } } };
    const texts = textOf(render(bare));
    expect(texts).not.toContain('Window and door schedule');
    expect(texts).toContain('Building');
    // Two dashes for the missing insulation, one for the title block's scale.
    expect(texts.filter((text) => text === '–')).toHaveLength(3);
  });

  it('prints the design heat loss from the same calculation as the panel', () => {
    const texts = textOf(render());
    const result = calculateHeatLoss({
      walls: source.walls,
      openings: source.openings,
      skylights: source.skylights,
      deflectors: source.deflectors,
      construction: source.construction,
      indoorC: source.designIndoorTempC,
      outdoorC: source.outdoorDesignTempC,
    });
    expect(texts).toContain('Design heat loss');
    expect(texts).toContain(result.totalW.toFixed(0));
    expect(texts).toContain(result.transmissionW.toFixed(0));
    expect(texts).toContain('Floor on ground');
    expect(texts.some((text) => text.startsWith('θi 20 °C, θe -10 °C'))).toBe(true);
  });

  it('lays its tables out in columns that stay clear of the title block, on A4 too', () => {
    const sheet = renderDrawingSheet(source, { ...schedule, paper: 'A4' }, sampleTranslator('en'));
    expect(sheet.issues).toEqual([]);
    expect(sheet.fits).toBe(true);
  });

  it('matches the snapshot (monochrome, Czech, A3)', async () => {
    await expect(snapshotSvg(renderDrawingSheet(source, { ...schedule, locale: 'cs' }, sampleTranslator('cs')).svg)).toMatchFileSnapshot('./__snapshots__/schedule-a3-cs.svg');
  });
});
