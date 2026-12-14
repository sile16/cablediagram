import { useEffect, useRef, useState } from 'react';
import type { AutoCableOptions } from '../model/types';
import { familyOf, parsePureUrl, PRD_UI, PureUrlError } from '../pure/url';
import { quickBuild } from '../state/quickBuild';
import {
  formToConfig,
  loadQuickBuildPrefs,
  networkOnly,
  QUICK_BUILD_PREFS_EVENT,
  saveQuickBuildPrefs,
  withNetworkFor,
  type QuickBuildForm,
} from '../state/quickBuildPrefs';
import { store, useStore } from '../state/store';
import { ModelPicker } from './ModelPicker';
import { Check, Field, Modal, Select, Seg, type Option } from './common';
import { DATA_MEDIA_OPTIONS } from './routingOptions';

export const QUICK_BUILD_EVENT = 'cablediagram:quick-build';

const PORT_LIMITS: Option<number>[] = [
  { value: 0, label: 'All eligible ports' },
  { value: 1, label: '1 per controller' },
  { value: 2, label: '2 per controller' },
  { value: 4, label: '4 per controller' },
  { value: 6, label: '6 per controller' },
];

const MEDIA = DATA_MEDIA_OPTIONS;

export function QuickBuild() {
  const [f, setF] = useState<QuickBuildForm>(loadQuickBuildPrefs);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const busy = useStore((s) => s.busy);
  const hasDevices = useStore((s) => s.project.devices.length > 0);

  const set = <K extends keyof QuickBuildForm>(k: K, v: QuickBuildForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const setAuto = <K extends keyof AutoCableOptions>(k: K, v: AutoCableOptions[K]) => setF((x) => ({ ...x, auto: { ...x.auto, [k]: v } }));

  const noStorage = f.storage === 'none';
  const modelMatch = /[?&]model=([^&#\s]+)/i.exec(f.url);
  const isFa = noStorage || !modelMatch || familyOf(modelMatch[1]!) === 'fa';
  const fcRelevant = isFa;

  const urlError = (() => {
    if (!f.url.trim()) return null;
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
    if (!noStorage && (!f.url.trim() || urlError)) {
      setError(urlError ?? 'Paste a purerackdiagram link first, or use its "Cable this rack" button.');
      return;
    }
    saveQuickBuildPrefs(f);
    const cfg = formToConfig(f);
    const s = store.getState();
    s.setBusy(noStorage ? 'Building the rack…' : 'Loading from purerackdiagram and cabling the rack…');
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

  // An incoming purerackdiagram link saved new settings: show them.
  useEffect(() => {
    const onPrefs = () => setF(loadQuickBuildPrefs());
    window.addEventListener(QUICK_BUILD_PREFS_EVENT, onPrefs);
    return () => window.removeEventListener(QUICK_BUILD_PREFS_EVENT, onPrefs);
  }, []);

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

  return (
    <div className="panel-body" data-testid="quick-build">
      <p className="muted small" style={{ marginTop: 0, lineHeight: 1.45 }}>
        Bring in the storage from purerackdiagram, or start with just the network, and pick the switches. Every port is placed and cabled automatically. You can
        then add devices, move ports, rename devices and export the port map.
      </p>

      <div className="section">
        <h3>
          <span className="num">1</span> Storage
        </h3>
        <Field label="Storage">
          <Seg
            ariaLabel="Storage"
            value={f.storage}
            onChange={(v) => setF((x) => (v === 'none' ? networkOnly(x) : { ...x, storage: 'prd' }))}
            options={[
              { value: 'prd', label: 'purerackdiagram' },
              { value: 'none', label: 'Network only' },
            ]}
          />
        </Field>
        {noStorage ? (
          <div className="hint" data-testid="qb-no-storage">
            Builds just the top-of-rack equipment below, cabling the switches&apos; management ports. Add servers or storage later from Devices, or with a
            purerackdiagram link.
          </div>
        ) : (
          <>
            <Field
              label="purerackdiagram link"
              htmlFor="qb-url"
              hint={
                <>
                  Design the FlashArray or FlashBlade in{' '}
                  <a href={PRD_UI} target="_blank" rel="noreferrer">
                    purerackdiagram
                  </a>{' '}
                  and click <strong>Cable this rack</strong>, or paste the image URL shown under its diagram here.
                </>
              }
            >
              <textarea
                id="qb-url"
                className={`input mono${urlError ? ' invalid' : ''}`}
                rows={3}
                value={f.url}
                placeholder="https://…/rackdiagram?model=fa-x70r4&protocol=fc&…"
                onChange={(e) => {
                  const url = e.target.value;
                  setF((x) => withNetworkFor(x, url));
                }}
              />
              {urlError && <div className="note error">{urlError}</div>}
            </Field>
            <a className="btn small" href={PRD_UI} target="_blank" rel="noreferrer" data-testid="open-prd">
              Open purerackdiagram ↗
            </a>
            <Field label="Number of identical systems">
              <Seg
                ariaLabel="Number of systems"
                value={f.arrayCount}
                onChange={(v) => set('arrayCount', v)}
                options={[1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }))}
              />
            </Field>
          </>
        )}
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
          {!noStorage && (
            <Field label="Cables per controller">
              <Seg
                ariaLabel="Management cables per controller"
                value={f.auto.mgmtPerController}
                onChange={(v) => setAuto('mgmtPerController', v)}
                options={[1, 2].map((n) => ({ value: n as 1 | 2, label: String(n) }))}
              />
            </Field>
          )}
        </div>
        {f.mgmtCount > 0 && (
          <>
            <ModelPicker role="mgmt" ariaLabel="Management switch model" value={f.mgmtModel} onChange={(v) => set('mgmtModel', v)} />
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
                {!noStorage && (
                  <Field label="FC ports">
                    <Select
                      ariaLabel="FC ports per controller"
                      value={f.auto.fcPortsPerController}
                      onChange={(v) => setAuto('fcPortsPerController', v)}
                      options={PORT_LIMITS}
                    />
                  </Field>
                )}
              </div>
              {f.sanKind === 'fc-switch' ? (
                <ModelPicker key="fc" role="fc" ariaLabel="FC switch model" value={f.fcModel} onChange={(v) => set('fcModel', v)} />
              ) : (
                <ModelPicker key="patch" role="patch" ariaLabel="Patch panel model" value={f.patchModel} onChange={(v) => set('patchModel', v)} />
              )}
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
          {!noStorage && (
            <Field label="Data ports">
              <Select
                ariaLabel="Ethernet ports per controller"
                value={f.auto.ethPortsPerController}
                onChange={(v) => setAuto('ethPortsPerController', v)}
                options={PORT_LIMITS}
              />
            </Field>
          )}
        </div>
        {f.dataCount > 0 && (
          <>
            <ModelPicker role="data" ariaLabel="Data switch model" value={f.dataModel} onChange={(v) => set('dataModel', v)} />
            {!noStorage && (
              <>
                <div className="hint">SFP ports land on QSFP-only switches as breakouts; 100G ports break out of 400G / 800G OSFP ports.</div>
                <Check checked={f.auto.includeReplication} onChange={(v) => setAuto('includeReplication', v)}>
                  Cable replication ports
                </Check>
              </>
            )}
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
        {!noStorage && (
          <Check checked={f.auto.includeShelf} onChange={(v) => setAuto('includeShelf', v)}>
            Cable expansion shelves
          </Check>
        )}
        <Check checked={f.cableManagers} onChange={(v) => set('cableManagers', v)}>
          Horizontal cable manager below each switch and patch panel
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
          {noStorage ? 'Build network rack' : <>Build &amp; auto-cable rack</>}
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
