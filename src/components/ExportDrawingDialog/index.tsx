import { useEffect, useMemo, useState } from 'react';
import { Download, Printer, TriangleAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useFloorContext } from '../../state/useFloorContext';
import { useStore } from '../../state/store';
import { SHEET_KINDS, STANDARD_SCALES, buildPrintDocument, renderDrawingSheet } from '../../export/drawing';
import type { DrawingSource, RenderedSheet, SheetKind, SolidView } from '../../export/drawing';
import type { TitleBlockFields } from '../../types';

const TITLE_BLOCK_FIELDS: (keyof TitleBlockFields)[] = ['drawnBy', 'checkedBy', 'investor', 'project', 'jobNumber', 'drawingNumber', 'copyNumber'];

function downloadSvg(svg: string, fileName: string): void {
  const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${svg}`], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/** Print from a hidden iframe holding the sheet's print document (see `buildPrintDocument`). */
function printSheet(sheet: RenderedSheet, title: string): void {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    return;
  }
  doc.open();
  doc.write(buildPrintDocument(sheet, title));
  doc.close();
  win.addEventListener('afterprint', () => setTimeout(() => iframe.remove(), 0), { once: true });
  // Let the iframe lay out (and load fonts) before opening the print dialog.
  setTimeout(() => {
    win.focus();
    win.print();
  }, 50);
}

export default function ExportDrawingDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  // Only the drawing data: selecting, hovering or panning must not re-render the sheet.
  const storeSource: DrawingSource = useStore(
    useShallow((state) => ({
      zones: state.zones,
      manifolds: state.manifolds,
      walls: state.walls,
      openings: state.openings,
      supplyTempC: state.supplyTempC,
      returnTempC: state.returnTempC,
      pipeOuterDiameterMm: state.pipeOuterDiameterMm,
      deflectors: state.deflectors,
      distributionBoxes: state.distributionBoxes,
      ventZones: state.ventZones,
      ductDiameterMm: state.ductDiameterMm,
      electricalDevices: state.electricalDevices,
      electricalCircuits: state.electricalCircuits,
      background: state.background,
      construction: state.construction,
      skylights: state.skylights,
      designIndoorTempC: state.designIndoorTempC,
      outdoorDesignTempC: state.outdoorDesignTempC,
      roomDefinitions: state.roomDefinitions,
    })),
  );
  const floorContext = useFloorContext();
  const source = useMemo(() => ({ ...storeSource, floorContext }), [storeSource, floorContext]);
  const drawingSheet = useStore((state) => state.drawingSheet);
  const updateDrawingSheet = useStore((state) => state.updateDrawingSheet);
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en';
  const [kind, setKind] = useState<SheetKind>('heating');
  const [view, setView] = useState<SolidView>('isometric');
  const [cutaway, setCutaway] = useState(true);
  const date = useMemo(() => new Date().toLocaleDateString(locale), [locale]);

  const sheet = useMemo(
    () =>
      renderDrawingSheet(
        source,
        { kind, view, cutaway, paper: drawingSheet.paper, scale: drawingSheet.scale, color: drawingSheet.color, locale, date, titleBlock: drawingSheet.titleBlock },
        (key, options) => t(key, options),
      ),
    [source, kind, view, cutaway, drawingSheet, locale, date, t],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const fileTitle = `${t(`drawing.${kind}.title`)} – ${t(`drawing.${kind}.subtitle`)}`;
  const fileName = `${t(`exportDrawing.fileName.${kind}`)}-${new Date().toISOString().slice(0, 10)}.svg`;
  const nothingToDraw =
    source.walls.length === 0 &&
    source.background?.kind !== 'image' &&
    { heating: source.zones.length, ventilation: source.deflectors.length, electrical: source.electricalDevices.length, axonometric: 0, schedule: source.openings.length + source.skylights.length }[kind] === 0;

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal export-drawing-dialog" role="dialog" aria-modal="true" aria-labelledby="export-drawing-title">
        <div className="modal-header">
          <h2 id="export-drawing-title">{t('exportDrawing.title')}</h2>
          <button className="btn icon-btn" onClick={onClose} title={t('exportDrawing.close')} aria-label={t('exportDrawing.close')}>
            <X />
          </button>
        </div>

        <div className="export-drawing-body">
          <div className="export-drawing-options">
            <section className="panel-section">
              <div className="setting-row">
                <label htmlFor="export-sheet">{t('exportDrawing.sheet')}</label>
                <select id="export-sheet" value={kind} onChange={(event) => setKind(event.target.value as SheetKind)}>
                  {SHEET_KINDS.map((option) => (
                    <option key={option} value={option}>
                      {t(`drawing.${option}.title`)}
                    </option>
                  ))}
                </select>
              </div>
              {kind === 'axonometric' && (
                <>
                  <div className="setting-row">
                    <label htmlFor="export-view">{t('exportDrawing.view')}</label>
                    <select id="export-view" value={view} onChange={(event) => setView(event.target.value as SolidView)}>
                      <option value="isometric">{t('exportDrawing.viewIsometric')}</option>
                      <option value="perspective">{t('exportDrawing.viewPerspective')}</option>
                    </select>
                  </div>
                  <label className="export-drawing-checkbox">
                    <input type="checkbox" checked={cutaway} onChange={(event) => setCutaway(event.target.checked)} />
                    {t('exportDrawing.cutaway')}
                  </label>
                </>
              )}
              <div className="setting-row">
                <label htmlFor="export-paper">{t('exportDrawing.paper')}</label>
                <select
                  id="export-paper"
                  value={drawingSheet.paper}
                  onChange={(event) => updateDrawingSheet({ paper: event.target.value as 'A4' | 'A3' })}
                >
                  <option value="A3">{t('exportDrawing.paperA3')}</option>
                  <option value="A4">{t('exportDrawing.paperA4')}</option>
                </select>
              </div>
              <div className="setting-row">
                <label htmlFor="export-scale">{t('exportDrawing.scale')}</label>
                <select
                  id="export-scale"
                  value={String(drawingSheet.scale)}
                  onChange={(event) => updateDrawingSheet({ scale: event.target.value === 'auto' ? 'auto' : Number(event.target.value) })}
                >
                  <option value="auto">{t('exportDrawing.scaleAuto', { scale: drawingSheet.scale === 'auto' ? sheet.scale : '…' })}</option>
                  {STANDARD_SCALES.map((scale) => (
                    <option key={scale} value={scale}>
                      1:{scale}
                    </option>
                  ))}
                </select>
              </div>
              <label className="export-drawing-checkbox">
                <input type="checkbox" checked={drawingSheet.color} onChange={(event) => updateDrawingSheet({ color: event.target.checked })} />
                {t('exportDrawing.color')}
              </label>
            </section>

            <section className="panel-section">
              <h2>{t('exportDrawing.titleBlock')}</h2>
              {TITLE_BLOCK_FIELDS.map((field) => (
                <div className="setting-row" key={field}>
                  <label htmlFor={`title-block-${field}`}>{t(`drawing.titleBlock.${field}`)}</label>
                  <input
                    id={`title-block-${field}`}
                    type="text"
                    value={drawingSheet.titleBlock[field]}
                    onChange={(event) => updateDrawingSheet({ titleBlock: { [field]: event.target.value } })}
                  />
                </div>
              ))}
              <p className="info">{t('exportDrawing.titleBlockNote')}</p>
            </section>
          </div>

          <div className="export-drawing-preview-pane">
            {nothingToDraw && <p className="info">{t('exportDrawing.nothingToDraw')}</p>}
            {!sheet.fits && (
              <p className="warning">
                <TriangleAlert /> {t('exportDrawing.doesNotFit', { paper: drawingSheet.paper, scale: sheet.scale })}
              </p>
            )}
            {sheet.fits && sheet.issues.length > 0 && (
              <details className="warning">
                <summary>
                  <TriangleAlert /> {t('exportDrawing.layoutIssues', { count: sheet.issues.length })}
                </summary>
                <ul>
                  {sheet.issues.slice(0, 8).map((issue, index) => (
                    <li key={index}>{issue}</li>
                  ))}
                </ul>
              </details>
            )}
            {/* The SVG is generated by renderDrawingSheet, which escapes every user-entered string. */}
            <div className="export-drawing-preview" dangerouslySetInnerHTML={{ __html: sheet.svg }} />
          </div>
        </div>

        <div className="modal-footer">
          <span className="info">{t('exportDrawing.printNote')}</span>
          <button className="btn btn-secondary" onClick={() => downloadSvg(sheet.svg, fileName)}>
            <Download /> {t('exportDrawing.downloadSvg')}
          </button>
          <button className="btn btn-primary" onClick={() => printSheet(sheet, fileTitle)}>
            <Printer /> {t('exportDrawing.print')}
          </button>
        </div>
      </div>
    </div>
  );
}
