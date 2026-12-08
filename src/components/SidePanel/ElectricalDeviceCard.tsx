import { forwardRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, RotateCw } from 'lucide-react';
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
            updateElectricalDeviceHeight,
            assignDeviceToCircuit,
            setLightControllingSwitch,
            updateSocketCount,
            updateSwitchType,
            setMasterSwitch,
            updateElectricalDeviceRoom,
            electricalDevices,
            zones,
        } = useStore();

        // Suggest zone names plus rooms already typed on other devices, so spelling stays consistent.
        const roomSuggestions = Array.from(
            new Set([...zones.map((z) => z.name), ...electricalDevices.map((d) => d.roomName ?? '')].filter((n) => n.trim() !== '')),
        ).sort((a, b) => a.localeCompare(b));
        const roomListId = `electrical-room-options-${device.id}`;

        const switches = electricalDevices.filter((d) => d.kind === 'switch');
        const masterSwitches = switches.filter((s) => s.switchType !== 'slave');

        const [editingName, setEditingName] = useState(false);
        const [nameValue, setNameValue] = useState(device.name);

        const commitName = () => {
            const next = nameValue.trim() || device.name;
            setNameValue(next);
            updateElectricalDeviceName(device.id, next);
            setEditingName(false);
        };

        const circuit = device.circuitId ? circuits.find(c => c.id === device.circuitId) : null;

        return (
            <div
                ref={ref}
                className={`zone-card ${isSelected ? 'selected' : ''}`}
                style={circuit ? { borderLeftColor: circuit.color } : undefined}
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
                        {device.kind === 'socket' && (
                            <button
                                className="btn-icon"
                                title={t('electricalDeviceCard.rotate')}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    const currentRotation = device.rotationDeg ?? 0;
                                    updateElectricalDeviceRotation(device.id, (currentRotation + 90) % 360);
                                }}
                            >
                                <RotateCw />
                            </button>
                        )}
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
                <div className="setting-row">
                    <label>{t('electricalDeviceCard.heightFromFloor')}</label>
                    <input
                        type="number"
                        min={0}
                        step={10}
                        value={device.heightFromFloorMm}
                        onChange={(e) => updateElectricalDeviceHeight(device.id, Number(e.target.value))}
                        onClick={(e) => e.stopPropagation()}
                        style={{ width: '70px' }}
                    />
                    <span>mm</span>
                </div>
                {(device.kind === 'mainUnit' || device.kind === 'socket') && (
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
                {device.kind !== 'mainUnit' && (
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
                )}
                {device.kind === 'switch' && (
                    <>
                        <div className="setting-row">
                            <label>{t('electricalDeviceCard.switchType')}</label>
                            <select
                                className="zone-select"
                                value={device.switchType ?? 'master'}
                                onChange={(e) => updateSwitchType(device.id, e.target.value as 'master' | 'slave')}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <option value="master">{t('electricalDeviceCard.switchTypeMaster')}</option>
                                <option value="slave">{t('electricalDeviceCard.switchTypeSlave')}</option>
                            </select>
                        </div>
                        {device.switchType === 'slave' && masterSwitches.length > 0 && (
                            <div className="setting-row">
                                <label>{t('electricalDeviceCard.masterSwitch')}</label>
                                <select
                                    className="zone-select"
                                    value={device.masterSwitchId ?? ''}
                                    onChange={(e) => setMasterSwitch(device.id, e.target.value || null)}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <option value="">{t('electricalDeviceCard.noMasterSwitch')}</option>
                                    {masterSwitches.filter((s) => s.id !== device.id).map((s) => (
                                        <option key={s.id} value={s.id}>{s.name}</option>
                                    ))}
                                </select>
                            </div>
                        )}
                    </>
                )}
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
                {(device.kind === 'light' || device.kind === 'socket') && (
                    <div className="setting-row">
                        <label>{t('electricalDeviceCard.roomName')}</label>
                        <input
                            type="text"
                            list={roomListId}
                            value={device.roomName ?? ''}
                            placeholder={t('electricalDeviceCard.roomNamePlaceholder')}
                            onChange={(e) => updateElectricalDeviceRoom(device.id, e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            style={{ width: '120px' }}
                        />
                        <datalist id={roomListId}>
                            {roomSuggestions.map((name) => (
                                <option key={name} value={name} />
                            ))}
                        </datalist>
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
