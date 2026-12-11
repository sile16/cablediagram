import { useState } from 'react';
import { catalogModel, modelsForRole } from '../catalog/devices';
import { createCatalogDevice, createPureDevice, nextDeviceName, pureDefaultName } from '../model/factory';
import { autoArrange, findFreeRu } from '../model/rack';
import { devicesInRack } from '../model/racks';
import type { Device, DeviceRole, Project } from '../model/types';
import { fetchPureDevice } from '../pure/client';
import { buildFaUrl, FA_MODELS, parsePureUrl, PureUrlError } from '../pure/url';
import { store, useStore } from '../state/store';
import { Field, Icon, Modal, Select, Seg } from './common';
import { ModelPicker } from './ModelPicker';
import { addRack } from '../state/operations';
import { activeRackId, ROLE_COLOR, ROLE_LABEL } from './hooks';

type AddKind = 'switch' | 'pure';

export function DevicesPanel() {
  const project = useStore((s) => s.project);
  const devices = project.devices;
  const readOnly = useStore((s) => s.readOnly);
  const [adding, setAdding] = useState<AddKind | null>(null);
  const multi = project.racks.length > 1;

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
                for (const rack of p.racks) {
                  const inRack = devicesInRack(p, rack.id);
                  const pos = autoArrange(inRack, rack.heightRu);
                  for (const d of inRack) d.ru = pos.get(d.id) ?? d.ru;
                }
              });
              s.requestFit();
            }}
          >
            <Icon name="rack" size={14} /> Auto-arrange
          </button>
          <button
            type="button"
            className="btn small ghost"
            title="Add an empty rack next to the others"
            onClick={() => {
              const s = store.getState();
              let id = '';
              s.commit((p) => void (id = addRack(p).id));
              s.select({ type: 'rack', id });
              s.requestFit();
            }}
          >
            <Icon name="plus" size={14} /> Rack
          </button>
        </div>
      )}
      {devices.length === 0 && (
        <div className="note">{readOnly ? 'This shared rack has no devices.' : 'No devices yet. Use Quick Build or add devices here.'}</div>
      )}
      {project.racks.map((rack) => (
        <RackDeviceList key={rack.id} project={project} rackId={rack.id} showHeader={multi} />
      ))}
      {adding === 'switch' && !readOnly && <AddSwitchDialog onClose={() => setAdding(null)} />}
      {adding === 'pure' && !readOnly && <AddPureDialog onClose={() => setAdding(null)} />}
    </div>
  );
}

function RackDeviceList({ project, rackId, showHeader }: { project: Project; rackId: string; showHeader: boolean }) {
  const selection = useStore((s) => s.selection);
  const rack = project.racks.find((r) => r.id === rackId)!;
  const devices: Device[] = devicesInRack(project, rackId);
  const sorted = [...devices].sort((a, b) => b.ru - a.ru);
  const used = devices.reduce((s, d) => s + d.heightRu, 0);
  const rackSelected = selection?.type === 'rack' && selection.id === rackId;
  return (
    <div className="rack-group" data-testid={`rack-group-${rack.name}`}>
      {showHeader ? (
        <button
          type="button"
          className={`rack-header${rackSelected ? ' selected' : ''}`}
          onClick={() => store.getState().select({ type: 'rack', id: rackId })}
          aria-pressed={rackSelected}
        >
          <Icon name="rack" size={14} />
          <strong className="grow">{rack.name}</strong>
          <span className="faint small">
            {used}U of {rack.heightRu}U
          </span>
        </button>
      ) : (
        <div className="muted small" style={{ marginBottom: 8 }}>
          {devices.length} device{devices.length === 1 ? '' : 's'} · {used}U of {rack.heightRu}U used
        </div>
      )}
      {showHeader && sorted.length === 0 && <div className="faint small rack-empty">Empty rack</div>}
      <div className="list" role="listbox" aria-label={showHeader ? `Devices in ${rack.name}` : 'Devices'}>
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
    </div>
  );
}

/** Rack choice for the Add dialogs (only shown with more than one rack). */
function RackField({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const racks = useStore((s) => s.project.racks);
  if (racks.length < 2) return null;
  return (
    <Field label="Rack">
      <Select ariaLabel="Rack" value={value} onChange={onChange} options={racks.map((r) => ({ value: r.id, label: r.name }))} />
    </Field>
  );
}

function AddSwitchDialog({ onClose }: { onClose: () => void }) {
  const devices = useStore((s) => s.project.devices);
  const [rackId, setRackId] = useState(() => activeRackId(store.getState().project, store.getState().selection));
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
    const rack = s.project.racks.find((r) => r.id === rackId) ?? s.project.racks[0]!;
    const ru = findFreeRu(devicesInRack(s.project, rack.id), m.heightRu, rack.heightRu, { fromTop: true });
    if (ru === undefined) {
      s.toast('error', `No free ${m.heightRu}U space in ${rack.name}. Increase the rack height or remove a device.`);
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
      rack.id,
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
      <RackField value={rackId} onChange={setRackId} />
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
  const [rackId, setRackId] = useState(() => activeRackId(store.getState().project, store.getState().selection));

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
      const rack = s.project.racks.find((x) => x.id === rackId) ?? s.project.racks[0]!;
      const ru = findFreeRu(devicesInRack(s.project, rack.id), r.source.ru, rack.heightRu, { fromTop: true });
      if (ru === undefined) {
        setError(`No free ${r.source.ru}U space in ${rack.name}.`);
        return;
      }
      const dev = createPureDevice(
        r,
        pureDefaultName(
          r.source.model,
          s.project.devices.map((d) => d.name),
        ),
        ru,
        rack.id,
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
      <RackField value={rackId} onChange={setRackId} />
      {error && <div className="note error">{error}</div>}
    </Modal>
  );
}
