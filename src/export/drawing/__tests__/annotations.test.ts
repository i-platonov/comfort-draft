import { describe, expect, it } from 'vitest';
import { decimalSeparatorFor, formatLevel, layoutCallouts, levelMarker } from '../annotations';
import { DrawContext } from '../context';
import { createTheme } from '../theme';

const ctx = () => new DrawContext(50, createTheme(false), (key) => key, 'cs');

describe('level marker format', () => {
  it('writes the zero level as ±0,000', () => {
    expect(formatLevel(0)).toBe('±0,000');
  });

  it('signs every other level and gives metres to three decimals with a decimal comma', () => {
    expect(formatLevel(200)).toBe('+0,200');
    expect(formatLevel(-20)).toBe('-0,020');
    expect(formatLevel(2850)).toBe('+2,850');
    expect(formatLevel(-1234.6)).toBe('-1,235');
  });

  it('uses the separator it is given', () => {
    expect(formatLevel(200, '.')).toBe('+0.200');
  });

  it('picks the separator from the locale', () => {
    expect(decimalSeparatorFor('cs')).toBe(',');
    expect(decimalSeparatorFor('de')).toBe(',');
    expect(decimalSeparatorFor('en')).toBe('.');
  });

  it('draws the marker with the formatted level', () => {
    expect(levelMarker(ctx(), { x: 0, y: 0 }, 200).svg).toContain('+0,200');
  });
});

describe('callout layout', () => {
  const column = { elbowX: 10_000, circleX: 10_500, minY: 0, maxY: 8_000 };

  it('orders circles the same way as their targets, top to bottom, so leaders cannot cross', () => {
    const placed = layoutCallouts(ctx(), [
      { label: '3', point: { x: 2000, y: 5000 } },
      { label: '1', point: { x: 9000, y: 1000 } },
      { label: '2', point: { x: 500, y: 1010 + 200 } },
    ], column);
    expect(placed.map((callout) => callout.label)).toEqual(['1', '2', '3']);
    for (let i = 1; i < placed.length; i++) expect(placed[i].slotY).toBeGreaterThan(placed[i - 1].slotY);
  });

  it('spreads crowded circles to at least one pitch apart and keeps them in the column', () => {
    const pitch = ctx().p(6.5);
    const targets = [7900, 7950, 7990].map((y, index) => ({ label: String(index + 1), point: { x: 100, y } }));
    const placed = layoutCallouts(ctx(), targets, column);
    for (let i = 1; i < placed.length; i++) expect(placed[i].slotY - placed[i - 1].slotY).toBeGreaterThanOrEqual(pitch - 1e-6);
    expect(placed[placed.length - 1].slotY).toBeLessThanOrEqual(column.maxY);
  });

  it('reports targets at the same height, whose level leader runs would lie on top of each other', () => {
    const context = ctx();
    layoutCallouts(context, [
      { label: '1', point: { x: 100, y: 500 } },
      { label: '2', point: { x: 900, y: 500 } },
    ], column);
    expect(context.issues.join()).toMatch(/same height/);
  });
});
