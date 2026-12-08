import { describe, expect, it } from 'vitest';
import { MATERIALS, hatchDefs, hatchId, hatchPattern, materialFillClasses, timberLengthwise, timberSection } from '../hatches';
import { createTheme, styleSheet } from '../theme';

describe('hatch ids', () => {
  it('maps each material to its own pattern id', () => {
    expect(hatchId('masonry')).toBe('hatch-masonry');
    expect(hatchId('mineralWool')).toBe('hatch-mineralWool');
    expect(hatchId('eps')).toBe('hatch-eps');
    expect(hatchId('xps')).toBe('hatch-xps');
    expect(hatchId('concrete')).toBe('hatch-concrete');
    expect(hatchId('timber')).toBe('hatch-timber');
    expect(new Set(MATERIALS.map(hatchId)).size).toBe(MATERIALS.length);
  });

  it('defines a pattern under that id for every material', () => {
    for (const material of MATERIALS) expect(hatchPattern(material, 50)).toContain(`id="${hatchId(material)}"`);
  });

  it('sizes patterns in paper mm times the scale, so hatching prints equally dense at any scale', () => {
    expect(hatchPattern('eps', 50)).toContain('width="80"');
    expect(hatchPattern('eps', 100)).toContain('width="160"');
  });

  it('only defines the materials asked for, once each', () => {
    const defs = hatchDefs(['masonry', 'masonry', 'eps'], 50);
    expect(defs.match(/<pattern/g)).toHaveLength(2);
  });

  it('lets the stylesheet point each fill class at its pattern', () => {
    const css = styleSheet(createTheme(false), 50);
    const { background, hatch } = materialFillClasses('concrete');
    expect(css).toContain(`.f${hatch}{fill:url(#hatch-concrete)}`);
    expect(css).toContain(`.f${background}{fill:#ffffff}`);
  });

  it('keeps material colours only on a colour sheet', () => {
    expect(styleSheet(createTheme(true), 50)).toMatch(/\.fb-masonry\{fill:#e8c4a0\}/);
    expect(styleSheet(createTheme(false), 50)).toMatch(/\.fb-masonry\{fill:#ffffff\}/);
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
