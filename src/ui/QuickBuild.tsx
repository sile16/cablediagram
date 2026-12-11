import { useEffect, useRef, useState } from 'react';
import { modelsForRole } from '../catalog/devices';
import { DEFAULT_AUTO_OPTIONS, type AutoCableOptions } from '../model/types';
import { FA_ADDON_CARDS, FA_MODELS, FB_MODELS, parsePureUrl, PureUrlError } from '../pure/url';
import { quickBuild, type QuickBuildConfig } from '../state/quickBuild';
import { store, useStore } from '../state/store';
import { Check, Field, Modal, Select, Seg, type Option } from './common';
import { DATA_MEDIA_OPTIONS } from './routingOptions';

const PREFS_KEY = 'cablediagram:quickbuild:v1';

/** Dispatch on window to run Quick build with the panel's current settings. */
export const QUICK_BUILD_EVENT = 'cablediagram:quick-build';

type StorageSource = 'fa' | 'fb' | 'url';

interface Form {
  projectName: string;
  rackHeight: number;
  source: StorageSource;
  faModel: string;
  protocol: 'fc' | 'eth';
  addoncards: string[];
  datapacks: string;
  fbModel: string;
  blades: number;
  dfmCount: number;
  dfmSize: string;
  xfm: boolean;
  url: string;
  arrayCount: number;
  mgmtCount: 0 | 1 | 2;
  mgmtModel: string;
  sanKind: 'none' | 'fc-switch' | 'patch';
  sanCount: 1 | 2;
  fcModel: string;
  patchModel: string;
  dataCount: 0 | 1 | 2;
  dataModel: string;
  auto: AutoCableOptions;
}

const DEFAULT_FORM: Form = {
  projectName: 'New rack',
  rackHeight: 42,
  source: 'fa',
  faModel: 'fa-x70r4',
  protocol: 'fc',
  addoncards: [],
  datapacks: '',
  fbModel: 'fb-s200r2',
  blades: 10,
  dfmCount: 2,
  dfmSize: '48',
  xfm: false,
  url: '',
  arrayCount: 1,
  mgmtCount: 2,
  mgmtModel: 'mgmt-48x1g-4x10g',
  sanKind: 'fc-switch',
  sanCount: 2,
  fcModel: 'fc-48x32g',
  patchModel: 'pp-24lc',
  dataCount: 2,
  dataModel: 'eth-48x25g-8x100g',
  auto: { ...DEFAULT_AUTO_OPTIONS },
};

function loadPrefs(): Form {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_FORM;
    const v = JSON.parse(raw) as Partial<Form>;
    return { ...DEFAULT_FORM, ...v, auto: { ...DEFAULT_AUTO_OPTIONS, ...(v.auto ?? {}) } };
  } catch {
    return DEFAULT_FORM;
  }
}

const modelOptions = (role: Parameters<typeof modelsForRole>[0]): Option<string>[] => modelsForRole(role).map((m) => ({ value: m.id, label: m.label }));

const PORT_LIMITS: Option<number>[] = [
  { value: 0, label: 'All eligible ports' },
  { value: 1, label: '1 per controller' },
  { value: 2, label: '2 per controller' },
  { value: 4, label: '4 per controller' },
  { value: 6, label: '6 per controller' },
];

const MEDIA = DATA_MEDIA_OPTIONS;

export function QuickBuild() {
  const [f, setF] = useState<Form>(loadPrefs);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const busy = useStore((s) => s.busy);
  const hasDevices = useStore((s) => s.project.devices.length > 0);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const setAuto = <K extends keyof AutoCableOptions>(k: K, v: AutoCableOptions[K]) => setF((x) => ({ ...x, auto: { ...x.auto, [k]: v } }));

  const isFa = f.source === 'fa' || (f.source === 'url' && !/model=fb/i.test(f.url));
  const fcRelevant = f.source !== 'fb';

  const onSourceChange = (source: StorageSource) => {
    setF((x) => ({
      ...x,
      source,
      // Sensible network defaults per product.
      ...(source === 'fb' ? { sanKind: 'none' as const, dataModel: 'eth-32x100g' } : {}),
      ...(source === 'fa' && x.protocol === 'fc' ? { sanKind: 'fc-switch' as const } : {}),
    }));
  };

  const onProtocol = (protocol: 'fc' | 'eth') => {
    setF((x) => ({ ...x, protocol, sanKind: protocol === 'fc' ? 'fc-switch' : 'none' }));
  };

  const urlError = (() => {
    if (f.source !== 'url' || !f.url.trim()) return null;
    try {
      parsePureUrl(f.url);
      return null;
    } catch (e) {
      return e instanceof PureUrlError ? e.message : 'Invalid URL.';
    }
  })();

  const build = async () => {
    setConfirm(false);
    setError(null);
    if (f.source === 'url' && (!f.url.trim() || urlError)) {
      setError(urlError ?? 'Paste a purerackdiagram link first.');
      return;
    }
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(f));
    } catch {
      // ignore
    }
    const storage: QuickBuildConfig['storage'] =
      f.source === 'fa'
        ? { source: 'fa', model: f.faModel, protocol: f.protocol, addoncards: f.addoncards.join(','), datapacks: f.datapacks }
        : f.source === 'fb'
          ? { source: 'fb', model: f.fbModel, blades: f.blades, dfmCount: f.dfmCount, dfmSize: f.dfmSize, xfm: f.xfm }
          : { source: 'url', url: f.url };
    const cfg: QuickBuildConfig = {
      projectName: f.projectName,
      rackHeight: f.rackHeight,
      storage,
      arrayCount: f.arrayCount,
      mgmt: { count: f.mgmtCount, model: f.mgmtModel },
      san: { kind: fcRelevant ? f.sanKind : 'none', count: f.sanCount, model: f.sanKind === 'patch' ? f.patchModel : f.fcModel },
      data: { count: f.dataCount, model: f.dataModel },
      auto: f.auto,
    };
    const s = store.getState();
    s.setBusy('Loading from purerackdiagram and cabling the rack…');
    try {
      const r = await quickBuild(cfg);
      s.replaceProject(r.project);
      s.setMainView('diagram');
      const links = r.project.connections.length;
      s.toast(
        r.notes.length ? 'info' : 'success',
        `Built ${r.project.devices.length} devices with ${links} cables.${r.notes.length ? ' ' + r.notes.join(' ') : ''}`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      s.setBusy(null);
    }
  };

  // The empty-state call to action builds with the current settings.
  const buildRef = useRef(build);
  useEffect(() => {
    buildRef.current = build;
  });
  useEffect(() => {
    const onRequest = () => void buildRef.current();
    window.addEventListener(QUICK_BUILD_EVENT, onRequest);
    return () => window.removeEventListener(QUICK_BUILD_EVENT, onRequest);
  }, []);

  const toggleCard = (card: string) => set('addoncards', f.addoncards.includes(card) ? f.addoncards.filter((c) => c !== card) : [...f.addoncards, card]);

  return (
    <div className="panel-body" data-testid="quick-build">
      <p className="muted small" style={{ marginTop: 0, lineHeight: 1.45 }}>
        Pick the storage and network. Every port is placed and cabled automatically. You can then move ports, rename devices and export the port map.
      </p>

      <div className="section">
        <h3>
          <span className="num">1</span> Storage
        </h3>
        <Field label="Source">
          <Seg<StorageSource>
            ariaLabel="Storage source"
            value={f.source}
            onChange={onSourceChange}
            options={[
              { value: 'fa', label: 'FlashArray' },
              { value: 'fb', label: 'FlashBlade' },
              { value: 'url', label: 'Paste link', title: 'Paste a purerackdiagram share link' },
            ]}
          />
        </Field>
        {f.source === 'fa' && (
          <>
            <div className="row">
              <Field label="Model" htmlFor="qb-fa-model">
                <Select
                  id="qb-fa-model"
                  value={f.faModel}
                  onChange={(v) => set('faModel', v)}
                  options={FA_MODELS.flatMap((g) => g.models.map((m) => ({ value: m, label: m.toUpperCase(), group: g.group })))}
                />
              </Field>
              <Field label="Host protocol">
                <Seg
                  ariaLabel="Host protocol"
                  value={f.protocol}
                  onChange={onProtocol}
                  options={[
                    { value: 'fc', label: 'FC' },
                    { value: 'eth', label: 'Ethernet' },
                  ]}
                />
              </Field>
            </div>
            <Field label="Add-on cards (optional)" hint="Adds PCIe cards on top of the model defaults, same as purerackdiagram.">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {FA_ADDON_CARDS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`chip${f.addoncards.includes(c) ? '' : ' off'}`}
                    aria-pressed={f.addoncards.includes(c)}
                    onClick={() => toggleCard(c)}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Datapacks (optional)" hint='Leave blank for the default. Use "-" to add shelves, e.g. 63-63.' htmlFor="qb-dp">
              <input id="qb-dp" className="input mono" value={f.datapacks} placeholder="default" onChange={(e) => set('datapacks', e.target.value)} />
            </Field>
          </>
        )}
        {f.source === 'fb' && (
          <>
            <Field label="Model" htmlFor="qb-fb-model">
              <Select
                id="qb-fb-model"
                value={f.fbModel}
                onChange={(v) => set('fbModel', v)}
                options={FB_MODELS.map((m) => ({ value: m, label: m.toUpperCase() }))}
              />
            </Field>
            <div className="row">
              <Field label="Blades" htmlFor="qb-blades">
                <input
                  id="qb-blades"
                  className="input"
                  type="number"
                  min={7}
                  max={10 * 10}
                  value={f.blades}
                  onChange={(e) => set('blades', Math.max(1, Number(e.target.value) || 7))}
                />
              </Field>
              <Field label="DFMs / blade">
                <Select
                  ariaLabel="DFMs per blade"
                  value={f.dfmCount}
                  onChange={(v) => set('dfmCount', v)}
                  options={[1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }))}
                />
              </Field>
              <Field label="DFM TB">
                <Select
                  ariaLabel="DFM size"
                  value={f.dfmSize}
                  onChange={(v) => set('dfmSize', v)}
                  options={['24', '37.5', '48', '75', '150', '300'].map((n) => ({ value: n, label: n }))}
                />
              </Field>
            </div>
            <Check checked={f.xfm} onChange={(v) => set('xfm', v)}>
              External fabric modules (XFM pair)
            </Check>
          </>
        )}
        {f.source === 'url' && (
          <Field
            label="purerackdiagram link"
            htmlFor="qb-url"
            hint={<>Build the device in purerackdiagram, then copy the image URL shown under the diagram. Front-face links are fine: both faces are loaded.</>}
          >
            <textarea
              id="qb-url"
              className={`input mono${urlError ? ' invalid' : ''}`}
              rows={3}
              value={f.url}
              placeholder="https://…/rackdiagram?model=fa-x70r4&protocol=fc&…"
              onChange={(e) => set('url', e.target.value)}
            />
            {urlError && <div className="note error">{urlError}</div>}
          </Field>
        )}
        <Field label="Number of identical systems">
          <Seg
            ariaLabel="Number of systems"
            value={f.arrayCount}
            onChange={(v) => set('arrayCount', v)}
            options={[1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }))}
          />
        </Field>
      </div>

      <div className="section">
        <h3>
          <span className="num">2</span> Management (1GbE)
        </h3>
        <div className="row">
          <Field label="Switches">
            <Seg
              ariaLabel="Management switches"
              value={f.mgmtCount}
              onChange={(v) => set('mgmtCount', v)}
              options={[0, 1, 2].map((n) => ({ value: n as 0 | 1 | 2, label: String(n) }))}
            />
          </Field>
          <Field label="Cables per controller">
            <Seg
              ariaLabel="Management cables per controller"
              value={f.auto.mgmtPerController}
              onChange={(v) => setAuto('mgmtPerController', v)}
              options={[1, 2].map((n) => ({ value: n as 1 | 2, label: String(n) }))}
            />
          </Field>
        </div>
        {f.mgmtCount > 0 && (
          <>
            <Field label="Model">
              <Select ariaLabel="Management switch model" value={f.mgmtModel} onChange={(v) => set('mgmtModel', v)} options={modelOptions('mgmt')} />
            </Field>
            <Check checked={f.auto.switchMgmt} onChange={(v) => setAuto('switchMgmt', v)}>
              Cable FC switch mgmt ports
            </Check>
            <Check checked={f.auto.dataSwitchMgmt} onChange={(v) => setAuto('dataSwitchMgmt', v)}>
              Cable Ethernet switch mgmt ports
            </Check>
          </>
        )}
      </div>

      {fcRelevant && (
        <div className="section">
          <h3>
            <span className="num">3</span> SAN (Fibre Channel)
          </h3>
          <Field label="Connect FC ports to">
            <Seg
              ariaLabel="SAN connection"
              value={f.sanKind}
              onChange={(v) => set('sanKind', v)}
              options={[
                { value: 'none', label: 'Nothing' },
                { value: 'fc-switch', label: 'FC switches' },
                { value: 'patch', label: 'Patch panel' },
              ]}
            />
          </Field>
          {f.sanKind !== 'none' && (
            <>
              <div className="row">
                <Field label="Count">
                  <Seg
                    ariaLabel="SAN device count"
                    value={f.sanCount}
                    onChange={(v) => set('sanCount', v)}
                    options={[1, 2].map((n) => ({ value: n as 1 | 2, label: n === 2 ? '2 (A/B)' : '1' }))}
                  />
                </Field>
                <Field label="FC ports">
                  <Select
                    ariaLabel="FC ports per controller"
                    value={f.auto.fcPortsPerController}
                    onChange={(v) => setAuto('fcPortsPerController', v)}
                    options={PORT_LIMITS}
                  />
                </Field>
              </div>
              <Field label="Model">
                {f.sanKind === 'fc-switch' ? (
                  <Select ariaLabel="FC switch model" value={f.fcModel} onChange={(v) => set('fcModel', v)} options={modelOptions('fc')} />
                ) : (
                  <Select ariaLabel="Patch panel model" value={f.patchModel} onChange={(v) => set('patchModel', v)} options={modelOptions('patch')} />
                )}
              </Field>
            </>
          )}
          {!isFa && <div className="note">This system has no FC ports.</div>}
        </div>
      )}

      <div className="section">
        <h3>
          <span className="num">{fcRelevant ? 4 : 3}</span> Data network (Ethernet)
        </h3>
        <div className="row">
          <Field label="Switches">
            <Seg
              ariaLabel="Data switches"
              value={f.dataCount}
              onChange={(v) => set('dataCount', v)}
              options={[0, 1, 2].map((n) => ({ value: n as 0 | 1 | 2, label: String(n) }))}
            />
          </Field>
          <Field label="Data ports">
            <Select
              ariaLabel="Ethernet ports per controller"
              value={f.auto.ethPortsPerController}
              onChange={(v) => setAuto('ethPortsPerController', v)}
              options={PORT_LIMITS}
            />
          </Field>
        </div>
        {f.dataCount > 0 && (
          <>
            <Field label="Model" hint="SFP ports land on QSFP-only switches as 4× breakouts.">
              <Select ariaLabel="Data switch model" value={f.dataModel} onChange={(v) => set('dataModel', v)} options={modelOptions('data')} />
            </Field>
            <Check checked={f.auto.includeReplication} onChange={(v) => setAuto('includeReplication', v)}>
              Cable replication ports
            </Check>
          </>
        )}
      </div>

      <div className="section">
        <h3>
          <span className="num">{fcRelevant ? 5 : 4}</span> Media &amp; rack
        </h3>
        <Field label="Ethernet data media">
          <Select ariaLabel="Ethernet data media" value={f.auto.dataMedia} onChange={(v) => setAuto('dataMedia', v)} options={MEDIA} />
        </Field>
        <div className="row">
          <Field label="Fiber">
            <Select
              ariaLabel="Fiber grade"
              value={f.auto.fiber}
              onChange={(v) => setAuto('fiber', v)}
              options={[
                { value: 'om4', label: 'OM4' },
                { value: 'om3', label: 'OM3' },
                { value: 'om5', label: 'OM5' },
                { value: 'os2', label: 'OS2 (SMF)' },
              ]}
            />
          </Field>
          <Field label="Copper">
            <Select
              ariaLabel="Copper cable"
              value={f.auto.copper}
              onChange={(v) => setAuto('copper', v)}
              options={[
                { value: 'cat6', label: 'Cat6' },
                { value: 'cat6a', label: 'Cat6A' },
              ]}
            />
          </Field>
        </div>
        <Check checked={f.auto.includeShelf} onChange={(v) => setAuto('includeShelf', v)}>
          Cable expansion shelves
        </Check>
        <div className="row">
          <Field label="Project name" htmlFor="qb-name">
            <input id="qb-name" className="input" value={f.projectName} onChange={(e) => set('projectName', e.target.value)} />
          </Field>
          <Field label="Rack height">
            <Select
              ariaLabel="Rack height"
              value={f.rackHeight}
              onChange={(v) => set('rackHeight', v)}
              options={[24, 42, 45, 48, 52].map((n) => ({ value: n, label: `${n}U` }))}
            />
          </Field>
        </div>
      </div>

      <div className="qb-footer">
        {error && (
          <div className="note error" role="alert">
            {error}
          </div>
        )}
        <button
          type="button"
          className="btn primary block"
          disabled={!!busy}
          onClick={() => (hasDevices ? setConfirm(true) : void build())}
          data-testid="build-rack"
        >
          Build &amp; auto-cable rack
        </button>
      </div>

      {confirm && (
        <Modal
          title="Replace the current rack?"
          onClose={() => setConfirm(false)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button type="button" className="btn primary" onClick={() => void build()}>
                Replace rack
              </button>
            </>
          }
        >
          Building replaces the devices and cables in the current project. You can undo this with Ctrl/⌘+Z, or save the current project first from the File
          menu.
        </Modal>
      )}
    </div>
  );
}
