import { describe, expect, it } from 'vitest';
import { formatGridSpacing, gridSpacingForZoom } from './grid';

describe('grid spacing', () => {
  it('gets finer as the view zooms in, never closer than a readable gap', () => {
    expect(gridSpacingForZoom(1)).toEqual({ minorMm: 50, majorMm: 500 });
    expect(gridSpacingForZoom(0.15)).toEqual({ minorMm: 100, majorMm: 1000 });
    expect(gridSpacingForZoom(0.1)).toEqual({ minorMm: 500, majorMm: 5000 });
    expect(gridSpacingForZoom(0.01)).toEqual({ minorMm: 5000, majorMm: 50000 });
    // Zoomed out past every spacing: the coarsest is still used.
    expect(gridSpacingForZoom(0.0001).minorMm).toBe(5000);
  });

  it('reads as people say it', () => {
    expect(formatGridSpacing(100)).toBe('100 mm');
    expect(formatGridSpacing(1000)).toBe('1 m');
    expect(formatGridSpacing(5000)).toBe('5 m');
  });
});
