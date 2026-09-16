import { useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Lightbulb, Plug, Plus, ToggleLeft } from 'lucide-react';
import { useStore } from '../../state/store';
import ElectricalCircuitCard from './ElectricalCircuitCard';
import ElectricalDeviceCard from './ElectricalDeviceCard';

export default function ElectricalTab() {
    const { t } = useTranslation();
    const {
        electricalDevices,
        electricalCircuits,
        selectedElectricalDeviceId,
        electricalDeviceFocusNonce,
        selectedElectricalCircuitId,
        addElectricalCircuit,
    } = useStore();

    const deviceCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

    useEffect(() => {
        if (!selectedElectricalDeviceId) return;
        deviceCardRefs.current[selectedElectricalDeviceId]?.scrollIntoView({ block: 'nearest' });
    }, [electricalDeviceFocusNonce, selectedElectricalDeviceId]);

    return (
        <div className="side-panel-tab-content">
            <section className="panel-section">
                <h2>{t('electricalTab.circuits')}</h2>
                {electricalCircuits.length === 0 && (
                    <p className="info">{t('electricalTab.noCircuits')}</p>
                )}
                <div className="zone-list">
                    {electricalCircuits.map((circuit) => (
                        <ElectricalCircuitCard
                            key={circuit.id}
                            circuit={circuit}
                            isSelected={circuit.id === selectedElectricalCircuitId}
                            deviceCount={electricalDevices.filter((d) => d.circuitId === circuit.id).length}
                        />
                    ))}
                </div>
                <button className="btn" style={{ marginTop: '4px' }} onClick={addElectricalCircuit}>
                    <Plus /> {t('electricalTab.addCircuit')}
                </button>
            </section>

            <section className="panel-section">
                <h2>{t('electricalTab.devices')}</h2>
                {electricalDevices.length === 0 && (
                    <p className="info">{t('electricalTab.noDevices')}</p>
                )}
                <div className="zone-list">
                    {electricalDevices.map((device) => (
                        <ElectricalDeviceCard
                            key={device.id}
                            ref={(el) => { deviceCardRefs.current[device.id] = el; }}
                            device={device}
                            isSelected={device.id === selectedElectricalDeviceId}
                            circuits={electricalCircuits}
                        />
                    ))}
                </div>
                {electricalDevices.length > 0 && (
                    <div className="device-summary" style={{ marginTop: '8px', padding: '8px', background: 'var(--bg-secondary)', borderRadius: '4px', fontSize: '13px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                            <span><Lightbulb size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />{t('electricalTab.lightsCount', { count: electricalDevices.filter(d => d.kind === 'light').length })}</span>
                            <span><ToggleLeft size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />{t('electricalTab.switchesCount', { count: electricalDevices.filter(d => d.kind === 'switch').length })}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span><Plug size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />{t('electricalTab.socketsCount', { count: electricalDevices.filter(d => d.kind === 'socket').length })}</span>
                            <span><Box size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />{t('electricalTab.mainUnitsCount', { count: electricalDevices.filter(d => d.kind === 'mainUnit').length })}</span>
                        </div>
                    </div>
                )}
            </section>
        </div>
    );
}
