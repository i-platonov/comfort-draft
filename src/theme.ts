/**
 * The app's colours, drawn from Tailwind's default palette.
 *
 * The theme is light on purpose: a building plan — whether a DXF line drawing or a
 * scanned white sheet — is the thing the user is really looking at, and it reads far
 * better on a pale canvas than punched out of a dark one.
 *
 * CSS gets these as custom properties in `App.css`; the values here exist because Konva
 * paints to a canvas element and can't resolve `var(--…)`. The two must be kept in step
 * by hand, so both name their tokens the same way.
 */

/** The Tailwind swatches this app draws with. */
export const palette = {
  white: '#ffffff',
  slate50: '#f8fafc',
  slate100: '#f1f5f9',
  slate200: '#e2e8f0',
  slate300: '#cbd5e1',
  slate400: '#94a3b8',
  slate500: '#64748b',
  slate600: '#475569',
  slate700: '#334155',
  slate800: '#1e293b',
  slate900: '#0f172a',
  brick50: '#fbf1ec',
  brick100: '#f5ddd1',
  brick500: '#d0714a',
  brick600: '#b9573a',
  brick700: '#9f4630',
  blue50: '#eff6ff',
  blue100: '#dbeafe',
  blue400: '#60a5fa',
  blue500: '#3b82f6',
  blue600: '#2563eb',
  blue700: '#1d4ed8',
  red400: '#f87171',
  red500: '#ef4444',
  red600: '#dc2626',
  emerald500: '#10b981',
  emerald600: '#059669',
  amber400: '#fbbf24',
  amber500: '#f59e0b',
  amber600: '#d97706',
  violet500: '#8b5cf6',
  teal500: '#14b8a6',
  orange500: '#f97316',
  pink500: '#ec4899',
  cyan500: '#06b6d4',
} as const;

/** Colours for everything drawn on the Konva stage. */
export const canvas = {
  /** A shade off white, so an imported white plan still reads as a sheet laid on it. */
  background: palette.white,
  /** Imported DXF geometry — dark enough to carry thin 1 px lines on the pale stage. */
  planLine: palette.slate600,
  /** Cut walls, drawn as on the exported sheets: paper-white ground under a masonry hatch. */
  wallFill: palette.white,
  wallHatch: palette.slate500,
  /** Cut-wall outline and opening symbols: near-black, as on a drawn construction sheet. */
  wallLine: palette.slate900,

  /** The two-tone marching ants around a selected zone; alternating, so one always shows. */
  selectionDash: palette.slate900,
  selectionDashAlt: palette.white,
  /** Boundary-editing vertex handles; the ring is drawn in the zone's own colour. */
  vertexFill: palette.white,

  /** Spiral ends: green once the zone's leader is routed, amber while it still isn't. */
  stubRouted: palette.emerald500,
  stubUnrouted: palette.amber500,
  stubOutline: palette.slate900,

  /** The manifold body stays dark — it's hardware sitting on the plan, not part of it. */
  manifoldFill: palette.slate700,
  manifoldStroke: palette.brick600,
  manifoldHandleFill: palette.brick600,
  manifoldHandleStroke: palette.white,
  manifoldLabel: palette.white,
  /** Ring around a draggable manifold port dot. */
  portDotRing: palette.slate900,

  /** In-progress zone drawing and rectangle previews. */
  drawPreview: palette.amber600,
  /** The two-point scale calibration line. */
  calibration: palette.red600,
  /** The tape measure: distinct from every zone colour and from the calibration line. */
  measure: palette.violet500,
  measureLabel: palette.white,

  /** The distribution box body — hardware, like the manifold, so it stays dark. */
  distributionBoxFill: palette.slate700,
  distributionBoxStroke: palette.emerald600,
  distributionBoxLabel: palette.white,
  /** Fresh (supply) air ducts and deflectors — a pastel red, matching the scan convention. */
  ventSupply: palette.red400,
  /** Stale (extract) air ducts and deflectors — a pastel blue, matching the scan convention. */
  ventExtract: palette.blue400,

  /** The main water connection — hardware, like the manifold and distribution box, so it stays dark. */
  waterSourceFill: palette.slate700,
  waterSourceStroke: palette.blue600,
  waterSourceLabel: palette.white,
  /** The main sewer connection — hardware, same dark body as the water source, distinguished by outline colour. */
  sewerConnectionFill: palette.slate700,
  sewerConnectionStroke: palette.slate500,
  sewerConnectionLabel: palette.white,
  /** A fixture's own dot — not itself cold/hot/drain-typed, so it gets a colour none of its four pipe lines use. */
  fixtureFill: palette.teal500,
  /** Cold water supply. */
  plumbingCold: palette.blue500,
  /** Hot water supply. */
  plumbingHot: palette.red500,
  /** Hot water circulation (recirculation) return — drawn dashed in the same warm hue as the supply it runs beside. */
  plumbingHotReturn: palette.orange500,
  /** Drain / soil pipe. */
  plumbingDrain: palette.slate600,

  /** The main electrical breaker box — hardware, so it stays dark like manifold/water source. */
  electricalMainUnitFill: palette.slate700,
  electricalMainUnitStroke: palette.amber500,
  electricalMainUnitLabel: palette.white,
  /** Light fixture dot. */
  electricalLightFill: palette.amber400,
  electricalLightStroke: palette.amber600,
  /** Wall switch dot. */
  electricalSwitchFill: palette.cyan500,
  electricalSwitchStroke: palette.blue600,
  /** Socket dot — intentionally different from light and switch. */
  electricalSocketFill: palette.violet500,
  electricalSocketStroke: palette.blue700,
  /** Unassigned device border (no circuit yet). */
  electricalUnassigned: palette.slate400,
  /** The wire-delete icon hovering above a wire — a clear "remove" red, distinct from any circuit colour. */
  electricalWireDeleteFill: palette.red500,
  electricalWireDeleteIcon: palette.white,

  /** Tile grout lines — neutral, so the grid reads as structure rather than another coloured zone. */
  tileGridLine: palette.slate600,

  /** Drywall ceiling: whole boards, cut pieces (tinted so offcuts stand out), and their joints. */
  ceilingBoardFull: 'rgba(241, 245, 249, 0.75)',
  ceilingBoardCut: 'rgba(251, 191, 36, 0.28)',
  ceilingBoardJoint: palette.slate500,
  /** Impregnated (GKBI) boards are green in real life — tint them so wet rooms stand out on the plan. */
  ceilingBoardFullWet: 'rgba(16, 185, 129, 0.16)',
  ceilingBoardCutWet: 'rgba(16, 185, 129, 0.34)',
  /** Battens (CD montážní / CW) — what the boards are screwed to. */
  ceilingBatten: palette.blue600,
  /** Main (bearing) CD profiles, drawn dashed above the battens. */
  ceilingMain: palette.orange500,
  /** UD/UW perimeter track. */
  ceilingPerimeter: palette.slate700,
  /** Direct hangers. */
  ceilingHanger: palette.red600,
} as const;

/** Zone colours, cycled as zones are added. Mid-weight hues, all legible on white. */
export const ZONE_COLORS = [
  palette.blue500,
  palette.red500,
  palette.emerald500,
  palette.amber500,
  palette.violet500,
  palette.teal500,
  palette.orange500,
  palette.pink500,
  palette.cyan500,
  palette.slate600,
] as const;
