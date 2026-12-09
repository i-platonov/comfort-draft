import { DOOR_TYPES } from '../../types';
import type { DoorType } from '../../types';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowUp,
  DoorOpen,
  FlipHorizontal2,
  Loader2,
  PencilRuler,
  RectangleHorizontal,
  ScanLine,
  Trash2,
} from 'lucide-react';
import { Background, INSULATION_MATERIALS, InsulationMaterial, MASONRY_MATERIALS, MasonryMaterial } from '../../types';
import { useStore } from '../../state/store';
import { plinthInsulatedWalls } from '../../geometry/plinthInsulation';
import { INSULATION_LAMBDA, insulationLambda, isValidLambda } from '../../geometry/thermalConductivity';
import { wallLambda } from '../../geometry/masonry';
import { wallQuantities } from '../../geometry/wallQuantities';
import {
  doorSwing,
  hingeFor,
  hingeSeenFrom,
  openingHeightMm,
  openingSillMm,
  swingSideFor,
  swingTowards,
} from '../../geometry/openingDimensions';
import {
  extractFloorPlan,
  FloorPlanExtractionProvider,
  getStoredAnthropicApiKey,
  getStoredGeminiApiKey,
  getStoredOpenAiApiKey,
  setStoredAnthropicApiKey,
  setStoredGeminiApiKey,
  setStoredOpenAiApiKey,
} from '../../llm/floorPlanVision';
import NumberInput from '../NumberInput';

interface Props {
  background: Background | null;
}

const PROVIDERS: Array<{
  value: FloorPlanExtractionProvider;
  labelKey: string;
  getKey: () => string;
  setKey: (key: string) => void;
}> = [
  {
    // Listed first: the only one of the three with a genuinely free tier (Google AI
    // Studio), so it's the sane default for trying the feature before paying for anything.
    value: 'gemini-client',
    labelKey: 'sidePanel.floorPlanExtraction.providerGemini',
    getKey: getStoredGeminiApiKey,
    setKey: setStoredGeminiApiKey,
  },
  {
    value: 'claude-haiku-client',
    labelKey: 'sidePanel.floorPlanExtraction.providerClaude',
    getKey: getStoredAnthropicApiKey,
    setKey: setStoredAnthropicApiKey,
  },
  {
    value: 'openai-client',
    labelKey: 'sidePanel.floorPlanExtraction.providerOpenAi',
    getKey: getStoredOpenAiApiKey,
    setKey: setStoredOpenAiApiKey,
  },
];

/**
 * Runs the uploaded raster floor plan through a vision LLM — called straight from the
 * browser, since this app has no backend to hold a server-side key yet — to pull out
 * walls and door/window openings as editable vector geometry, instead of the user tracing
 * them by hand over the raster background. Any of three providers can do the extraction;
 * each keeps its own key, so switching between them doesn't lose the others'.
 */
export default function FloorPlanExtractionCard({ background }: Props) {
  const { t, i18n } = useTranslation();
  const walls = useStore((state) => state.walls);
  const openings = useStore((state) => state.openings);
  const wallHeight = useStore((state) => state.construction.wallHeightMm);
  const construction = useStore((state) => state.construction);
  const soklHeight = construction.soklHeightMm;
  const quantities = useMemo(() => {
    const plinthIds = new Set(plinthInsulatedWalls(walls, construction).map((wall) => wall.id));
    return wallQuantities(walls, openings, wallHeight, soklHeight, plinthIds);
  }, [walls, openings, wallHeight, soklHeight, construction]);
  const number = (value: number) =>
    new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
      value,
    );
  const selectedWallIds = useStore((state) => state.selectedWallIds);
  const selectAllWalls = useStore((state) => state.selectAllWalls);
  const selectedOpeningId = useStore((state) => state.selectedOpeningId);
  const importExtractedFloorPlan = useStore((state) => state.importExtractedFloorPlan);
  const clearFloorPlanGeometry = useStore((state) => state.clearFloorPlanGeometry);
  const deleteWalls = useStore((state) => state.deleteWalls);
  const deleteOpening = useStore((state) => state.deleteOpening);
  const updateWallsThickness = useStore((state) => state.updateWallsThickness);
  const updateWallsMaterial = useStore((state) => state.updateWallsMaterial);
  const updateWallsLambda = useStore((state) => state.updateWallsLambda);
  const addWallInsulationLayer = useStore((state) => state.addWallInsulationLayer);
  const wallOrthoSnap = useStore((state) => state.wallOrthoSnap);
  const setWallOrthoSnap = useStore((state) => state.setWallOrthoSnap);
  const updateWallInsulationLayer = useStore((state) => state.updateWallInsulationLayer);
  const moveWallInsulationLayer = useStore((state) => state.moveWallInsulationLayer);
  const removeWallInsulationLayer = useStore((state) => state.removeWallInsulationLayer);
  const flipWallInsulationSide = useStore((state) => state.flipWallInsulationSide);
  const clearWallInsulation = useStore((state) => state.clearWallInsulation);
  // What the "add layer" row will add — kept between clicks so a stack of identical layers is quick.
  const [newLayerMaterial, setNewLayerMaterial] = useState<InsulationMaterial>('eps');
  const [newLayerLambda, setNewLayerLambda] = useState<number>(INSULATION_LAMBDA.eps);
  const [newLayerThicknessMm, setNewLayerThicknessMm] = useState(100);
  const updateOpeningWidth = useStore((state) => state.updateOpeningWidth);
  const updateOpeningKind = useStore((state) => state.updateOpeningKind);
  const updateOpeningDimensions = useStore((state) => state.updateOpeningDimensions);
  const updateOpeningSwing = useStore((state) => state.updateOpeningSwing);
  const updateOpeningDoorType = useStore((state) => state.updateOpeningDoorType);
  const toolMode = useStore((state) => state.toolMode);
  const setToolMode = useStore((state) => state.setToolMode);

  const [providerValue, setProviderValue] = useState<FloorPlanExtractionProvider>('gemini-client');
  const provider = PROVIDERS.find((option) => option.value === providerValue)!;
  const [apiKey, setApiKey] = useState(() => provider.getKey());
  const [isExtracting, setIsExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canExtract = background?.kind === 'image' && apiKey.trim().length > 0;

  const handleProviderChange = (value: FloorPlanExtractionProvider) => {
    setProviderValue(value);
    setApiKey(PROVIDERS.find((option) => option.value === value)!.getKey());
  };

  const handleApiKeyChange = (value: string) => {
    setApiKey(value);
    provider.setKey(value.trim());
  };

  const handleExtract = async () => {
    if (background?.kind !== 'image') return;
    setIsExtracting(true);
    setError(null);
    try {
      const raw = await extractFloorPlan(
        {
          imageDataUrl: background.src,
          naturalWidth: background.naturalWidth,
          naturalHeight: background.naturalHeight,
        },
        providerValue,
      );
      importExtractedFloorPlan(raw);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsExtracting(false);
    }
  };

  const selectedWalls = walls.filter((wall) => selectedWallIds.includes(wall.id));
  const selectedWall = selectedWalls.length === 1 ? selectedWalls[0] : null;
  // Material and λ shown for the selection: one value when the walls agree, "mixed" when they don't.
  const materials = new Set(selectedWalls.map((wall) => wall.material ?? 'default'));
  const mixedMaterial = materials.size > 1;
  const sharedMaterial = !mixedMaterial && selectedWalls[0]?.material ? selectedWalls[0].material : null;
  const defaultLambda = construction.thermal.masonryLambda;
  const lambdas = new Set(selectedWalls.map((wall) => wallLambda(wall, defaultLambda)));
  const sharedLambda = lambdas.size === 1 ? [...lambdas][0] : null;
  const selectedOpening = openings.find((opening) => opening.id === selectedOpeningId) ?? null;
  const openingWall = selectedOpening ? (walls.find((wall) => wall.id === selectedOpening.wallId) ?? null) : null;

  return (
    <section className="panel-section">
      <h2>
        <ScanLine /> {t('sidePanel.floorPlanExtraction.title')}
      </h2>
      <p className="info" style={{ fontSize: '0.75rem' }}>
        {t('sidePanel.floorPlanExtraction.description')}
      </p>

      <div className="setting-row">
        <label>{t('sidePanel.floorPlanExtraction.providerLabel')}</label>
        <select
          value={providerValue}
          onChange={(event) => handleProviderChange(event.target.value as FloorPlanExtractionProvider)}
        >
          {PROVIDERS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </select>
      </div>

      <div className="setting-row">
        <label>{t('sidePanel.floorPlanExtraction.apiKeyLabel')}</label>
        <input
          type="password"
          value={apiKey}
          placeholder={t('sidePanel.floorPlanExtraction.apiKeyPlaceholder')}
          onChange={(event) => handleApiKeyChange(event.target.value)}
        />
      </div>

      {background?.kind !== 'image' && <p className="info">{t('sidePanel.floorPlanExtraction.needsImage')}</p>}

      <button className="btn" disabled={!canExtract || isExtracting} onClick={handleExtract}>
        {isExtracting ? <Loader2 className="spin" /> : <DoorOpen />}
        {isExtracting ? t('sidePanel.floorPlanExtraction.extracting') : t('sidePanel.floorPlanExtraction.extract')}
      </button>

      {error && <p className="error">{error}</p>}

      {(walls.length > 0 || openings.length > 0) && (
        <>
          <p className="info">
            {t('sidePanel.floorPlanExtraction.summary', {
              walls: walls.length,
              openings: openings.length,
            })}
          </p>
          <button className="btn btn-secondary" onClick={clearFloorPlanGeometry}>
            <Trash2 /> {t('sidePanel.floorPlanExtraction.clear')}
          </button>
        </>
      )}

      <h2 style={{ marginTop: '14px' }}>
        <PencilRuler /> {t('sidePanel.floorPlanExtraction.manualTitle')}
      </h2>
      <button
        className={`btn ${toolMode === 'drawWall' ? 'active' : ''}`}
        onClick={() => setToolMode(toolMode === 'drawWall' ? 'select' : 'drawWall')}
      >
        <PencilRuler />
        {toolMode === 'drawWall'
          ? t('sidePanel.floorPlanExtraction.doneDrawingWall')
          : t('sidePanel.floorPlanExtraction.drawWall')}
      </button>
      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: '8px 0', fontSize: '0.85rem' }}>
        <input type="checkbox" checked={wallOrthoSnap} onChange={(event) => setWallOrthoSnap(event.target.checked)} />
        {t('sidePanel.floorPlanExtraction.orthoSnap')}
      </label>
      {toolMode === 'drawWall' && (
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('sidePanel.floorPlanExtraction.drawWallHint')}{' '}
          {t(
            wallOrthoSnap
              ? 'sidePanel.floorPlanExtraction.orthoSnapHintOn'
              : 'sidePanel.floorPlanExtraction.orthoSnapHintOff',
          )}
        </p>
      )}

      {walls.length > 0 && (
        <>
          <h2 style={{ marginTop: '14px' }}>{t('sidePanel.floorPlanExtraction.quantities.title')}</h2>
          <div className="setting-row">
            <label>{t('sidePanel.floorPlanExtraction.quantities.walls')}</label>
            <span>{number(quantities.wallAreaM2)} m²</span>
          </div>
          {quantities.plinthAreaM2 > 0 && (
            <>
              <div className="setting-row">
                <label>{t('sidePanel.floorPlanExtraction.quantities.plinth')}</label>
                <span>{number(quantities.plinthAreaM2)} m²</span>
              </div>
              <div className="setting-row">
                <label>{t('sidePanel.floorPlanExtraction.quantities.abovePlinth')}</label>
                <span>{number(quantities.wallAreaM2 - quantities.plinthAreaM2)} m²</span>
              </div>
            </>
          )}
          {quantities.insulation.map((row) => (
            <div className="setting-row" key={`${row.material}-${row.thicknessMm}`}>
              <label>
                {t(`insulationMaterial.${row.material}`)} {row.thicknessMm} mm
              </label>
              <span>
                {number(row.areaM2)} m² · {number(row.volumeM3)} m³
              </span>
            </div>
          ))}
          <p className="info" style={{ fontSize: '0.75rem' }}>
            {t('sidePanel.floorPlanExtraction.quantities.note', { height: number(wallHeight / 1000) })}
          </p>
        </>
      )}

      {walls.length > 1 && (
        <div className="setting-row">
          <button className="btn btn-secondary" onClick={selectAllWalls}>
            {t('sidePanel.floorPlanExtraction.selectAllWalls')}
          </button>
        </div>
      )}
      {walls.length > 1 && selectedWalls.length === 0 && (
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('sidePanel.floorPlanExtraction.multiSelectHint')}
        </p>
      )}

      {selectedWalls.length > 0 && (
        <>
          {selectedWalls.length > 1 && (
            <p className="info">
              {t('sidePanel.floorPlanExtraction.wallsSelected', {
                count: selectedWalls.length,
              })}
            </p>
          )}
          <div className="setting-row">
            <label>{t('sidePanel.floorPlanExtraction.wallThickness')}</label>
            <NumberInput
              type="number"
              min={20}
              step={10}
              value={
                new Set(selectedWalls.map((wall) => Math.round(wall.thicknessMm))).size === 1
                  ? Math.round(selectedWalls[0].thicknessMm)
                  : ''
              }
              placeholder={t('sidePanel.floorPlanExtraction.mixed')}
              onChange={(event) => updateWallsThickness(selectedWallIds, Number(event.target.value))}
            />
            <span>mm</span>
            <button className="btn btn-secondary" onClick={() => deleteWalls(selectedWallIds)}>
              <Trash2 />
            </button>
          </div>
          <div className="setting-row">
            <label htmlFor="wall-material">{t('sidePanel.floorPlanExtraction.wallMaterial')}</label>
            <select
              id="wall-material"
              value={sharedMaterial ?? (mixedMaterial ? 'mixed' : 'default')}
              onChange={(event) =>
                event.target.value !== 'mixed' &&
                updateWallsMaterial(
                  selectedWallIds,
                  event.target.value === 'default' ? null : (event.target.value as MasonryMaterial),
                )
              }
            >
              {mixedMaterial && <option value="mixed">{t('sidePanel.floorPlanExtraction.mixed')}</option>}
              <option value="default">{t('sidePanel.floorPlanExtraction.wallMaterialDefault')}</option>
              {MASONRY_MATERIALS.map((material) => (
                <option key={material} value={material}>
                  {t(`masonry.${material}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="setting-row">
            <label htmlFor="wall-lambda">{t('sidePanel.floorPlanExtraction.wallLambda')}</label>
            <NumberInput
              id="wall-lambda"
              type="number"
              min={0.01}
              step={0.01}
              value={sharedLambda ?? ''}
              placeholder={t('sidePanel.floorPlanExtraction.mixed')}
              onChange={(event) => updateWallsLambda(selectedWallIds, Number(event.target.value))}
            />
            <span>W/mK</span>
          </div>
          <p className="info" style={{ fontSize: '0.75rem' }}>
            {t('sidePanel.floorPlanExtraction.wallMaterialNote')}
          </p>
          <h2 style={{ marginTop: '14px' }}>{t('sidePanel.floorPlanExtraction.insulation.title')}</h2>
          {selectedWall?.insulation?.layers.map((layer, index, layers) => (
            <div key={layer.id} style={{ marginBottom: '8px' }}>
              <div className="setting-row">
                <select
                  value={layer.material}
                  aria-label={t('sidePanel.floorPlanExtraction.insulation.material')}
                  onChange={(event) =>
                    updateWallInsulationLayer(selectedWall.id, layer.id, {
                      material: event.target.value as InsulationMaterial,
                    })
                  }
                >
                  {INSULATION_MATERIALS.map((material) => (
                    <option key={material} value={material}>
                      {t(`insulationMaterial.${material}`)}
                    </option>
                  ))}
                </select>
                <span>λ</span>
                <NumberInput
                  type="number"
                  min={0.01}
                  step={0.001}
                  style={{ width: '70px' }}
                  value={insulationLambda(layer)}
                  aria-label={t('sidePanel.floorPlanExtraction.insulation.lambda')}
                  onChange={(event) =>
                    updateWallInsulationLayer(selectedWall.id, layer.id, { lambda: Number(event.target.value) })
                  }
                />
              </div>
              <div className="setting-row">
                <NumberInput
                  type="number"
                  min={5}
                  step={10}
                  value={layer.thicknessMm}
                  aria-label={t('sidePanel.floorPlanExtraction.insulation.thickness')}
                  onChange={(event) =>
                    updateWallInsulationLayer(selectedWall.id, layer.id, {
                      thicknessMm: Number(event.target.value),
                    })
                  }
                />
                <span>mm</span>
                <button
                  className="btn btn-secondary"
                  disabled={index === 0}
                  title={t('sidePanel.floorPlanExtraction.insulation.moveIn')}
                  onClick={() => moveWallInsulationLayer(selectedWall.id, layer.id, -1)}
                >
                  <ArrowUp />
                </button>
                <button
                  className="btn btn-secondary"
                  disabled={index === layers.length - 1}
                  title={t('sidePanel.floorPlanExtraction.insulation.moveOut')}
                  onClick={() => moveWallInsulationLayer(selectedWall.id, layer.id, 1)}
                >
                  <ArrowDown />
                </button>
                <button
                  className="btn btn-secondary"
                  title={t('sidePanel.floorPlanExtraction.insulation.removeLayer')}
                  onClick={() => removeWallInsulationLayer(selectedWall.id, layer.id)}
                >
                  <Trash2 />
                </button>
              </div>
            </div>
          ))}
          {selectedWall?.insulation && (
            <p className="info" style={{ fontSize: '0.75rem' }}>
              {t('sidePanel.floorPlanExtraction.insulation.layerOrder')}
            </p>
          )}
          <div className="setting-row">
            <select
              value={newLayerMaterial}
              aria-label={t('sidePanel.floorPlanExtraction.insulation.material')}
              onChange={(event) => {
                const material = event.target.value as InsulationMaterial;
                setNewLayerMaterial(material);
                setNewLayerLambda(INSULATION_LAMBDA[material]);
              }}
            >
              {INSULATION_MATERIALS.map((material) => (
                <option key={material} value={material}>
                  {t(`insulationMaterial.${material}`)}
                </option>
              ))}
            </select>
            <span>λ</span>
            <NumberInput
              type="number"
              min={0.01}
              step={0.001}
              style={{ width: '70px' }}
              value={newLayerLambda}
              aria-label={t('sidePanel.floorPlanExtraction.insulation.lambda')}
              onChange={(event) => setNewLayerLambda(Number(event.target.value))}
            />
          </div>
          <div className="setting-row">
            <NumberInput
              type="number"
              min={5}
              step={10}
              value={newLayerThicknessMm}
              aria-label={t('sidePanel.floorPlanExtraction.insulation.thickness')}
              onChange={(event) => setNewLayerThicknessMm(Number(event.target.value))}
            />
            <span>mm</span>
            <button
              className="btn btn-secondary"
              disabled={!(newLayerThicknessMm > 0)}
              onClick={() =>
                addWallInsulationLayer(
                  selectedWallIds,
                  newLayerMaterial,
                  newLayerThicknessMm,
                  // Only a λ that differs from the material's typical one is stored, so the default can follow the material.
                  isValidLambda(newLayerLambda) && newLayerLambda !== INSULATION_LAMBDA[newLayerMaterial]
                    ? newLayerLambda
                    : undefined,
                )
              }
            >
              {t(
                selectedWalls.length > 1
                  ? 'sidePanel.floorPlanExtraction.insulation.addLayerToAll'
                  : 'sidePanel.floorPlanExtraction.insulation.addLayer',
                { count: selectedWalls.length },
              )}
            </button>
          </div>
          {selectedWalls.some((wall) => wall.insulation) && (
            <div className="setting-row">
              <button className="btn btn-secondary" onClick={() => flipWallInsulationSide(selectedWallIds)}>
                <FlipHorizontal2 /> {t('sidePanel.floorPlanExtraction.insulation.flipSide')}
              </button>
              <button className="btn btn-secondary" onClick={() => clearWallInsulation(selectedWallIds)}>
                <Trash2 /> {t('sidePanel.floorPlanExtraction.insulation.clear')}
              </button>
            </div>
          )}
          <div className="setting-row">
            <button
              className={`btn btn-secondary ${toolMode === 'placeDoor' ? 'active' : ''}`}
              onClick={() => setToolMode(toolMode === 'placeDoor' ? 'select' : 'placeDoor')}
            >
              <DoorOpen /> {t('sidePanel.floorPlanExtraction.placeDoor')}
            </button>
            <button
              className={`btn btn-secondary ${toolMode === 'placeWindow' ? 'active' : ''}`}
              onClick={() => setToolMode(toolMode === 'placeWindow' ? 'select' : 'placeWindow')}
            >
              <RectangleHorizontal /> {t('sidePanel.floorPlanExtraction.placeWindow')}
            </button>
          </div>
          {(toolMode === 'placeDoor' || toolMode === 'placeWindow') && (
            <p className="info" style={{ fontSize: '0.75rem' }}>
              {t('sidePanel.floorPlanExtraction.placeOpeningHint')}
            </p>
          )}
        </>
      )}

      {selectedOpening && (
        <>
          <div className="setting-row">
            <select
              value={selectedOpening.kind}
              onChange={(event) => updateOpeningKind(selectedOpening.id, event.target.value as 'door' | 'window')}
            >
              <option value="door">{t('sidePanel.floorPlanExtraction.door')}</option>
              <option value="window">{t('sidePanel.floorPlanExtraction.window')}</option>
            </select>
            <NumberInput
              type="number"
              min={100}
              step={50}
              value={Math.round(selectedOpening.widthMm)}
              onChange={(event) => updateOpeningWidth(selectedOpening.id, Number(event.target.value))}
            />
            <span>mm</span>
            <button className="btn btn-secondary" onClick={() => deleteOpening(selectedOpening.id)}>
              <Trash2 />
            </button>
          </div>
          <div className="setting-row">
            <label>{t('sidePanel.floorPlanExtraction.openingHeight')}</label>
            <NumberInput
              type="number"
              min={100}
              step={50}
              value={openingHeightMm(selectedOpening)}
              onChange={(event) =>
                updateOpeningDimensions(selectedOpening.id, { heightMm: Number(event.target.value) })
              }
            />
            <span>mm</span>
          </div>
          <div className="setting-row">
            <label>{t('sidePanel.floorPlanExtraction.openingSill')}</label>
            <NumberInput
              type="number"
              min={0}
              step={50}
              value={openingSillMm(selectedOpening)}
              onChange={(event) => updateOpeningDimensions(selectedOpening.id, { sillMm: Number(event.target.value) })}
            />
            <span>mm</span>
          </div>
          {selectedOpening.kind === 'door' && (
            <div className="setting-row">
              <label>{t('sidePanel.floorPlanExtraction.doorType')}</label>
              <select
                value={selectedOpening.doorType ?? 'swing'}
                onChange={(event) => updateOpeningDoorType(selectedOpening.id, event.target.value as DoorType)}
              >
                {DOOR_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`sidePanel.floorPlanExtraction.doorTypes.${type}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {selectedOpening.kind === 'door' && selectedOpening.doorType === 'opening' && (
            <p className="info" style={{ fontSize: '0.75rem' }}>
              {t('sidePanel.floorPlanExtraction.portalNote')}
            </p>
          )}
          {selectedOpening.kind === 'door' && openingWall && selectedOpening.doorType !== 'opening' && (
            <>
              {
                <div className="setting-row">
                  <label>
                    {t(
                      selectedOpening.doorType === 'sliding'
                        ? 'sidePanel.floorPlanExtraction.slidesOnSide'
                        : selectedOpening.doorType === 'pocket'
                          ? 'sidePanel.floorPlanExtraction.pocketViewedFrom'
                          : 'sidePanel.floorPlanExtraction.doorOpens',
                    )}
                  </label>
                  <select
                    value={swingTowards(openingWall, walls, doorSwing(selectedOpening).side)}
                    onChange={(event) =>
                      updateOpeningSwing(selectedOpening.id, {
                        swingSide: swingSideFor(openingWall, walls, event.target.value as 'inside' | 'outside'),
                        // Keep the hinge on the same hand, as seen from the new side.
                        hinge: hingeFor(
                          openingWall,
                          swingSideFor(openingWall, walls, event.target.value as 'inside' | 'outside'),
                          hingeSeenFrom(openingWall, doorSwing(selectedOpening)),
                        ),
                      })
                    }
                  >
                    <option value="inside">{t('sidePanel.floorPlanExtraction.opensInside')}</option>
                    <option value="outside">{t('sidePanel.floorPlanExtraction.opensOutside')}</option>
                  </select>
                </div>
              }
              <div className="setting-row">
                <label>
                  {t(
                    selectedOpening.doorType === 'sliding' || selectedOpening.doorType === 'pocket'
                      ? 'sidePanel.floorPlanExtraction.slidesToward'
                      : 'sidePanel.floorPlanExtraction.doorHinge',
                  )}
                </label>
                <select
                  value={hingeSeenFrom(openingWall, doorSwing(selectedOpening))}
                  onChange={(event) =>
                    updateOpeningSwing(selectedOpening.id, {
                      hinge: hingeFor(
                        openingWall,
                        doorSwing(selectedOpening).side,
                        event.target.value as 'left' | 'right',
                      ),
                    })
                  }
                >
                  <option value="left">{t('sidePanel.floorPlanExtraction.hingeLeft')}</option>
                  <option value="right">{t('sidePanel.floorPlanExtraction.hingeRight')}</option>
                </select>
              </div>
              <p className="info" style={{ fontSize: '0.75rem' }}>
                {t(
                  selectedOpening.doorType === 'pocket'
                    ? 'sidePanel.floorPlanExtraction.pocketNote'
                    : selectedOpening.doorType === 'sliding'
                      ? 'sidePanel.floorPlanExtraction.slidingNote'
                      : 'sidePanel.floorPlanExtraction.hingeNote',
                )}
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}
