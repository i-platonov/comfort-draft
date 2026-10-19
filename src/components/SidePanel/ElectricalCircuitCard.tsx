import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Cable, Trash2 } from 'lucide-react';
import { useStore } from '../../state/store';
import type { ElectricalCircuit } from '../../types';

interface Props {
    circuit: ElectricalCircuit;
    isSelected: boolean;
    deviceCount: number;
}

export default function ElectricalCircuitCard({ circuit, isSelected, deviceCount }: Props) {
    const { t } = useTranslation();
    const {
        selectElectricalCircuit,
        deleteElectricalCircuit,
        updateElectricalCircuitName,
        updateElectricalCircuitColor,
        deleteElectricalWire,
        toolMode,
        setToolMode,
        electricalRouting,
    } = useStore();

    const [editingName, setEditingName] = useState(false);
    const [nameValue, setNameValue] = useState(circuit.name);

    const commitName = () => {
        const next = nameValue.trim() || circuit.name;
        setNameValue(next);
        updateElectricalCircuitName(circuit.id, next);
        setEditingName(false);
    };

    const isRoutingThisCircuit =
        toolMode === 'routeCircuitWire' && electricalRouting?.circuitId === circuit.id;

    const handleRouteToggle = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isRoutingThisCircuit) {
            setToolMode('select');
        } else {
            // Arm the tool and select this circuit, but don't start routing yet.
            // The user will click a device to start routing FROM that device.
            selectElectricalCircuit(circuit.id);
            setToolMode('routeCircuitWire');
        }
    };

    return (
        <div
            className={`zone-card ${isSelected ? 'selected' : ''}`}
            onClick={() => selectElectricalCircuit(circuit.id)}
        >
            <div className="zone-card-header">
                {editingName ? (
                    <input
                        autoFocus
                        className="zone-name-input"
                        value={nameValue}
                        onChange={(e) => setNameValue(e.target.value)}
                        onBlur={commitName}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') commitName();
                            if (e.key === 'Escape') { setNameValue(circuit.name); setEditingName(false); }
                        }}
                        onClick={(e) => e.stopPropagation()}
                    />
                ) : (
                    <span className="zone-name" onDoubleClick={() => setEditingName(true)}>
                        {circuit.name}
                    </span>
                )}
                <div className="zone-actions">
                    <button
                        className={`btn-icon ${isRoutingThisCircuit ? 'active' : ''}`}
                        title={t('electricalCircuitCard.routeWire')}
                        onClick={handleRouteToggle}
                    >
                        <Cable />
                    </button>
                    <button
                        className="btn-icon btn-danger"
                        title={t('electricalCircuitCard.deleteCircuit')}
                        onClick={(e) => { e.stopPropagation(); deleteElectricalCircuit(circuit.id); }}
                    >
                        <Trash2 />
                    </button>
                </div>
            </div>
            <div className="setting-row">
                <label>{t('electricalCircuitCard.color')}</label>
                <input
                    type="color"
                    value={circuit.color}
                    onChange={(e) => updateElectricalCircuitColor(circuit.id, e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                />
            </div>
            <p className="info">
                {deviceCount === 0
                    ? t('electricalCircuitCard.noDevices')
                    : t('electricalCircuitCard.devicesConnected', { count: deviceCount })}
                {circuit.wires.length > 0 && ` · ${t('electricalCircuitCard.wires', { count: circuit.wires.length })}`}
            </p>
            {circuit.wires.length > 0 && (
                <div className="wire-list" style={{ marginTop: '8px' }}>
                    {circuit.wires.map((wire, index) => (
                        <div key={wire.id} className="setting-row" style={{ marginBottom: '4px' }}>
                            <label style={{ flex: 1 }}>
                                {t('electricalCircuitCard.wireLabel', { index: index + 1 })}
                            </label>
                            <button
                                className="btn-icon btn-danger"
                                title={t('electricalCircuitCard.deleteWire')}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    deleteElectricalWire(circuit.id, wire.id);
                                }}
                                style={{ padding: '2px' }}
                            >
                                <Trash2 size={14} />
                            </button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
