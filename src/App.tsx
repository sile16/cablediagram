import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { devicesInRack } from './model/racks';
import type { RackRotation } from './model/types';
import { deleteRack } from './state/operations';
import { downloadText, FILE_EXTENSION, safeFilename, serializeProject } from './state/persistence';
import { makeEditableCopy } from './state/session';
import { store, useStore, type MainView } from './state/store';
import { Icon, Spinner } from './ui/common';
import { DevicesPanel } from './ui/DevicesPanel';
import { DiagramCanvas } from './ui/diagram/DiagramCanvas';
import { FloorPlan } from './ui/floor/FloorPlan';
import { useIssues } from './ui/hooks';
import { Inspector } from './ui/Inspector';
import { LayersPanel } from './ui/LayersPanel';
import { QUICK_BUILD_EVENT, QuickBuild } from './ui/QuickBuild';
import { BomView, IssuesView, PortMapView } from './ui/TableViews';
import { TopBar } from './ui/TopBar';
import { IncomingDialog } from './ui/IncomingDialog';
import { PRD_UI } from './pure/url';
import { loadQuickBuildPrefs, networkOnly, saveQuickBuildPrefs } from './state/quickBuildPrefs';

type LeftTab = 'build' | 'devices' | 'layers';

// three.js is only downloaded when the 3D tab is opened.
import { setFavicon } from './ui/favicon';

const Rack3DView = lazy(() => import('./ui/three/Rack3DView'));

export default function App() {
  const svgRef = useRef<SVGSVGElement>(null);
  const mainView = useStore((s) => s.mainView);
  const hasDevices = useStore((s) => s.project.devices.length > 0);
  const connectFrom = useStore((s) => s.connectFrom);
  const tool = useStore((s) => s.tool);
  const busy = useStore((s) => s.busy);
  const readOnly = useStore((s) => s.readOnly);
  const toasts = useStore((s) => s.toasts);
  const issues = useIssues();
  const [chosenLeftTab, setLeftTab] = useState<LeftTab>(() => (store.getState().project.devices.length ? 'devices' : 'build'));
  // Quick build edits the rack, so a view-only link shows the device list instead.
  const leftTab: LeftTab = readOnly && chosenLeftTab === 'build' ? 'devices' : chosenLeftTab;
  const leftTabs: [LeftTab, string][] = [
    ['build', 'Quick build'],
    ['devices', 'Devices'],
    ['layers', 'Layers'],
  ];
  const [leftOpen, setLeftOpen] = useState(true);
  const selection = useStore((s) => s.selection);
  // The inspector stays hidden only until something new is selected.
  const [rightClosedAt, setRightClosedAt] = useState<{ sel: typeof selection } | null>(null);
  const rightOpen = !rightClosedAt || rightClosedAt.sel !== selection;
  const toggleRight = () => setRightClosedAt(rightOpen ? { sel: selection } : null);
  // Panels changed the canvas size: re-fit.
  useEffect(() => {
    if (hasDevices) store.getState().requestFit();
  }, [leftOpen, rightOpen, hasDevices]);

  useKeyboardShortcuts();
  useEffect(() => setFavicon(mainView), [mainView]);

  const errors = issues.filter((i) => i.severity === 'error').length;
  const tabs: { id: MainView; label: string; badge?: React.ReactNode }[] = [
    { id: 'diagram', label: 'Rack diagram' },
    { id: 'floor', label: 'Floor plan' },
    { id: '3d', label: '3D model' },
    { id: 'portmap', label: 'Port map' },
    { id: 'bom', label: 'Bill of materials' },
    {
      id: 'issues',
      label: 'Issues',
      badge: issues.length ? <span className={`badge ${errors ? 'error' : 'warn'}`}>{issues.length}</span> : null,
    },
  ];

  return (
    <div className={`app${leftOpen ? '' : ' left-collapsed'}${rightOpen ? '' : ' right-collapsed'}`}>
      <TopBar svgRef={svgRef} />

      <aside className="left" aria-label="Build and devices">
        <div className="tabs" role="tablist">
          {leftTabs
            .filter(([id]) => !readOnly || id !== 'build')
            .map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={leftTab === id}
                className={`tab${leftTab === id ? ' active' : ''}`}
                onClick={() => setLeftTab(id)}
                data-testid={`left-tab-${id}`}
              >
                {label}
              </button>
            ))}
        </div>
        {leftTab === 'build' && <QuickBuild />}
        {leftTab === 'devices' && <DevicesPanel />}
        {leftTab === 'layers' && <LayersPanel />}
      </aside>

      <main className="main">
        {readOnly && (
          <div className="view-banner" role="status" data-testid="view-banner">
            <Icon name="eye" size={16} />
            <span>
              <strong>Viewing a shared rack — read only.</strong>{' '}
              <span className="muted">Changes can’t be made here, and your own saved rack is untouched.</span>
            </span>
            <button type="button" className="btn small primary" onClick={makeEditableCopy} data-testid="make-editable-copy">
              Make an editable copy
            </button>
          </div>
        )}
        <div className="main-tabs" role="tablist">
          <button
            type="button"
            className="panel-toggle"
            onClick={() => setLeftOpen((v) => !v)}
            aria-label={leftOpen ? 'Hide left panel' : 'Show left panel'}
            aria-pressed={leftOpen}
            title={leftOpen ? 'Hide left panel' : 'Show left panel'}
          >
            <Icon name="panelLeft" size={16} />
          </button>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={mainView === t.id}
              className={`tab${mainView === t.id ? ' active' : ''}`}
              onClick={() => store.getState().setMainView(t.id)}
              data-testid={`main-tab-${t.id}`}
            >
              {t.label} {t.badge}
            </button>
          ))}
          <div className="right-tools">
            <button
              type="button"
              className="panel-toggle"
              onClick={toggleRight}
              aria-label={rightOpen ? 'Hide inspector' : 'Show inspector'}
              aria-pressed={rightOpen}
              title={rightOpen ? 'Hide inspector' : 'Show inspector'}
            >
              <Icon name="panelRight" size={16} />
            </button>
          </div>
        </div>
        <div className="main-content">
          {mainView === 'diagram' && (
            <>
              <DiagramCanvas svgRef={svgRef} />
              {tool === 'connect' && (
                <div className="canvas-banner">
                  <Icon name="cable" size={15} />
                  {connectFrom ? 'Now click the port to connect to.' : 'Click the first port of the new cable.'}
                  <button type="button" onClick={() => store.getState().setTool('select')}>
                    Done
                  </button>
                </div>
              )}
              {!hasDevices && !readOnly && (
                <div className="empty-state">
                  <div className="empty-card">
                    <Icon name="rack" size={36} color="#fe5000" />
                    <h2>Build a rack in a few clicks</h2>
                    <p>
                      Design the FlashArray or FlashBlade in purerackdiagram and click <strong>Cable this rack</strong>: it opens here, placed and cabled to
                      your switches. Or paste a purerackdiagram link into <strong>Quick build</strong> on the left, or start with just the top-of-rack network
                      and add the rest later.
                    </p>
                    <div className="btn-row" style={{ justifyContent: 'center' }}>
                      <a className="btn primary" href={PRD_UI} target="_blank" rel="noreferrer" data-testid="empty-prd">
                        Open purerackdiagram ↗
                      </a>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setLeftOpen(true);
                          setLeftTab('build');
                          const prefs = loadQuickBuildPrefs();
                          if (prefs.url.trim()) {
                            // Build from the link, even if the form was last set to network only.
                            if (prefs.storage !== 'prd') saveQuickBuildPrefs({ ...prefs, storage: 'prd' }, true);
                            // Let the panel mount before asking it to build.
                            setTimeout(() => window.dispatchEvent(new Event(QUICK_BUILD_EVENT)), 0);
                          } else {
                            setTimeout(() => document.getElementById('qb-url')?.focus(), 0);
                          }
                        }}
                        data-testid="empty-build"
                      >
                        {loadQuickBuildPrefs().url.trim() ? 'Build with the last link' : 'Paste a link'}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          saveQuickBuildPrefs(networkOnly(loadQuickBuildPrefs()), true);
                          setLeftOpen(true);
                          setLeftTab('build');
                        }}
                        data-testid="empty-network-only"
                      >
                        Network only
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
          {mainView === 'floor' && <FloorPlan />}
          {mainView === '3d' &&
            (hasDevices ? (
              <Suspense
                fallback={
                  <div className="rack3d-loading">
                    <Spinner /> Generating 3D model…
                  </div>
                }
              >
                <Rack3DView />
              </Suspense>
            ) : (
              <div className="rack3d-unsupported">
                <Icon name="rack" size={32} />
                <p>Build or add devices first; the 3D model is generated from the finished rack.</p>
              </div>
            ))}
          {mainView === 'portmap' && <PortMapView />}
          {mainView === 'bom' && <BomView />}
          {mainView === 'issues' && <IssuesView />}
        </div>
      </main>

      <aside className="right" aria-label="Inspector">
        <div className="tabs">
          <span className="tab active">Inspector</span>
        </div>
        {readOnly ? (
          // A disabled fieldset turns every control in the inspector read-only while keeping the details visible.
          <fieldset disabled className="readonly-fieldset" aria-label="Details (read only)">
            <Inspector />
          </fieldset>
        ) : (
          <Inspector />
        )}
      </aside>

      <IncomingDialog />
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            <span>{t.message}</span>
            <button type="button" aria-label="Dismiss" onClick={() => store.getState().dismissToast(t.id)}>
              ✕
            </button>
          </div>
        ))}
      </div>
      {busy && (
        <div className="busy" role="alert" aria-busy="true">
          <div className="busy-card">
            <Spinner />
            {busy}
          </div>
        </div>
      )}
    </div>
  );
}

function useKeyboardShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = store.getState();
      const mod = e.metaKey || e.ctrlKey;
      const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        downloadText(`${safeFilename(s.project.name)}${FILE_EXTENSION}`, serializeProject(s.project), 'application/json');
        return;
      }
      if (typing) return;
      if (document.querySelector('.modal-back')) return;
      // View-only links: navigation shortcuts only.
      if (s.readOnly && (mod || ['Delete', 'Backspace', 'v', 'V', 'c', 'C'].includes(e.key))) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
        return;
      }
      if (mod || e.altKey) return;
      switch (e.key) {
        case 'Escape':
          if (s.connectFrom) s.setConnectFrom(null);
          else if (s.tool === 'connect') s.setTool('select');
          else s.select(null);
          break;
        case 'Delete':
        case 'Backspace': {
          // Only when the diagram, a table or nothing in particular has focus — not a tab or button.
          const target = e.target as HTMLElement;
          if (target !== document.body && !target.closest('[data-testid="diagram"], [data-testid="floorplan"], .table-wrap, [role="listbox"]')) break;
          const sel = s.selection;
          if (sel?.type === 'connection') {
            s.commit((p) => void (p.connections = p.connections.filter((c) => c.id !== sel.id)));
            s.select(null);
          } else if (sel?.type === 'device') {
            const d = s.project.devices.find((x) => x.id === sel.id);
            s.commit((p) => {
              p.devices = p.devices.filter((x) => x.id !== sel.id);
              p.connections = p.connections.filter((c) => c.a.deviceId !== sel.id && c.b.deviceId !== sel.id);
            });
            s.select(null);
            if (d) s.toast('info', `Deleted ${d.name}. Undo with Ctrl/⌘+Z.`);
          } else if (sel?.type === 'tray') {
            s.commit((p) => void (p.trays = p.trays.filter((t) => t.id !== sel.id)));
            s.select(null);
          } else if (sel?.type === 'rack') {
            const r = s.project.racks.find((x) => x.id === sel.id);
            const n = devicesInRack(s.project, sel.id).length;
            if (!r || s.project.racks.length < 2) break;
            if (n && !window.confirm(`Delete ${r.name} with its ${n} device(s) and their cables?`)) break;
            s.commit((p) => void deleteRack(p, sel.id));
            s.select(null);
            s.toast('info', `Deleted ${r.name}. Undo with Ctrl/⌘+Z.`);
          }
          e.preventDefault();
          break;
        }
        case 'v':
        case 'V':
          s.setTool('select');
          break;
        case 'c':
        case 'C':
          s.setTool('connect');
          break;
        case 'r':
        case 'R': {
          const sel = s.selection;
          if (s.mainView === 'floor') {
            if (sel?.type === 'rack')
              s.commit((p) => {
                const r = p.racks.find((x) => x.id === sel.id);
                if (r) r.rotation = ((r.rotation + 90) % 360) as RackRotation;
              });
            break;
          }
          s.setView({ face: s.project.view.face === 'rear' ? 'front' : 'rear' });
          break;
        }
        case 'f':
        case 'F':
          s.requestFit();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
