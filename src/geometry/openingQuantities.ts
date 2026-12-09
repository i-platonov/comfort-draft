import { isValidUw } from '../state/store';

export interface GlazingSummary {
  count: number;
  /** Total area of the openings, m². */
  areaM2: number;
  /** Area-weighted mean Uw of those that have one, W/(m²·K); null if none do. */
  meanUw: number | null;
  /** How many have no Uw yet. */
  withoutUw: number;
}

/** Totals for a group of windows, doors or roof windows, from their sizes in mm and their Uw. */
export function summarizeOpenings(items: ReadonlyArray<{ widthMm: number; heightMm: number; uw?: number }>): GlazingSummary {
  let area = 0;
  let ratedArea = 0;
  let weighted = 0;
  let withoutUw = 0;
  for (const item of items) {
    const itemArea = (item.widthMm * item.heightMm) / 1e6;
    area += itemArea;
    if (isValidUw(item.uw)) {
      ratedArea += itemArea;
      weighted += itemArea * item.uw;
    } else {
      withoutUw += 1;
    }
  }
  return { count: items.length, areaM2: area, meanUw: ratedArea > 0 ? weighted / ratedArea : null, withoutUw };
}
