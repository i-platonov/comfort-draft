import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Layers, RotateCcw, ShoppingCart, TriangleAlert, Wrench } from 'lucide-react';
import { useStore } from '../../state/store';
import {
  PROFILE_CATALOG,
  PROFILE_ORDER,
  collectProfileRuns,
  computeCeilingLayout,
  defaultStockChoice,
  planProfileStock,
  summarizeBoards,
  type ProfileKey,
} from '../../geometry/drywallCeiling';

const mToStr = (mm: number) => (mm / 1000).toFixed(2);
const lengthLabel = (mm: number) => `${(mm / 10).toLocaleString(undefined, { maximumFractionDigits: 1 })} cm`;

/** Screw type for a single board layer of a given thickness (Knauf TN rapid-thread screws). */
function screwLabel(thicknessMm: number): string {
  return thicknessMm <= 12.5 ? 'TN 3.5 × 25' : 'TN 3.5 × 35';
}

export default function CeilingMaterialsTab() {
  const { t } = useTranslation();
  const { ceilingZones, profileStock, toggleProfileStockLength, setProfileStockQuantity, resetProfileStock } =
    useStore();

  const layouts = useMemo(
    () => ceilingZones.map((zone) => ({ zone, layout: computeCeilingLayout(zone) })),
    [ceilingZones],
  );
  const runs = useMemo(() => collectProfileRuns(layouts), [layouts]);
  const boardSummary = useMemo(() => summarizeBoards(layouts), [layouts]);

  const plans = useMemo(
    () =>
      PROFILE_ORDER.filter((key) => (runs[key]?.length ?? 0) > 0).map((key) => ({
        key,
        runs: runs[key] ?? [],
        choice: profileStock[key] ?? defaultStockChoice(key),
        plan: planProfileStock(
          runs[key] ?? [],
          profileStock[key] ?? defaultStockChoice(key),
          PROFILE_CATALOG[key].stockLengthsMm,
        ),
      })),
    [profileStock, runs],
  );

  const accessories = useMemo(() => {
    let hangers = 0;
    let crossConnectors = 0;
    let perimeterFixings = 0;
    const screws = new Map<string, number>();
    for (const { zone, layout } of layouts) {
      hangers += layout.hangers.length;
      crossConnectors += layout.crossConnectors.length;
      perimeterFixings += layout.perimeterFixings;
      const label = screwLabel(zone.boardThicknessMm);
      screws.set(label, (screws.get(label) ?? 0) + layout.screws);
    }
    const cdSplices = plans.find((p) => p.key === 'CD60')?.plan.spliceCount ?? 0;
    return { hangers, crossConnectors, perimeterFixings, screws, cdSplices };
  }, [layouts, plans]);

  if (ceilingZones.length === 0) {
    return (
      <div className="side-panel-tab-content">
        <section className="panel-section">
          <p className="info">{t('ceilingMaterials.empty')}</p>
        </section>
      </div>
    );
  }

  const totalBars = plans.reduce(
    (sum, { plan }) => sum + Object.values(plan.quantities).reduce((s, q) => s + q, 0),
    0,
  );
  const totalBoards = boardSummary.reduce((sum, entry) => sum + entry.boardsNeeded, 0);

  return (
    <div className="side-panel-tab-content">
      <section className="panel-section">
        <h2>
          <ShoppingCart /> {t('ceilingMaterials.profilesTitle')}
        </h2>
        <p className="info">{t('ceilingMaterials.profilesHint')}</p>

        {plans.map(({ key, runs: profileRuns, choice, plan }) => (
          <ProfileStockCard
            key={key}
            profileKey={key}
            runCount={profileRuns.length}
            enabledLengths={choice.enabledLengthsMm}
            plan={plan}
            onToggleLength={(length, enabled) => toggleProfileStockLength(key, length, enabled)}
            onQuantity={(length, qty) => setProfileStockQuantity(key, length, qty, plan.quantities)}
            onReset={() => resetProfileStock(key)}
          />
        ))}

        <div className="grand-total">
          {t('ceilingMaterials.totalBars', { count: totalBars })}
        </div>
      </section>

      {(accessories.hangers > 0 || accessories.perimeterFixings > 0) && (
        <section className="panel-section">
          <h2>
            <Wrench /> {t('ceilingMaterials.accessoriesTitle')}
          </h2>
          <table className="materials-table">
            <tbody>
              {accessories.hangers > 0 && (
                <>
                  <tr>
                    <td>{t('ceilingMaterials.directHangers')}</td>
                    <td>{accessories.hangers} {t('ceilingMaterials.pcs')}</td>
                  </tr>
                  <tr>
                    <td>{t('ceilingMaterials.ceilingAnchors')}</td>
                    <td>{accessories.hangers} {t('ceilingMaterials.pcs')}</td>
                  </tr>
                </>
              )}
              {accessories.crossConnectors > 0 && (
                <tr>
                  <td>{t('ceilingMaterials.crossConnectors')}</td>
                  <td>{accessories.crossConnectors} {t('ceilingMaterials.pcs')}</td>
                </tr>
              )}
              {accessories.cdSplices > 0 && (
                <tr>
                  <td>{t('ceilingMaterials.cdConnectors')}</td>
                  <td>{accessories.cdSplices} {t('ceilingMaterials.pcs')}</td>
                </tr>
              )}
              <tr>
                <td>{t('ceilingMaterials.perimeterFixings')}</td>
                <td>{accessories.perimeterFixings} {t('ceilingMaterials.pcs')}</td>
              </tr>
              {[...accessories.screws.entries()].map(([label, count]) => (
                <tr key={label}>
                  <td>{t('ceilingMaterials.screws', { type: label })}</td>
                  <td>≈ {count} {t('ceilingMaterials.pcs')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="panel-section">
        <h2>
          <Layers /> {t('ceilingMaterials.boardsTitle')}
        </h2>
        {boardSummary.map((entry) => {
          const boughtMm2 = entry.boardsNeeded * entry.lengthMm * entry.widthMm;
          const wastePercent = boughtMm2 > 0 ? ((boughtMm2 - entry.areaMm2) / boughtMm2) * 100 : 0;
          return (
            <div key={entry.key} className="zone-card" style={{ cursor: 'default' }}>
              <div className="zone-card-header">
                <span className="zone-name">
                  {t('ceilingMaterials.boardName', {
                    type: t(entry.boardType === 'GKBI' ? 'ceilingMaterials.boardTypeGkbi' : 'ceilingMaterials.boardTypeGkb'),
                    thickness: entry.thicknessMm,
                    width: entry.widthMm,
                    length: entry.lengthMm,
                  })}
                </span>
                <strong>{t('ceilingMaterials.boardsToBuy', { count: entry.boardsNeeded })}</strong>
              </div>
              <table className="materials-table">
                <tbody>
                  <tr>
                    <td>{t('ceilingMaterials.ceilingArea')}</td>
                    <td>{(entry.areaMm2 / 1e6).toFixed(2)} m²</td>
                  </tr>
                  <tr>
                    <td>{t('ceilingMaterials.fullPieces')}</td>
                    <td>{entry.fullPieces}</td>
                  </tr>
                  <tr>
                    <td>{t('ceilingMaterials.cutPieces')}</td>
                    <td>{entry.cutPieces}</td>
                  </tr>
                  <tr>
                    <td>{t('ceilingMaterials.boardArea')}</td>
                    <td>{(boughtMm2 / 1e6).toFixed(2)} m²</td>
                  </tr>
                  <tr>
                    <td>{t('ceilingMaterials.offcut')}</td>
                    <td>{wastePercent.toFixed(0)} %</td>
                  </tr>
                </tbody>
              </table>
            </div>
          );
        })}
        <div className="grand-total">{t('ceilingMaterials.totalBoards', { count: totalBoards })}</div>
        <p className="info">{t('ceilingMaterials.boardsHint')}</p>
      </section>
    </div>
  );
}

interface ProfileStockCardProps {
  profileKey: ProfileKey;
  runCount: number;
  enabledLengths: number[];
  plan: ReturnType<typeof planProfileStock>;
  onToggleLength: (lengthMm: number, enabled: boolean) => void;
  onQuantity: (lengthMm: number, quantity: number) => void;
  onReset: () => void;
}

function ProfileStockCard({
  profileKey,
  runCount,
  enabledLengths,
  plan,
  onToggleLength,
  onQuantity,
  onReset,
}: ProfileStockCardProps) {
  const { t } = useTranslation();
  const { label, stockLengthsMm } = PROFILE_CATALOG[profileKey];
  const totalPieces = Object.values(plan.quantities).reduce((sum, q) => sum + q, 0);
  const shortageMm = plan.shortageCuts.reduce((sum, c) => sum + c, 0);
  const isManual = plan.mode === 'manual';

  return (
    <div className="zone-card" style={{ cursor: 'default' }}>
      <div className="zone-card-header">
        <span className="zone-name">{label}</span>
        <strong>
          {totalPieces} {t('ceilingMaterials.pcs')} · {mToStr(plan.purchasedMm)} m
        </strong>
      </div>
      <p className="info" style={{ marginTop: 0 }}>
        {t('ceilingMaterials.required', { runs: runCount, length: mToStr(plan.requiredMm) })}
      </p>
      <table className="materials-table stock-table">
        <thead>
          <tr>
            {!isManual && <th title={t('ceilingMaterials.useLengthHint')}>{t('ceilingMaterials.use')}</th>}
            <th>{t('ceilingMaterials.length')}</th>
            <th>{t('ceilingMaterials.quantity')}</th>
            <th>{t('ceilingMaterials.subtotal')}</th>
          </tr>
        </thead>
        <tbody>
          {stockLengthsMm.map((length) => {
            const enabled = enabledLengths.includes(length);
            const qty = plan.quantities[length] ?? 0;
            return (
              <tr key={length} className={!isManual && !enabled ? 'muted' : ''}>
                {!isManual && (
                  <td>
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={enabled && enabledLengths.length === 1}
                      onChange={(e) => onToggleLength(length, e.target.checked)}
                    />
                  </td>
                )}
                <td>{lengthLabel(length)}</td>
                <td>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={qty}
                    onChange={(e) => onQuantity(length, Number(e.target.value))}
                  />
                </td>
                <td>{qty > 0 ? `${mToStr(qty * length)} m` : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {plan.spliceCount > 0 && (
        <p className="info">{t('ceilingMaterials.splices', { count: plan.spliceCount })}</p>
      )}
      {isManual && shortageMm > 0 ? (
        <p className="warning">
          <TriangleAlert /> {t('ceilingMaterials.shortage', { count: plan.shortageCuts.length, length: mToStr(shortageMm) })}
        </p>
      ) : (
        <p className="info success">
          <Check /> {t('ceilingMaterials.covered', { offcut: mToStr(Math.max(0, plan.wasteMm)) })}
        </p>
      )}
      <div className="stock-mode-row">
        <span className="info" style={{ marginTop: 0 }}>
          {isManual ? t('ceilingMaterials.modeManual') : t('ceilingMaterials.modeAuto')}
        </span>
        {isManual && (
          <button className="btn btn-secondary" onClick={onReset}>
            <RotateCcw /> {t('ceilingMaterials.resetAuto')}
          </button>
        )}
      </div>
    </div>
  );
}
