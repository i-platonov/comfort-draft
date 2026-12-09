import { describe, expect, it } from 'vitest';
import { MATERIALS, hatchRegion, materialBackground, timberLengthwise, timberSection } from '../hatches';
import { createTheme, styleSheet } from '../theme';

const square = [[{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 300 }, { x: 0, y: 300 }]];
const drawn = (svg: string, cls: string) => /<path d="([^"]*)" class="/.test(svg) ? [...svg.matchAll(new RegExp(`<path d="([^"]*)" class="${cls}"`, 'g'))].map((m) => m[1]).join('') : '';

describe('hatching a shape', () => {
  it('is plain vector geometry for every material: no pattern, no image', () => {
    for (const material of MATERIALS) {
      const svg = hatchRegion(square, material, 50);
      expect(svg).toMatch(/<path d="[^"]+" class="h[ld]-/);
      expect(svg).not.toMatch(/<pattern|<image|<use/);
    }
  });

  it('draws lines stroked and dots filled, each in the class the stylesheet styles', () => {
    expect(hatchRegion(square, 'eps', 50)).toContain('class="hd-eps"');
    expect(hatchRegion(square, 'eps', 50)).not.toContain('class="hl-eps"');
    expect(hatchRegion(square, 'stoneWool', 50)).toContain('class="hl-stoneWool"');
    expect(hatchRegion(square, 'concrete', 50)).toMatch(/class="hl-concrete".*class="hd-concrete"/);
    // Loops are strokes: they have no fill of their own.
    expect(hatchRegion(square, 'mineralWool', 50)).toContain('class="hl-mineralWool"');
  });

  it('clips the hatching to the shape', () => {
    const svg = hatchRegion(square, 'masonry', 50);
    expect(svg).toMatch(/<clipPath id="hatch-clip-[a-z0-9]+"><path d="M0 0L600 0L600 300L0 300Z" clip-rule="evenodd"\/><\/clipPath>/);
    expect(svg).toMatch(/<g clip-path="url\(#hatch-clip-[a-z0-9]+\)">/);
  });

  it('cuts holes out of the clip with the even-odd rule', () => {
    const withHole = [...square, [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }, { x: 100, y: 200 }]];
    const svg = hatchRegion(withHole, 'masonry', 50);
    expect(svg).toContain('M100 100L200 100L200 200L100 200Z');
    expect(svg).toContain('clip-rule="evenodd"');
  });

  it('sizes the tile in paper mm times the scale, so hatching prints equally dense at any scale', () => {
    // One masonry chevron is 2.4 mm wide, 1.2 mm tall on paper: 120 × 60 units at 1:50.
    const chevrons = (scale: number) => (drawn(hatchRegion(square, 'masonry', scale), 'hl-masonry').match(/M/g) ?? []).length;
    expect(chevrons(100)).toBeLessThan(chevrons(50) * 0.4);
    expect(chevrons(25)).toBeGreaterThan(chevrons(50) * 2.5);
    // 600 × 300 at 1:50 spans columns 0–5 and rows 0–5; the margin adds one more all round.
    expect(chevrons(50)).toBe(8 * 8);
  });

  it('keeps tiles on the sheet\'s own grid, so neighbouring shapes\' hatching lines up', () => {
    const shifted = [[{ x: 130, y: 70 }, { x: 400, y: 70 }, { x: 400, y: 200 }, { x: 130, y: 200 }]];
    const starts = [...drawn(hatchRegion(shifted, 'masonry', 50), 'hl-masonry').matchAll(/M(-?\d+) (-?\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    // Every chevron starts at a multiple of the 120-wide tile, on a row base that is a multiple of 60 plus the 60-tall chevron.
    for (const [x, y] of starts) {
      expect(x % 120).toBe(0);
      expect((y - 60) % 60).toBe(0);
    }
  });

  it('gives the same shape the same clip id, and different shapes different ones', () => {
    const id = (rings: typeof square) => /hatch-clip-[a-z0-9]+/.exec(hatchRegion(rings, 'masonry', 50))?.[0];
    expect(id(square)).toBe(id(JSON.parse(JSON.stringify(square))));
    expect(id(square)).not.toBe(id([[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]]));
  });

  it('draws nothing for a shape with no area', () => {
    expect(hatchRegion([[{ x: 0, y: 0 }, { x: 1, y: 1 }]], 'masonry', 50)).toBe('');
  });
});

describe('material colours', () => {
  it('give each material a background fill class, coloured only on a colour sheet', () => {
    expect(materialBackground('concrete')).toBe('b-concrete');
    expect(styleSheet(createTheme(true), 50)).toMatch(/\.fb-masonry\{fill:#e8c4a0\}/);
    expect(styleSheet(createTheme(false), 50)).toMatch(/\.fb-masonry\{fill:#ffffff\}/);
  });

  it('no longer point any fill at a pattern', () => {
    expect(styleSheet(createTheme(false), 50)).not.toContain('url(#hatch');
  });
});

describe('timber', () => {
  it('draws a member in section as its outline crossed by both diagonals, as real lines', () => {
    const svg = timberSection({ x: 0, y: 0, w: 60, h: 160 });
    expect(svg.match(/<line/g)).toHaveLength(2);
    expect(svg).toContain('x1="0" y1="0" x2="60" y2="160"');
    expect(svg).toContain('x1="60" y1="0" x2="0" y2="160"');
  });

  it('draws a member cut lengthwise as its outline only', () => {
    expect(timberLengthwise({ x: 0, y: 0, w: 2000, h: 60 })).not.toContain('<line');
  });
});
