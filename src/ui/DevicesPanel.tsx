import { useState } from 'react';
import { catalogModel, modelsForRole } from '../catalog/devices';
import { createCatalogDevice, createPureDevice, nextDeviceName, pureDefaultName } from '../model/factory';
import { autoArrange, findFreeRu } from '../model/rack';
import type { DeviceRole } from '../model/types';
import { fetchPureDevice } from '../pure/client';
import { buildFaUrl, FA_MODELS, parsePureUrl, PureUrlError } from '../pure/url';
import { store, useStore } from '../state/store';
import { Field, Icon, Modal, Select, Seg } from './common';
import { ModelPicker } from './ModelPicker';
import { ROLE_COLOR, ROLE_LABEL } from './hooks';

type AddKind = 'switch' | 'pure';

export function DevicesPanel() {
  const devices = useStore((s) => s.project.devices);
  const rackHeight = useStore((s) => s.project.rack.heightRu);
  const selection = useStore((s) => s.selection);
  const readOnly = useStore((s) => s.readOnly);
  const [adding, setAdding] = useState<AddKind | null>(null);

  const sorted = [...devices].sort((a, b) => b.ru - a.ru);
  const used = devices.reduce((s, d) => s + d.heightRu, 0);

  return (
    <div className="panel-body" data-testid="devices-panel">
      {!readOnly && (
        <div className="btn-row" style={{ marginBottom: 12 }}>
          <button type="button" className="btn small" onClick={() => setAdding('switch')}>
            <Icon name="plus" size={14} /> Switch / panel
          </button>
          <button type="button" className="btn small" onClick={() => setAdding('pure')}>
            <Icon name="plus" size={14} /> Pure system
          </button>
          <button
            type="button"
            className="btn small ghost"
            title="Stack switches at the top and storage below"
            disabled={!devices.length}
            onClick={() => {
              const s = store.getState();
              s.commit((p) => {
                const pos = autoArrange(p.devices, p.rack.heightRu);
                for (const d of p.devices) d.ru = pos.get(d.id) ?? d.ru;
              });
              s.requestFit();
            }}
          >
            <Icon name="rack" size={14} /> Auto-arrange
          </button>
        </div>
      )}
      <div className="muted small" style={{ marginBottom: 8 }}>
        {devices.length} device{devices.length === 1 ? '' : 's'} · {used}U of {rackHeight}U used
      </div>
      {sorted.length === 0 && (
        <div className="note">{readOnly ? 'This shared rack has no devices.' : 'No devices yet. Use Quick Build or add devices here.'}</div>
      )}
      <div className="list" role="listbox" aria-label="Devices">
        {sorted.map((d) => (
          <button
            key={d.id}
            type="button"
            role="option"
            aria-selected={selection?.type === 'device' && selection.id === d.id}
            className={`list-item${selection?.type === 'device' && selection.id === d.id ? ' selected' : ''}`}
            onClick={() => store.getState().select({ type: 'device', id: d.id })}
          >
            <span className="ru">
              U{d.ru + d.heightRu - 1}
              {d.heightRu > 1 ? `-${d.ru}` : ''}
            </span>
            <span className="role-dot" style={{ background: ROLE_COLOR[d.role] }} title={ROLE_LABEL[d.role]} />
            <span className="grow">
              <strong>{d.name}</strong>
              <span className="faint">
                {' '}
                · {d.kind === 'pure' ? d.model.toUpperCase() : (catalogModel(d.model)?.label.replace(/\s*\(\d+U\)$/, '') ?? d.model)}
              </span>
            </span>
          </button>
        ))}
      </div>
      {adding === 'switch' && !readOnly && <AddSwitchDialog onClose={() => setAdding(null)} />}
      {adding === 'pure' && !readOnly && <AddPureDialog onClose={() => setAdding(null)} />}
    </div>
  );
}

function AddSwitchDialog({ onClose }: { onClose: () => void }) {
  const devices = useStore((s) => s.project.devices);
  const [role, setRole] = useState<DeviceRole>('data');
  const [model, setModel] = useState(modelsForRole('data')[0]!.id);
  const m = catalogModel(model)!;
  const [name, setName] = useState(() =>
    nextDeviceName(
      m.namePrefix,
      devices.map((d) => d.name),
    ),
  );

  const onRole = (r: DeviceRole) => {
    setRole(r);
    const first = modelsForRole(r)[0]!;
    setModel(first.id);
    setName(
      nextDeviceName(
        first.namePrefix,
        devices.map((d) => d.name),
      ),
    );
  };

  const add = () => {
    const s = store.getState();
    const ru = findFreeRu(s.project.devices, m.heightRu, s.project.rack.heightRu, { fromTop: true });
    if (ru === undefined) {
      s.toast('error', `No free ${m.heightRu}U space in the rack. Increase the rack height or remove a device.`);
      return;
    }
    const dev = createCatalogDevice(
      model,
      name.trim() ||
        nextDeviceName(
          m.namePrefix,
          s.project.devices.map((d) => d.name),
        ),
      ru,
      role,
    );
    s.commit((p) => {
      p.devices.push(dev);
    });
    s.select({ type: 'device', id: dev.id });
    s.toast('success', `Added ${dev.name} at U${ru}. Run auto-cabling from the project panel to cable it.`);
    onClose();
  };

  return (
    <Modal
      title="Add switch or patch panel"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={add}>
            Add to rack
          </button>
        </>
      }
    >
      <Field label="Role">
        <Seg<DeviceRole>
          ariaLabel="Role"
          value={role}
          onChange={onRole}
          options={[
            { value: 'mgmt', label: 'Mgmt' },
            { value: 'fc', label: 'FC' },
            { value: 'data', label: 'Data' },
            { value: 'patch', label: 'Panel' },
          ]}
        />
      </Field>
      <ModelPicker key={role} role={role} ariaLabel="Model" value={model} onChange={setModel} />
      <Field label="Name" htmlFor="add-sw-name">
        <input id="add-sw-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
    </Modal>
  );
}

function AddPureDialog({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<'model' | 'url'>('model');
  const [model, setModel] = useState('fa-x70r4');
  const [protocol, setProtocol] = useState<'fc' | 'eth'>('fc');
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const add = async () => {
    setError(null);
    let source: string;
    try {
      source = mode === 'url' ? parsePureUrl(url).url : buildFaUrl({ model, protocol });
    } catch (e) {
      setError(e instanceof PureUrlError ? e.message : String(e));
      return;
    }
    setLoading(true);
    try {
      const r = await fetchPureDevice(source);
      const s = store.getState();
      const ru = findFreeRu(s.project.devices, r.source.ru, s.project.rack.heightRu, { fromTop: true });
      if (ru === undefined) {
        setError(`No free ${r.source.ru}U space in the rack.`);
        return;
      }
      const dev = createPureDevice(
        r,
        pureDefaultName(
          r.source.model,
          s.project.devices.map((d) => d.name),
        ),
        ru,
      );
      s.commit((p) => {
        p.devices.push(dev);
      });
      s.ensureImages(r.source.url);
      s.select({ type: 'device', id: dev.id });
      s.toast('success', `Added ${dev.name} (${r.ports.length} ports) at U${ru}.${r.notes.length ? ' ' + r.notes.join(' ') : ''}`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title="Add Pure Storage system"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={loading} onClick={() => void add()}>
            {loading ? 'Loading…' : 'Add to rack'}
          </button>
        </>
      }
    >
      <Field label="From">
        <Seg
          ariaLabel="Source"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'model', label: 'FlashArray model' },
            { value: 'url', label: 'purerackdiagram link' },
          ]}
        />
      </Field>
      {mode === 'model' ? (
        <div className="row">
          <Field label="Model">
            <Select
              ariaLabel="FlashArray model"
              value={model}
              onChange={setModel}
              options={FA_MODELS.flatMap((g) => g.models.map((m) => ({ value: m, label: m.toUpperCase(), group: g.group })))}
            />
          </Field>
          <Field label="Protocol">
            <Seg
              ariaLabel="Protocol"
              value={protocol}
              onChange={setProtocol}
              options={[
                { value: 'fc', label: 'FC' },
                { value: 'eth', label: 'Ethernet' },
              ]}
            />
          </Field>
        </div>
      ) : (
        <Field label="Link" hint="Use a link for FlashBlade or for custom cards, datapacks and shelves.">
          <textarea
            className="input mono"
            rows={3}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…/rackdiagram?model=…"
            aria-label="purerackdiagram link"
          />
        </Field>
      )}
      {error && <div className="note error">{error}</div>}
    </Modal>
  );
}
