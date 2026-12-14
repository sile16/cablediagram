import { useMemo, useState } from 'react';
import { CATEGORIES, category } from '../catalog/categories';
import { catalogModel, isCableManager } from '../catalog/devices';
import { cable as cableById, isPluggableCage, optic as opticById, reachLabel } from '../catalog/media';
import { changeCable, changeOptic, compatibleCables, opticChoices, type LinkEdit } from '../cabling/fit';
import { formatLength } from '../cabling/lengths';
import { cableLengths } from '../layout3d/model3d';
import {
  RACK_SIZE_PRESETS,
  DEFAULT_CABLE_SLACK_M,
  RACK_DEPTH_RANGE,
  RACK_WIDTH_RANGE,
  typicalDepthMm,
  SERVICE_LOOP_M,
  slidesOut,
  detachCabinetModel,
  dropInvalidRailOverrides,
  deviceMount,
  rackDims,
  railDepthRange,
} from '../model/physical';
import { rackModel, rackModelLabel, rackModelsByBrand } from '../catalog/racks';
import { portDisplayName, resolveEndpoint, validateConnection } from '../cabling/validate';
import { buildPortMap, portTypeLabel } from '../export/portmap';
import { changeCatalogModel } from '../model/factory';
import { naturalCompare } from '../model/ids';
import { findFreeRu, isRangeFree } from '../model/rack';
import { DEFAULT_UNDERFLOOR_TRAY_DEPTH_MM, defaultTrayHeightMm, devicesInRack, footprint, rackOf, trayInUse, trayLengthM } from '../model/racks';
import type { AutoCableOptions, CableRoute, CableTray, CategoryId, Connection, Device, DeviceRole, PortDef, Project, Rack, RackRotation } from '../model/types';
import { fetchPureDevice } from '../pure/client';
import { parsePureUrl, PureUrlError, withFace } from '../pure/url';
import {
  addCableManager,
  applyDefaultMedia,
  connectionsAt,
  deleteDevice,
  deleteRack,
  moveEndpoint,
  moveTargetState,
  pruneDanglingConnections,
} from '../state/operations';
import { store, useStore } from '../state/store';
import { Check, Field, Icon, Select, Seg, TextInput, type Option } from './common';
import { ROLE_LABEL, useIssues } from './hooks';
import { DATA_MEDIA_OPTIONS } from './routingOptions';
import { ModelPicker } from './ModelPicker';

export function Inspector() {
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  let body: React.ReactNode;
  if (selection?.type === 'connection') {
    const conn = project.connections.find((c) => c.id === selection.id);
    body = conn ? <ConnectionInspector conn={conn} project={project} /> : <ProjectInspector />;
  } else if (selection?.type === 'device') {
    const dev = project.devices.find((d) => d.id === selection.id);
    body = dev ? <DeviceInspector device={dev} project={project} /> : <ProjectInspector />;
  } else if (selection?.type === 'port') {
    const dev = project.devices.find((d) => d.id === selection.deviceId);
    const port = dev?.ports.find((p) => p.id === selection.portId);
    body = dev && port ? <PortInspector device={dev} port={port} project={project} /> : <ProjectInspector />;
  } else if (selection?.type === 'rack') {
    const rack = project.racks.find((r) => r.id === selection.id);
    body = rack ? <RackInspector rack={rack} project={project} /> : <ProjectInspector />;
  } else if (selection?.type === 'tray') {
    const tray = project.trays.find((t) => t.id === selection.id);
    body = tray ? <TrayInspector tray={tray} /> : <ProjectInspector />;
  } else {
    body = <ProjectInspector />;
  }
  return (
    <div className="panel-body" data-testid="inspector">
      {body}
    </div>
  );
}

function Header({ title, color, onClose }: { title: string; color?: string; onClose?: () => void }) {
  return (
    <div className="inspector-head">
      {color && <span className="swatch" style={{ background: color, width: 14, height: 14 }} />}
      <div className="title">{title}</div>
      {onClose && (
        <button type="button" className="btn small ghost" onClick={onClose} aria-label="Close inspector">
          ✕
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- project

function ProjectInspector() {
  const project = useStore((s) => s.project);
  const issues = useIssues();
  const commit = store.getState().commit;
  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.length - errors;
  const autoCount = project.connections.filter((c) => c.auto).length;
  const opts = project.autoOptions;
  const setOpt = <K extends keyof AutoCableOptions>(k: K, v: AutoCableOptions[K]) =>
    commit((p) => {
      p.autoOptions = { ...p.autoOptions, [k]: v };
    });

  return (
    <>
      <Header title="Project" />
      <Field label="Project name" htmlFor="pi-name">
        <TextInput id="pi-name" value={project.name} onCommit={(v) => commit((p) => void (p.name = v.trim() || 'New rack'))} />
      </Field>
      {project.racks.length === 1 ? (
        <RackFields rack={project.racks[0]!} project={project} />
      ) : (
        <div className="note small">
          {project.racks.length} racks and {project.trays.length} cable tray{project.trays.length === 1 ? '' : 's'}. Select a rack in the Devices list or on the
          Floor plan to edit it.
        </div>
      )}
      <SlackField project={project} />
      <Field label="Notes" htmlFor="pi-notes">
        <textarea
          id="pi-notes"
          className="input"
          defaultValue={project.notes}
          key={project.id + project.notes}
          onBlur={(e) => e.target.value !== project.notes && commit((p) => void (p.notes = e.target.value))}
        />
      </Field>
      <dl className="kv">
        <dt>Devices</dt>
        <dd>{project.devices.length}</dd>
        <dt>Cables</dt>
        <dd>
          {project.connections.length} ({autoCount} auto, {project.connections.length - autoCount} edited)
        </dd>
        <dt>Issues</dt>
        <dd>
          {errors ? <span className="badge error">{errors} errors</span> : null} {warnings ? <span className="badge warn">{warnings} warnings</span> : null}
          {!issues.length && <span style={{ color: 'var(--ok)' }}>None</span>}
          {issues.length > 0 && (
            <button type="button" className="btn small ghost" onClick={() => store.getState().setMainView('issues')}>
              Review
            </button>
          )}
        </dd>
      </dl>

      <div className="section">
        <h3>
          <Icon name="wand" size={14} /> Auto-cabling
        </h3>
        <div className="row">
          <Field label="Mgmt / controller">
            <Seg
              ariaLabel="Management cables per controller"
              value={opts.mgmtPerController}
              onChange={(v) => setOpt('mgmtPerController', v)}
              options={[1, 2].map((n) => ({ value: n as 1 | 2, label: String(n) }))}
            />
          </Field>
        </div>
        <div className="row">
          <Field label="FC ports">
            <Select
              ariaLabel="FC ports per controller"
              value={opts.fcPortsPerController}
              onChange={(v) => setOpt('fcPortsPerController', v)}
              options={LIMIT_OPTS}
            />
          </Field>
          <Field label="Eth data ports">
            <Select
              ariaLabel="Ethernet ports per controller"
              value={opts.ethPortsPerController}
              onChange={(v) => setOpt('ethPortsPerController', v)}
              options={LIMIT_OPTS}
            />
          </Field>
        </div>
        <Field label="Ethernet media">
          <Select ariaLabel="Ethernet media" value={opts.dataMedia} onChange={(v) => setOpt('dataMedia', v)} options={DATA_MEDIA_OPTIONS} />
        </Field>
        <Check checked={opts.includeReplication} onChange={(v) => setOpt('includeReplication', v)}>
          Replication ports
        </Check>
        <Check checked={opts.includeShelf} onChange={(v) => setOpt('includeShelf', v)}>
          Expansion shelves
        </Check>
        <Check checked={opts.switchMgmt} onChange={(v) => setOpt('switchMgmt', v)}>
          FC switch mgmt ports
        </Check>
        <Check checked={opts.dataSwitchMgmt} onChange={(v) => setOpt('dataSwitchMgmt', v)}>
          Ethernet switch mgmt ports
        </Check>
        <div className="btn-row" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="btn primary small"
            disabled={!project.devices.length}
            onClick={() => store.getState().runAutoCable()}
            data-testid="rerun-auto"
          >
            Re-run auto-cabling
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!autoCount}
            onClick={() => {
              store.getState().commit((p) => void (p.connections = p.connections.filter((c) => !c.auto)));
              store.getState().toast('info', `Removed ${autoCount} auto-generated cables.`);
            }}
          >
            Clear auto cables
          </button>
        </div>
        <p className="faint small" style={{ marginBottom: 0 }}>
          Cables you edited or moved are kept, and their ports are never reused.
        </p>
      </div>
    </>
  );
}

const LIMIT_OPTS: Option<number>[] = [
  { value: 0, label: 'All' },
  { value: 1, label: '1 / ctrl' },
  { value: 2, label: '2 / ctrl' },
  { value: 4, label: '4 / ctrl' },
  { value: 6, label: '6 / ctrl' },
];

// ---------------------------------------------------------------- device

function DeviceInspector({ device, project }: { device: Device; project: Project }) {
  const s = store.getState();
  const [reloading, setReloading] = useState(false);
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [portFilter, setPortFilter] = useState('');
  const m = device.kind === 'catalog' ? catalogModel(device.model) : undefined;
  const conns = project.connections.filter((c) => c.a.deviceId === device.id || c.b.deviceId === device.id);

  const reload = async (url: string) => {
    setReloading(true);
    try {
      const r = await fetchPureDevice(url);
      let removed = 0;
      s.commit((p) => {
        const d = p.devices.find((x) => x.id === device.id)!;
        d.ports = r.ports;
        d.width = r.width;
        d.pure = r.source;
        d.model = r.source.model;
        // A height change may overlap a neighbour; validation reports it so the user can move devices.
        d.heightRu = r.source.ru;
        removed = pruneDanglingConnections(p);
      });
      s.ensureImages(r.source.url);
      setUrlDraft(null);
      s.toast(
        removed ? 'info' : 'success',
        `Reloaded ${device.name} (${r.ports.length} ports).${removed ? ` ${removed} cable(s) to removed ports were deleted.` : ''}`,
      );
    } catch (e) {
      s.toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setReloading(false);
    }
  };

  const ports = [...device.ports]
    .sort((a, b) => naturalCompare(a.name, b.name))
    .filter((p) => !portFilter || `${p.name} ${device.portLabels[p.id] ?? ''}`.toLowerCase().includes(portFilter.toLowerCase()));

  const rack = rackOf(project, device);
  const moveToRack = (rackId: string) => {
    const target = project.racks.find((r) => r.id === rackId)!;
    const others = devicesInRack(project, rackId);
    const ru = isRangeFree(others, device.ru, device.heightRu, target.heightRu)
      ? device.ru
      : findFreeRu(others, device.heightRu, target.heightRu, { fromTop: true });
    if (ru === undefined) {
      s.toast('error', `No free ${device.heightRu}U space in ${target.name}.`);
      return;
    }
    s.commit((p) => {
      const d = p.devices.find((x) => x.id === device.id)!;
      d.rackId = rackId;
      d.ru = ru;
    });
  };

  return (
    <>
      <Header title={device.name} onClose={() => s.select(null)} />
      <Field label="Name (used in port maps)" htmlFor="di-name">
        <TextInput
          id="di-name"
          value={device.name}
          validate={(v) => v.trim().length > 0}
          onCommit={(v) => s.commit((p) => void (p.devices.find((d) => d.id === device.id)!.name = v.trim()))}
        />
      </Field>
      {project.racks.length > 1 && (
        <Field label="Rack">
          <Select ariaLabel="Device rack" value={rack.id} onChange={moveToRack} options={project.racks.map((r) => ({ value: r.id, label: r.name }))} />
        </Field>
      )}
      <div className="row">
        <Field label="Role">
          <Select<DeviceRole>
            ariaLabel="Role"
            value={device.role}
            onChange={(role) => s.commit((p) => void (p.devices.find((d) => d.id === device.id)!.role = role))}
            options={(['array', 'mgmt', 'fc', 'data', 'patch', 'server', 'other'] as DeviceRole[]).map((r) => ({ value: r, label: ROLE_LABEL[r]! }))}
          />
        </Field>
        <Field label={`Bottom U (${device.heightRu}U tall)`} htmlFor="di-ru">
          <TextInput
            id="di-ru"
            value={String(device.ru)}
            validate={(v) => /^\d+$/.test(v) && isRangeFree(devicesInRack(project, rack.id), Number(v), device.heightRu, rack.heightRu, device.id)}
            onCommit={(v) => s.commit((p) => void (p.devices.find((d) => d.id === device.id)!.ru = Number(v)))}
          />
        </Field>
      </div>
      {m && (
        <>
          <ModelPicker
            role={device.role === 'array' ? 'other' : device.role}
            ariaLabel="Model"
            value={device.model}
            onChange={(modelId) => {
              const nm = catalogModel(modelId)!;
              if (nm.heightRu !== device.heightRu && !isRangeFree(devicesInRack(project, rack.id), device.ru, nm.heightRu, rack.heightRu, device.id)) {
                s.toast('error', `${nm.label} needs ${nm.heightRu}U; free the space above ${device.name} first.`);
                return;
              }
              let removed = 0;
              s.commit((p) => {
                const i = p.devices.findIndex((d) => d.id === device.id);
                p.devices[i] = { ...changeCatalogModel(p.devices[i]!, modelId), portLabels: p.devices[i]!.portLabels };
                removed = pruneDanglingConnections(p);
                for (const c of p.connections) {
                  if ((c.a.deviceId === device.id || c.b.deviceId === device.id) && validateConnection(p, c).some((f) => f.severity === 'error'))
                    applyDefaultMedia(p, c);
                }
              });
              s.toast('info', `Changed to ${nm.label}.${removed ? ` ${removed} cable(s) to ports that no longer exist were removed.` : ''}`);
            }}
          />
          <Field label="Ports face" hint="Which side of the rack the ports are on. Cables to the other face show as pass-throughs.">
            <Seg
              ariaLabel="Ports face"
              value={device.portsFace}
              onChange={(portsFace) => s.commit((p) => void (p.devices.find((d) => d.id === device.id)!.portsFace = portsFace))}
              options={[
                { value: 'rear', label: 'Rear' },
                { value: 'front', label: 'Front' },
              ]}
            />
          </Field>
        </>
      )}
      <Field label="Mounted on">
        <Seg
          ariaLabel="Mounting rails"
          value={deviceMount(device)}
          onChange={(mount) => s.commit((p) => void (p.devices.find((d) => d.id === device.id)!.mount = mount))}
          options={[
            { value: 'front', label: 'Front rails' },
            { value: 'rear', label: 'Rear rails' },
          ]}
        />
      </Field>
      <Field label="Depth (mm)" hint={device.depthMm ? undefined : 'Typical depth; set your model’s for exact cable lengths.'}>
        <TextInput
          ariaLabel="Depth in millimetres"
          placeholder={String(typicalDepthMm(device))}
          value={device.depthMm ? String(device.depthMm) : ''}
          validate={(v) => v === '' || (/^\d+$/.test(v) && Number(v) >= 50 && Number(v) <= 1300)}
          onCommit={(v) =>
            s.commit((p) => {
              const d = p.devices.find((x) => x.id === device.id)!;
              if (v === '') delete d.depthMm;
              else d.depthMm = Number(v);
            })
          }
        />
      </Field>
      {!isCableManager(device) && (
        <Check
          checked={slidesOut(device)}
          onChange={(v) =>
            s.commit((p) => {
              const d = p.devices.find((x) => x.id === device.id)!;
              if (v === (d.role === 'server')) delete d.serviceLoop;
              else d.serviceLoop = v;
            })
          }
        >
          Slides out while cabled (+{SERVICE_LOOP_M} m / 3 ft per cable)
        </Check>
      )}
      {!isCableManager(device) && !s.readOnly && (
        <Field label="Horizontal cable manager" hint="Its cables run through the manager to the rack post.">
          <div className="btn-row">
            {(['above', 'below'] as const).map((where) => (
              <button
                key={where}
                type="button"
                className="btn small"
                onClick={() => {
                  const trial = addCableManager(structuredClone(project), device.id, where);
                  if ('error' in trial) {
                    s.toast('error', trial.error);
                    return;
                  }
                  s.commit((p) => void addCableManager(p, device.id, where));
                }}
              >
                <Icon name="plus" size={13} /> Add {where}
              </button>
            ))}
          </div>
        </Field>
      )}
      {device.pure && (
        <div className="section">
          <h3>purerackdiagram</h3>
          <dl className="kv">
            <dt>Model</dt>
            <dd>{device.model.toUpperCase()}</dd>
            <dt>Height</dt>
            <dd>{device.heightRu}U</dd>
            <dt>Ports</dt>
            <dd>{device.ports.length}</dd>
          </dl>
          {urlDraft === null ? (
            <div className="btn-row">
              <a className="btn small" href={withFace(device.pure.url, 'rear')} target="_blank" rel="noreferrer">
                <Icon name="link" size={13} /> Open image
              </a>
              <button type="button" className="btn small" disabled={reloading} onClick={() => void reload(device.pure!.url)}>
                <Icon name="refresh" size={13} /> {reloading ? 'Reloading…' : 'Reload'}
              </button>
              <button type="button" className="btn small" onClick={() => setUrlDraft(device.pure!.url)}>
                Change link
              </button>
            </div>
          ) : (
            <>
              <textarea className="input mono" rows={4} value={urlDraft} onChange={(e) => setUrlDraft(e.target.value)} aria-label="purerackdiagram link" />
              <div className="btn-row" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn primary small"
                  disabled={reloading}
                  onClick={() => {
                    try {
                      void reload(parsePureUrl(urlDraft).url);
                    } catch (e) {
                      s.toast('error', e instanceof PureUrlError ? e.message : String(e));
                    }
                  }}
                >
                  Apply
                </button>
                <button type="button" className="btn small" onClick={() => setUrlDraft(null)}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="section">
        <h3>
          Ports <span className="badge">{device.ports.length}</span> <span className="badge">{conns.length} cables</span>
        </h3>
        {device.ports.length > 12 && (
          <input
            className="input"
            placeholder="Filter ports…"
            value={portFilter}
            onChange={(e) => setPortFilter(e.target.value)}
            style={{ marginBottom: 6 }}
            aria-label="Filter ports"
          />
        )}
        <table className="port-table">
          <tbody>
            {ports.map((p) => {
              const users = connectionsAt(project, device.id, p.id);
              const other = users[0] ? resolveEndpoint(project, users[0].conn[users[0].end === 'a' ? 'b' : 'a']) : undefined;
              return (
                <tr
                  key={p.id}
                  onClick={(e) =>
                    (e.target as HTMLElement).tagName !== 'INPUT' &&
                    (users[0] ? s.select({ type: 'connection', id: users[0].conn.id }) : s.select({ type: 'port', deviceId: device.id, portId: p.id }))
                  }
                >
                  <td className="mono" title={portTypeLabel(p)}>
                    {p.name}
                  </td>
                  <td style={{ width: 110 }}>
                    <TextInput
                      className="input alias"
                      ariaLabel={`Label for ${p.name}`}
                      value={device.portLabels[p.id] ?? ''}
                      placeholder="label"
                      onCommit={(v) =>
                        s.commit((proj) => {
                          const d = proj.devices.find((x) => x.id === device.id)!;
                          if (v.trim()) d.portLabels[p.id] = v.trim();
                          else delete d.portLabels[p.id];
                        })
                      }
                    />
                  </td>
                  <td className="small" style={{ color: users.length ? category(users[0]!.conn.category).color : 'var(--faint)' }}>
                    {other ? `→ ${other.device.name} ${portDisplayName(other.device, other.port)}${users.length > 1 ? ` +${users.length - 1}` : ''}` : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <button
        type="button"
        className="btn danger block"
        onClick={() => {
          s.commit((p) => deleteDevice(p, device.id));
          s.select(null);
          s.toast('info', `Deleted ${device.name} and ${conns.length} cable(s). Undo with Ctrl/⌘+Z.`);
        }}
      >
        <Icon name="trash" size={14} /> Delete device
      </button>
    </>
  );
}

// ---------------------------------------------------------------- port

function PortInspector({ device, port, project }: { device: Device; port: PortDef; project: Project }) {
  const s = store.getState();
  const users = connectionsAt(project, device.id, port.id);
  return (
    <>
      <Header title={`${device.name} · ${portDisplayName(device, port)}`} onClose={() => s.select(null)} />
      <dl className="kv">
        <dt>Port</dt>
        <dd className="mono">{port.name}</dd>
        <dt>Type</dt>
        <dd>{portTypeLabel(port)}</dd>
        {port.services.length > 0 && (
          <>
            <dt>Services</dt>
            <dd>{port.services.join(', ')}</dd>
          </>
        )}
        {port.shippedOpticSpeed && (
          <>
            <dt>Shipped optic</dt>
            <dd>{port.shippedOpticSpeed.toUpperCase()}</dd>
          </>
        )}
        {port.pciCard && (
          <>
            <dt>PCI</dt>
            <dd>
              Slot {port.pciSlot} · {port.pciCard}
            </dd>
          </>
        )}
      </dl>
      <Field label="Label" hint="Shown in the port map instead of the port name.">
        <TextInput
          ariaLabel="Port label"
          value={device.portLabels[port.id] ?? ''}
          placeholder={port.name}
          onCommit={(v) =>
            s.commit((p) => {
              const d = p.devices.find((x) => x.id === device.id)!;
              if (v.trim()) d.portLabels[port.id] = v.trim();
              else delete d.portLabels[port.id];
            })
          }
        />
      </Field>
      {users.length ? (
        <div className="list">
          {users.map((u) => {
            const o = resolveEndpoint(project, u.conn[u.end === 'a' ? 'b' : 'a']);
            return (
              <button key={u.conn.id} type="button" className="list-item" onClick={() => s.select({ type: 'connection', id: u.conn.id })}>
                <span className="swatch" style={{ background: category(u.conn.category).color }} />
                <span className="grow">{o ? `${o.device.name} ${portDisplayName(o.device, o.port)}` : '?'}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <button
          type="button"
          className="btn primary block"
          onClick={() => {
            s.setTool('connect');
            s.setConnectFrom({ deviceId: device.id, portId: port.id });
          }}
        >
          <Icon name="cable" size={14} /> Start a cable from this port
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- connection

const noOpticLabel = (port: PortDef | undefined) => (port && isPluggableCage(port.cage) ? 'None (DAC / AOC / integrated)' : 'None');

/** Optics for one end: those that work with the cable, then those that switch to a cable they work with. */
function opticOptions(project: Project, conn: Connection, end: 'a' | 'b', port: PortDef | undefined): Option<string>[] {
  const cableLabel = cableById(conn.cable)?.label ?? 'this cable';
  const label = (id: string | null) => (id ? (opticById(id) ? `${opticById(id)!.label} · ${opticById(id)!.connector}` : id) : noOpticLabel(port));
  return opticChoices(project, conn, end).map((ch) => ({
    value: ch.id ?? '',
    label: ch.fit === 'broken' ? `${label(ch.id)} (does not fit)` : label(ch.id),
    group: ch.fit === 'fits' ? `Fits ${cableLabel}` : ch.fit === 'cable' ? 'Changes the cable' : 'Current',
  }));
}

const CABLE_GROUP = { copper: 'Copper', fiber: 'Fiber', dac: 'DAC', aoc: 'AOC', sas: 'SAS' } as const;

/** Cables that can join the link's two ports; the current one is kept (marked) when it doesn't fit. */
function cableOptions(project: Project, conn: Connection): Option<string>[] {
  const ra = resolveEndpoint(project, conn.a);
  const rb = resolveEndpoint(project, conn.b);
  const list = ra && rb ? compatibleCables(ra.port, rb.port) : [];
  const opts: Option<string>[] = list.map((c) => ({
    value: c.id,
    label: c.label,
    group: c.breakoutLanes ? `Breakout (${CABLE_GROUP[c.kind]})` : CABLE_GROUP[c.kind],
  }));
  if (!list.some((c) => c.id === conn.cable))
    opts.unshift({ value: conn.cable, label: `${cableById(conn.cable)?.label ?? conn.cable} (does not fit)`, group: 'Current' });
  return opts;
}

/** Apply a link edit from fit.ts and say what else it changed. */
function editLink(edit: (p: Project) => LinkEdit): void {
  let r: LinkEdit = { removed: 0 };
  const s = store.getState();
  s.commit((p) => void (r = edit(p)));
  const said = [
    r.cableChanged ? `Cable changed to ${cableById(r.cableChanged)?.label ?? r.cableChanged} to suit the optic.` : '',
    r.removed ? `Removed ${r.removed} other breakout leg${r.removed === 1 ? '' : 's'} on that port.` : '',
  ].filter(Boolean);
  if (said.length) s.toast('info', said.join(' '));
}

/** Apply a change to a connection and, for breakouts, keep sibling legs on the same trunk in sync. */
function updateConn(id: string, mutate: (c: Connection, p: Project) => void, syncTrunk?: (sibling: Connection, source: Connection) => void) {
  store.getState().commit((p) => {
    const c = p.connections.find((x) => x.id === id);
    if (!c) return;
    mutate(c, p);
    c.auto = false;
    if (syncTrunk) {
      const trunkEnd = c.a.lane !== undefined ? 'a' : c.b.lane !== undefined ? 'b' : undefined;
      if (trunkEnd) {
        const ep = c[trunkEnd];
        for (const u of connectionsAt(p, ep.deviceId, ep.portId)) {
          if (u.conn.id !== c.id && u.conn[u.end].lane !== undefined) {
            syncTrunk(u.conn, c);
            u.conn.auto = false;
          }
        }
      }
    }
  });
}

function EndEditor({ conn, end, project }: { conn: Connection; end: 'a' | 'b'; project: Project }) {
  const ep = conn[end];
  const r = resolveEndpoint(project, ep);
  const device = r?.device;
  const port = r?.port;
  const cb = cableById(conn.cable);
  const isTrunk = ep.lane !== undefined;

  const portOptions: Option<string>[] = device
    ? [...device.ports]
        .sort((a, b) => naturalCompare(a.name, b.name))
        .map((p) => {
          const state = p.id === ep.portId ? 'compatible' : moveTargetState(project, conn, end, { device, port: p });
          const suffix = state === 'incompatible' ? ' (not compatible)' : state === 'swap' ? ' (in use → swap)' : '';
          return { value: p.id, label: `${portDisplayName(device, p)} · ${portTypeLabel(p)}${suffix}`, disabled: state === 'incompatible' };
        })
    : [];

  return (
    <div className="end-card">
      <div className="end-title">
        <span>End {end.toUpperCase()}</span>
        {device && <span className="faint">U{device.ru}</span>}
      </div>
      <Field label="Device">
        <Select
          ariaLabel={`End ${end} device`}
          value={ep.deviceId}
          onChange={(deviceId) => {
            const d = project.devices.find((x) => x.id === deviceId);
            if (!d) return;
            const sorted = [...d.ports].sort((a, b) => naturalCompare(a.name, b.name));
            const states = new Map(sorted.map((p) => [p.id, moveTargetState(project, conn, end, { device: d, port: p })]));
            const free =
              sorted.find((p) => states.get(p.id) === 'compatible' && (!port || p.cage === port.cage)) ??
              sorted.find((p) => states.get(p.id) === 'compatible') ??
              sorted.find((p) => states.get(p.id) === 'swap');
            if (!free) {
              store.getState().toast('error', `${d.name} has no port that can take this cable.`);
              return;
            }
            store.getState().commit((p) => moveEndpoint(p, conn.id, end, { deviceId, portId: free.id }));
          }}
          options={[...project.devices].sort((a, b) => b.ru - a.ru).map((d) => ({ value: d.id, label: `${d.name} (U${d.ru})` }))}
        />
      </Field>
      <Field label="Port">
        <Select
          ariaLabel={`End ${end} port`}
          value={ep.portId}
          onChange={(portId) => store.getState().commit((p) => moveEndpoint(p, conn.id, end, { deviceId: ep.deviceId, portId }))}
          options={portOptions}
        />
      </Field>
      <Field label="Optic / transceiver" hint={opticById(ep.optic) ? `${opticById(ep.optic)!.phy} · reach ${reachLabel(opticById(ep.optic)!)}` : undefined}>
        <Select
          ariaLabel={`End ${end} optic`}
          value={ep.optic ?? ''}
          onChange={(v) => editLink((p) => changeOptic(p, conn.id, end, v || null))}
          options={opticOptions(project, conn, end, port)}
        />
      </Field>
      {cb?.breakoutLanes && isTrunk && (
        <Field label="Breakout lane">
          <Select
            ariaLabel={`End ${end} lane`}
            value={ep.lane!}
            onChange={(lane) => updateConn(conn.id, (c) => void (c[end] = { ...c[end], lane }))}
            options={Array.from({ length: cb.breakoutLanes }, (_, i) => ({ value: i + 1, label: `Lane ${i + 1}` }))}
          />
        </Field>
      )}
    </div>
  );
}

function ConnectionInspector({ conn, project }: { conn: Connection; project: Project }) {
  const est = useMemo(() => cableLengths(project).get(conn.id), [project, conn.id]);
  const s = store.getState();
  const c = category(conn.category);
  const findings = validateConnection(project, conn);
  const cableId = buildPortMap(project).find((r) => r.connId === conn.id)?.cableId ?? '';
  const cb = cableById(conn.cable);
  const trunkEnd = conn.a.lane !== undefined ? 'a' : conn.b.lane !== undefined ? 'b' : undefined;

  return (
    <>
      <Header title={`Cable ${cableId}`} color={c.color} onClose={() => s.select(null)} />
      {findings.length > 0 && (
        <div className={`note ${findings.some((f) => f.severity === 'error') ? 'error' : 'warn'}`} role="status">
          {findings.map((f, i) => (
            <div key={i}>• {f.message}</div>
          ))}
        </div>
      )}
      <EndEditor conn={conn} end="a" project={project} />
      <EndEditor conn={conn} end="b" project={project} />
      <Field
        label="Cable"
        hint={
          cb?.breakoutLanes
            ? `Breakout: the lane is set on the ${trunkEnd ? trunkEnd.toUpperCase() : 'trunk'} end. All legs on one trunk port share the cable.`
            : undefined
        }
      >
        <Select
          ariaLabel="Cable"
          value={conn.cable}
          onChange={(cable) => editLink((p) => changeCable(p, conn.id, cable))}
          options={cableOptions(project, conn)}
        />
      </Field>
      <div className="row">
        <Field label="Type">
          <Select<CategoryId>
            ariaLabel="Cable type category"
            value={conn.category}
            onChange={(v) => updateConn(conn.id, (x) => void (x.category = v))}
            options={CATEGORIES.map((k) => ({ value: k.id, label: k.label }))}
          />
        </Field>
        <Field label="Fabric">
          <Select
            ariaLabel="Fabric"
            value={conn.fabric ?? ''}
            onChange={(v) =>
              updateConn(conn.id, (x) => {
                if (v) x.fabric = v as 'A' | 'B';
                else delete x.fabric;
              })
            }
            options={[
              { value: '', label: '—' },
              { value: 'A', label: 'A' },
              { value: 'B', label: 'B' },
            ]}
          />
        </Field>
      </div>
      <div className="row">
        <Field label="Cable ID / label">
          <TextInput
            ariaLabel="Cable label"
            value={conn.label ?? ''}
            placeholder={cableId}
            onCommit={(v) =>
              updateConn(conn.id, (x) => {
                if (v.trim()) x.label = v.trim();
                else delete x.label;
              })
            }
          />
        </Field>
        <Field label="Length (m)">
          <TextInput
            ariaLabel="Length in meters"
            placeholder={est ? `Auto ${est.lengthM}` : 'Auto'}
            value={conn.lengthM !== undefined ? String(conn.lengthM) : ''}
            validate={(v) => v === '' || (/^\d+(\.\d+)?$/.test(v) && Number(v) <= 10000)}
            onCommit={(v) =>
              updateConn(conn.id, (x) => {
                if (v === '') delete x.lengthM;
                else x.lengthM = Number(v);
              })
            }
          />
        </Field>
      </div>
      {est && (
        <div className="hint length-hint" data-testid="length-estimate">
          Estimated run {est.neededM.toFixed(1)} m ({(est.routedMm / 1000).toFixed(1)} m routed +{' '}
          {(est.neededM - est.routedMm / 1000 - est.serviceLoopM).toFixed(1)} m slack
          {est.serviceLoopM > 0 ? ` + ${est.serviceLoopM.toFixed(1)} m service loop` : ''}) →{' '}
          {est.override ? `using your ${formatLength(est.lengthM)}` : `order ${formatLength(est.lengthM)}`}
          {est.tooLong && <span className="warn-text"> · too short</span>}
        </div>
      )}
      <Field label="Notes">
        <TextInput
          ariaLabel="Notes"
          value={conn.notes ?? ''}
          onCommit={(v) =>
            updateConn(conn.id, (x) => {
              if (v.trim()) x.notes = v.trim();
              else delete x.notes;
            })
          }
        />
      </Field>
      <div className="btn-row" style={{ marginBottom: 10 }}>
        <button
          type="button"
          className="btn small"
          title="Swap ends A and B"
          onClick={() =>
            updateConn(conn.id, (x) => {
              const a = x.a;
              x.a = x.b;
              x.b = a;
            })
          }
        >
          <Icon name="swap" size={13} /> Swap ends
        </button>
        <button
          type="button"
          className="btn small"
          title="Pick optics and cable for these ports"
          onClick={() => updateConn(conn.id, (x, p) => applyDefaultMedia(p, x))}
        >
          <Icon name="wand" size={13} /> Default media
        </button>
      </div>
      <p className="faint small">
        {conn.auto ? 'Created by auto-cabling. Editing it keeps it on re-runs.' : 'Edited or drawn by hand: kept when auto-cabling re-runs.'}
      </p>
      <button
        type="button"
        className="btn danger block"
        onClick={() => {
          s.commit((p) => void (p.connections = p.connections.filter((x) => x.id !== conn.id)));
          s.select(null);
        }}
      >
        <Icon name="trash" size={14} /> Delete cable
      </button>
    </>
  );
}

const RACK_HEIGHTS = [24, 42, 45, 47, 48, 52];

/** Name, height and size of a rack. */
function RackFields({ rack, project }: { rack: Rack; project: Project }) {
  const commit = useStore((s) => s.commit);
  const edit = (fn: (r: Rack) => void) => commit((p) => fn(p.racks.find((r) => r.id === rack.id)!));
  return (
    <>
      <div className="row">
        <Field label="Rack name" htmlFor={`rk-name-${rack.id}`}>
          <TextInput id={`rk-name-${rack.id}`} value={rack.name} onCommit={(v) => edit((r) => void (r.name = v.trim() || r.name))} />
        </Field>
        <Field label="Rack height">
          <Select
            ariaLabel="Rack height"
            value={rack.heightRu}
            onChange={(h) => {
              const top = devicesInRack(project, rack.id).reduce((m, d) => Math.max(m, d.ru + d.heightRu - 1), 0);
              if (h < top) {
                store.getState().toast('error', `Devices reach U${top}; move them down before shrinking ${rack.name} to ${h}U.`);
                return;
              }
              edit((r) => {
                const m = rackModel(r.model);
                // A different height is a different cabinet: keep its geometry, drop the model.
                if (m && m.ru !== h) detachCabinetModel(r);
                r.heightRu = h;
              });
            }}
            options={(RACK_HEIGHTS.includes(rack.heightRu) ? RACK_HEIGHTS : [...RACK_HEIGHTS, rack.heightRu].sort((x, y) => x - y)).map((n) => ({
              value: n,
              label: `${n}U`,
            }))}
          />
        </Field>
      </div>
      <CabinetFields key={rack.id} rack={rack} project={project} />
    </>
  );
}

/** Change a rack's width or depth, dropping rail overrides that no longer fit. */
function setCabinetSize(r: Rack, key: 'widthMm' | 'depthMm', mm: number) {
  r[key] = mm;
  dropInvalidRailOverrides(r);
}

/** Cabinet model (vendor or generic size), and the mounting-rail position. */
function CabinetFields({ rack, project }: { rack: Rack; project: Project }) {
  const commit = useStore((s) => s.commit);
  const edit = (fn: (r: Rack) => void) => commit((p) => fn(p.racks.find((r) => r.id === rack.id)!));
  const dims = rackDims(rack);
  const model = rackModel(rack.model);
  const generic = `${dims.widthMm}x${dims.depthMm}`;
  const isPreset = RACK_SIZE_PRESETS.some((r) => `${r.widthMm}x${r.depthMm}` === generic);
  const [customOpen, setCustomOpen] = useState(false);
  const value = model ? `m:${model.id}` : isPreset && !customOpen ? `g:${generic}` : 'custom';
  const options: Option<string>[] = [
    ...RACK_SIZE_PRESETS.map((r) => ({ value: `g:${r.widthMm}x${r.depthMm}`, label: r.label, group: 'Generic' })),
    { value: 'custom', label: value === 'custom' && !model ? `Custom: ${dims.widthMm} × ${dims.depthMm} mm` : 'Custom size…', group: 'Generic' },
    ...rackModelsByBrand().flatMap((g) => g.models.map((m) => ({ value: `m:${m.id}`, label: rackModelLabel(m), group: g.brand }))),
  ];
  const choose = (v: string) => {
    setCustomOpen(v === 'custom');
    if (v.startsWith('m:')) {
      const m = rackModel(v.slice(2))!;
      const top = devicesInRack(project, rack.id).reduce((t, d) => Math.max(t, d.ru + d.heightRu - 1), 0);
      if (m.ru < top) {
        store.getState().toast('error', `${m.sku} is ${m.ru}U but devices reach U${top}; move them down first.`);
        return;
      }
      edit((r) => {
        r.model = m.id;
        r.heightRu = m.ru;
        delete r.widthMm;
        delete r.depthMm;
        delete r.railDepthMm;
        delete r.frontSetbackMm;
      });
    } else if (v.startsWith('g:')) {
      const [w, d] = v.slice(2).split('x').map(Number) as [number, number];
      edit((r) => {
        delete r.model;
        delete r.railDepthMm;
        delete r.frontSetbackMm;
        r.widthMm = w;
        r.depthMm = d;
      });
    } else {
      edit((r) => {
        detachCabinetModel(r);
        r.widthMm = dims.widthMm;
        r.depthMm = dims.depthMm;
      });
    }
  };
  const range = railDepthRange(rack);
  const mmInput = (v: string, lo: number, hi: number) => /^\d+$/.test(v.trim()) && Number(v) >= lo && Number(v) <= hi;
  return (
    <>
      <Field
        label="Cabinet"
        hint={
          model ? (
            <>
              {model.series} · {model.widthMm} × {model.depthMm} × {model.heightMm} mm{' '}
              <a href={model.source[0]} target="_blank" rel="noreferrer">
                datasheet
              </a>
            </>
          ) : undefined
        }
      >
        <Select ariaLabel="Rack size" value={value} onChange={choose} options={options} />
      </Field>
      {value === 'custom' && (
        <div className="row">
          <Field label="Width (mm)" htmlFor={`rk-w-${rack.id}`}>
            <TextInput
              id={`rk-w-${rack.id}`}
              value={String(dims.widthMm)}
              validate={(v) => mmInput(v, RACK_WIDTH_RANGE.min, RACK_WIDTH_RANGE.max)}
              onCommit={(v) => edit((r) => setCabinetSize(r, 'widthMm', Number(v)))}
            />
          </Field>
          <Field label="Depth (mm)" htmlFor={`rk-d-${rack.id}`}>
            <TextInput
              id={`rk-d-${rack.id}`}
              value={String(dims.depthMm)}
              validate={(v) => mmInput(v, RACK_DEPTH_RANGE.min, RACK_DEPTH_RANGE.max)}
              onCommit={(v) => edit((r) => setCabinetSize(r, 'depthMm', Number(v)))}
            />
          </Field>
        </div>
      )}
      <div className="row">
        <Field label="Rail depth (mm)" htmlFor={`rk-rail-${rack.id}`} hint={`${Math.round(range.min)}–${Math.round(range.max)} mm`}>
          <TextInput
            id={`rk-rail-${rack.id}`}
            value={rack.railDepthMm !== undefined ? String(rack.railDepthMm) : ''}
            placeholder={String(Math.round(dims.railDepthMm))}
            validate={(v) => v.trim() === '' || mmInput(v, range.min, range.max)}
            onCommit={(v) => edit((r) => (v.trim() === '' ? delete r.railDepthMm : void (r.railDepthMm = Number(v))))}
          />
        </Field>
        <Field label="Front setback (mm)" htmlFor={`rk-setback-${rack.id}`} hint="Door to front rail">
          <TextInput
            id={`rk-setback-${rack.id}`}
            value={rack.frontSetbackMm !== undefined ? String(rack.frontSetbackMm) : ''}
            placeholder={String(Math.round(dims.frontSetbackMm))}
            validate={(v) => v.trim() === '' || mmInput(v, 0, Math.round(dims.depthMm / 2))}
            onCommit={(v) =>
              edit((r) => {
                if (v.trim() === '') delete r.frontSetbackMm;
                else r.frontSetbackMm = Number(v);
                dropInvalidRailOverrides(r);
              })
            }
          />
        </Field>
      </div>
    </>
  );
}

function SlackField({ project }: { project: Project }) {
  const commit = useStore((s) => s.commit);
  return (
    <>
      <Field label="Cable slack" hint="Added to every routed cable for dressing. Devices that slide out add their own service loop.">
        <Select
          ariaLabel="Cable slack"
          value={project.cableSlackM ?? DEFAULT_CABLE_SLACK_M}
          onChange={(v) => commit((p) => void (p.cableSlackM = v))}
          options={[0, 0.3, 0.5, 1].map((n) => ({ value: n, label: `+${n} m` }))}
        />
      </Field>
      <Field
        label="Cables between racks"
        hint={project.cableRoute === 'underfloor' ? 'Down the rack and across under the raised floor.' : 'Up out of the rack and along the cable trays.'}
      >
        <Seg<CableRoute>
          ariaLabel="Cables between racks"
          value={project.cableRoute ?? 'overhead'}
          onChange={(v) =>
            commit((p) => {
              if (v === 'underfloor') p.cableRoute = v;
              else delete p.cableRoute;
            })
          }
          options={[
            { value: 'overhead', label: 'Overhead trays' },
            { value: 'underfloor', label: 'Under the floor' },
          ]}
        />
      </Field>
    </>
  );
}

const ROTATIONS: { value: RackRotation; label: string }[] = [
  { value: 0, label: 'Front faces down' },
  { value: 90, label: 'Front faces left' },
  { value: 180, label: 'Front faces up' },
  { value: 270, label: 'Front faces right' },
];

function RackInspector({ rack, project }: { rack: Rack; project: Project }) {
  const s = store.getState();
  const readOnly = useStore((st) => st.readOnly);
  const devices = devicesInRack(project, rack.id);
  const cables = project.connections.filter((c) => devices.some((d) => d.id === c.a.deviceId || d.id === c.b.deviceId)).length;
  const edit = (fn: (r: Rack) => void) => s.commit((p) => fn(p.racks.find((r) => r.id === rack.id)!));
  const f = footprint(rack);
  return (
    <>
      <Header title={rack.name} onClose={() => s.select(null)} />
      <RackFields rack={rack} project={project} />
      <Field label="Orientation on the floor plan">
        <Select<RackRotation> ariaLabel="Rack orientation" value={rack.rotation} onChange={(v) => edit((r) => void (r.rotation = v))} options={ROTATIONS} />
      </Field>
      <div className="row">
        <Field label="Position x (m)" htmlFor="rk-x">
          <TextInput
            id="rk-x"
            value={(rack.x / 1000).toFixed(2)}
            validate={(v) => Number.isFinite(Number(v))}
            onCommit={(v) => edit((r) => void (r.x = Math.round(Number(v) * 1000)))}
          />
        </Field>
        <Field label="Position y (m)" htmlFor="rk-y">
          <TextInput
            id="rk-y"
            value={(rack.y / 1000).toFixed(2)}
            validate={(v) => Number.isFinite(Number(v))}
            onCommit={(v) => edit((r) => void (r.y = Math.round(Number(v) * 1000)))}
          />
        </Field>
      </div>
      <dl className="kv">
        <dt>Devices</dt>
        <dd>{devices.length}</dd>
        <dt>Cables</dt>
        <dd>{cables}</dd>
        <dt>Footprint</dt>
        <dd>
          {f.w} × {f.d} mm
        </dd>
      </dl>
      {!readOnly && project.racks.length > 1 && (
        <button
          type="button"
          className="btn danger small"
          onClick={() => {
            if (devices.length && !window.confirm(`Delete ${rack.name} with its ${devices.length} device(s) and their cables?`)) return;
            s.commit((p) => void deleteRack(p, rack.id));
            s.select(null);
            s.toast('info', `Deleted ${rack.name}.`);
          }}
        >
          <Icon name="trash" size={14} /> Delete rack
        </button>
      )}
    </>
  );
}

function TrayInspector({ tray }: { tray: CableTray }) {
  const s = store.getState();
  const project = useStore((st) => st.project);
  const readOnly = useStore((st) => st.readOnly);
  const edit = (fn: (t: CableTray) => void) => s.commit((p) => fn(p.trays.find((t) => t.id === tray.id)!));
  return (
    <>
      <Header title={tray.name} onClose={() => s.select(null)} />
      <Field label="Name" htmlFor="tr-name">
        <TextInput id="tr-name" value={tray.name} onCommit={(v) => edit((t) => void (t.name = v.trim() || t.name))} />
      </Field>
      <Field
        label="Level"
        hint={
          trayInUse(tray, project.cableRoute)
            ? undefined
            : `Not used: the project runs cables between racks ${project.cableRoute === 'underfloor' ? 'under the floor' : 'overhead'} (Project settings).`
        }
      >
        <Seg<'overhead' | 'underfloor'>
          ariaLabel="Tray level"
          value={tray.level ?? 'overhead'}
          onChange={(v) =>
            edit((t) => {
              if (v === (t.level ?? 'overhead')) return;
              if (v === 'underfloor') {
                t.level = 'underfloor';
                t.heightMm = DEFAULT_UNDERFLOOR_TRAY_DEPTH_MM;
              } else {
                delete t.level;
                t.heightMm = defaultTrayHeightMm(store.getState().project.racks);
              }
            })
          }
          options={[
            { value: 'overhead', label: 'Overhead' },
            { value: 'underfloor', label: 'Under the floor' },
          ]}
        />
      </Field>
      <div className="row">
        {tray.level === 'underfloor' ? (
          <Field label="Depth below floor (mm)" htmlFor="tr-h">
            <TextInput
              key="under"
              id="tr-h"
              value={String(tray.heightMm)}
              validate={(v) => /^\d+$/.test(v) && Number(v) >= 50 && Number(v) <= 1500}
              onCommit={(v) => edit((t) => void (t.heightMm = Number(v)))}
            />
          </Field>
        ) : (
          <Field label="Height above floor (mm)" htmlFor="tr-h">
            <TextInput
              key="over"
              id="tr-h"
              value={String(tray.heightMm)}
              validate={(v) => /^\d+$/.test(v) && Number(v) >= 500 && Number(v) <= 6000}
              onCommit={(v) => edit((t) => void (t.heightMm = Number(v)))}
            />
          </Field>
        )}
        <Field label="Width">
          <Select
            ariaLabel="Tray width"
            value={tray.widthMm}
            onChange={(v) => edit((t) => void (t.widthMm = v))}
            options={(([100, 150, 200, 300, 450, 600] as number[]).includes(tray.widthMm)
              ? [100, 150, 200, 300, 450, 600]
              : [tray.widthMm, 100, 150, 200, 300, 450, 600]
            ).map((n) => ({ value: n, label: `${n} mm` }))}
          />
        </Field>
      </div>
      <dl className="kv">
        <dt>Length</dt>
        <dd>{trayLengthM(tray).toFixed(1)} m</dd>
        <dt>Points</dt>
        <dd>{tray.points.length}</dd>
      </dl>
      <p className="faint small">Drag the tray's points on the Floor plan to reshape it. Double-click a point to remove it.</p>
      {!readOnly && (
        <button
          type="button"
          className="btn danger small"
          onClick={() => {
            s.commit((p) => void (p.trays = p.trays.filter((t) => t.id !== tray.id)));
            s.select(null);
          }}
        >
          <Icon name="trash" size={14} /> Delete tray
        </button>
      )}
    </>
  );
}
