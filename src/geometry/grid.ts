/** Grid spacings to choose from, mm: the minor lines; every tenth one is a major line. */
const MINOR_SPACINGS_MM = [50, 100, 500, 1000, 5000] as const;
/** The minor lines are never drawn closer together than this on screen, or they turn into a grey wash. */
const MIN_MINOR_GAP_PX = 12;

export interface GridSpacing {
  minorMm: number;
  majorMm: number;
}

/** The finest grid that still reads at this zoom: denser when zoomed in, coarser when zoomed out. */
export function gridSpacingForZoom(pxPerMm: number): GridSpacing {
  const minorMm = MINOR_SPACINGS_MM.find((spacing) => spacing * pxPerMm >= MIN_MINOR_GAP_PX) ?? MINOR_SPACINGS_MM[MINOR_SPACINGS_MM.length - 1];
  return { minorMm, majorMm: minorMm * 10 };
}

/** "100 mm", "1 m", "5 m": a spacing as people say it. */
export function formatGridSpacing(mm: number): string {
  return mm >= 1000 ? `${mm / 1000} m` : `${mm} mm`;
}
