import { describe, expect, it } from 'vitest';
import { MASONRY_MATERIALS } from '../types';
import { MASONRY, wallLambda } from './masonry';

describe('masonry materials', () => {
  it('have a believable λ for every entry, and a width for blocks named by it', () => {
    for (const material of MASONRY_MATERIALS) {
      expect(MASONRY[material].lambda).toBeGreaterThan(0.05);
      expect(MASONRY[material].lambda).toBeLessThan(2.5);
    }
    expect(MASONRY.porotherm30.thicknessMm).toBe(300);
    expect(MASONRY.heluzFamily38.thicknessMm).toBe(380);
    expect(MASONRY.concrete.thicknessMm).toBeUndefined();
  });

  it('give a wall its own λ first, then its material\'s, then the project default', () => {
    expect(wallLambda({ material: 'porotherm30', lambda: 0.12 }, 0.5)).toBe(0.12);
    expect(wallLambda({ material: 'porotherm30' }, 0.5)).toBe(MASONRY.porotherm30.lambda);
    expect(wallLambda({}, 0.5)).toBe(0.5);
    // A nonsense own λ is ignored.
    expect(wallLambda({ material: 'concrete', lambda: -1 }, 0.5)).toBe(MASONRY.concrete.lambda);
  });
});
