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
        toolMode,
        setToolMode,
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
                <button
                    className={`btn ${toolMode === 'placeLight' ? 'active' : ''}`}
                    style={{ marginTop: '4px' }}
                    onClick={() => setToolMode(toolMode === 'placeLight' ? 'select' : 'placeLight')}
                >
                    <Lightbulb /> {t('electricalTab.addLight')}
                </button>
                <button
                    className={`btn ${toolMode === 'placeSwitch' ? 'active' : ''}`}
                    style={{ marginTop: '4px' }}
                    onClick={() => setToolMode(toolMode === 'placeSwitch' ? 'select' : 'placeSwitch')}
                >
                    <ToggleLeft /> {t('electricalTab.addSwitch')}
                </button>
                <button
                    className={`btn ${toolMode === 'placeSocket' ? 'active' : ''}`}
                    style={{ marginTop: '4px' }}
                    onClick={() => setToolMode(toolMode === 'placeSocket' ? 'select' : 'placeSocket')}
                >
                    <Plug /> {t('electricalTab.addSocket')}
                </button>
                <button
                    className={`btn ${toolMode === 'placeMainUnit' ? 'active' : ''}`}
                    style={{ marginTop: '4px' }}
                    onClick={() => setToolMode(toolMode === 'placeMainUnit' ? 'select' : 'placeMainUnit')}
                >
                    <Box /> {t('electricalTab.addMainUnit')}
                </button>
            </section>
        </div>
    );
}
