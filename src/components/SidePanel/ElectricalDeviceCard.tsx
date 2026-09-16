import { forwardRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { useStore } from '../../state/store';
import type { ElectricalCircuit, ElectricalDevice } from '../../types';

interface Props {
    device: ElectricalDevice;
    isSelected: boolean;
    circuits: ElectricalCircuit[];
}

const DEVICE_KIND_KEYS: Record<string, string> = {
    light: 'electricalDeviceCard.kindLight',
    switch: 'electricalDeviceCard.kindSwitch',
    socket: 'electricalDeviceCard.kindSocket',
    mainUnit: 'electricalDeviceCard.kindMainUnit',
};

const ElectricalDeviceCard = forwardRef<HTMLDivElement, Props>(
    ({ device, isSelected, circuits }, ref) => {
        const { t } = useTranslation();
        const {
            selectElectricalDevice,
            deleteElectricalDevice,
            updateElectricalDeviceName,
            updateElectricalDeviceRotation,
            assignDeviceToCircuit,
            setLightControllingSwitch,
            updateSocketCount,
            electricalDevices,
        } = useStore();

        const switches = electricalDevices.filter((d) => d.kind === 'switch');

        const [editingName, setEditingName] = useState(false);
        const [nameValue, setNameValue] = useState(device.name);

        const commitName = () => {
            const next = nameValue.trim() || device.name;
            setNameValue(next);
            updateElectricalDeviceName(device.id, next);
            setEditingName(false);
        };

        return (
            <div
                ref={ref}
                className={`zone-card ${isSelected ? 'selected' : ''}`}
                onClick={() => selectElectricalDevice(device.id)}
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
                                if (e.key === 'Escape') { setNameValue(device.name); setEditingName(false); }
                            }}
                            onClick={(e) => e.stopPropagation()}
                        />
                    ) : (
                        <span className="zone-name" onDoubleClick={() => setEditingName(true)}>
                            {device.name}
                        </span>
                    )}
                    <div className="zone-actions">
                        <button
                            className="btn-icon btn-danger"
                            title={t('electricalDeviceCard.deleteDevice')}
                            onClick={(e) => { e.stopPropagation(); deleteElectricalDevice(device.id); }}
                        >
                            <Trash2 />
                        </button>
                    </div>
                </div>
                <p className="info" style={{ marginBottom: '4px' }}>
                    {t(DEVICE_KIND_KEYS[device.kind] ?? 'electricalDeviceCard.kindSocket')}
                </p>
                {device.kind === 'mainUnit' && (
                    <div className="setting-row">
                        <label>{t('electricalDeviceCard.rotation')}</label>
                        <input
                            type="number"
                            step={15}
                            value={device.rotationDeg ?? 0}
                            onChange={(e) => updateElectricalDeviceRotation(device.id, Number(e.target.value))}
                            onClick={(e) => e.stopPropagation()}
                        />
                        <span>deg</span>
                    </div>
                )}
                <div className="setting-row">
                    <label>{t('electricalDeviceCard.circuit')}</label>
                    <select
                        className="zone-select"
                        value={device.circuitId ?? ''}
                        onChange={(e) => assignDeviceToCircuit(device.id, e.target.value || null)}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <option value="">{t('electricalDeviceCard.noCircuit')}</option>
                        {circuits.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                    </select>
                </div>
                {device.kind === 'light' && switches.length > 0 && (
                    <div className="setting-row">
                        <label>{t('electricalDeviceCard.controllingSwitch')}</label>
                        <select
                            className="zone-select"
                            value={device.controlledBySwitchId ?? ''}
                            onChange={(e) => setLightControllingSwitch(device.id, e.target.value || null)}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <option value="">{t('electricalDeviceCard.noSwitch')}</option>
                            {switches.map((s) => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                        </select>
                    </div>
                )}
                {device.kind === 'socket' && (
                    <div className="setting-row">
                        <label>{t('electricalDeviceCard.socketCount')}</label>
                        <input
                            type="number"
                            min={1}
                            step={1}
                            value={device.socketCount ?? 1}
                            onChange={(e) => updateSocketCount(device.id, Math.max(1, Number(e.target.value)))}
                            onClick={(e) => e.stopPropagation()}
                            style={{ width: '60px' }}
                        />
                    </div>
                )}
            </div>
        );
    },
);

ElectricalDeviceCard.displayName = 'ElectricalDeviceCard';
export default ElectricalDeviceCard;
