import { CATEGORIES } from '../catalog/categories';
import { useCallback, useRef, useState } from 'react';
import { buildExportSvg, svgToPng } from '../export/image';
import { bomCsv, portMapCsv } from '../export/portmap';
import { computeScene } from '../layout/router';
import { downloadBlob, downloadText, FILE_EXTENSION, parseProject, safeFilename, serializeProject } from '../state/persistence';
import { deleteCurrentProject, newProject, openAsNewProject } from '../state/projects';
import { ProjectsDialog } from './ProjectsDialog';
import { store, useStore } from '../state/store';
import { Icon, Modal, Select, TextInput } from './common';
import { useClickOutside } from './useClickOutside';
import { ROUTING_OPTIONS } from './routingOptions';
import { ShareDialog } from './ShareDialog';

function Menu({
  label,
  icon,
  children,
  testId,
}: {
  label: string;
  icon: Parameters<typeof Icon>[0]['name'];
  children: (close: () => void) => React.ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickOutside(close, open);
  return (
    <div className="menu" ref={ref}>
      <button type="button" className="tb-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid={testId}>
        <Icon name={icon} size={15} />
        <span className="tb-label">{label}</span>
        <Icon name="chevron" size={13} />
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {children(close)}
        </div>
      )}
    </div>
  );
}

export function TopBar({ svgRef }: { svgRef: React.RefObject<SVGSVGElement | null> }) {
  const project = useStore((s) => s.project);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const tool = useStore((s) => s.tool);
  const images = useStore((s) => s.images);
  const readOnly = useStore((s) => s.readOnly);
  const fileRef = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [projects, setProjects] = useState(false);
  const [help, setHelp] = useState(false);
  const [sharing, setSharing] = useState(false);
  const s = store.getState();

  const exportImage = async (kind: 'svg' | 'png') => {
    const st = store.getState();
    if (st.mainView !== 'diagram') st.setMainView('diagram');
    // Wait a frame so the diagram is mounted.
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const svg = svgRef.current;
    if (!svg) {
      st.toast('error', 'Open the diagram tab to export an image.');
      return;
    }
    const scene = computeScene(st.project);
    const dataUrls = new Map<string, string>();
    for (const e of Object.values(images)) {
      if (e.rear) dataUrls.set(e.rear.href, e.rear.dataUrl);
      if (e.front) dataUrls.set(e.front.href, e.front.dataUrl);
    }
    const name = `${safeFilename(st.project.name)}-${st.project.view.face}`;
    const counts = new Map<string, number>();
    for (const c of st.project.connections)
      if (!st.project.view.hiddenCategories.includes(c.category)) counts.set(c.category, (counts.get(c.category) ?? 0) + 1);
    const out = buildExportSvg(
      svg,
      scene,
      { dataUrls },
      {
        title: st.project.racks.length === 1 ? `${st.project.name} — ${st.project.racks[0]!.name}` : st.project.name,
        subtitle: `${st.project.view.face === 'rear' ? 'Rear' : 'Front'} view · ${st.project.racks.length === 1 ? `${st.project.racks[0]!.heightRu}U` : `${st.project.racks.length} racks`} · ${st.project.devices.length} devices · ${st.project.connections.length} cables · ${new Date().toLocaleDateString()}`,
        legend: CATEGORIES.filter((c) => counts.has(c.id)).map((c) => ({ label: c.label, color: c.color, count: counts.get(c.id)! })),
      },
    );
    const text = out.text;
    if (kind === 'svg') {
      downloadText(`${name}.svg`, text, 'image/svg+xml');
    } else {
      st.setBusy('Rendering PNG…');
      try {
        const blob = await svgToPng(text, out.width, out.height);
        downloadBlob(`${name}.png`, blob);
      } catch (e) {
        st.toast('error', e instanceof Error ? e.message : String(e));
      } finally {
        st.setBusy(null);
      }
    }
  };

  const openFile = async (file: File) => {
    try {
      const p = parseProject(JSON.parse(await file.text()));
      const prev = store.getState().project;
      if (!openAsNewProject(p)) return;
      await store.getState().hydratePureDevices();
      store.getState().toast('success', `Opened "${p.name}".${prev.devices.length ? ` "${prev.name}" is in File → Projects.` : ''}`);
    } catch (e) {
      store.getState().toast('error', e instanceof Error ? e.message : 'Could not open that file.');
    }
  };

  return (
    <header className="topbar">
      <div className="brand">
        <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
          <rect x="3" y="5" width="26" height="8" rx="1.5" fill="#e9edf3" />
          <rect x="3" y="19" width="26" height="8" rx="1.5" fill="#e9edf3" />
          <path d="M8 13 C8 17, 24 15, 24 19" stroke="#fe5000" strokeWidth="2.5" fill="none" />
          <path d="M14 13 C14 16, 11 16, 11 19" stroke="#00b2a9" strokeWidth="2.5" fill="none" />
        </svg>
        <span>Cable Diagram</span>
      </div>
      {readOnly ? (
        <span className="project-name readonly" title={project.name} data-testid="project-name">
          {project.name}
        </span>
      ) : (
        <TextInput
          className="project-name"
          ariaLabel="Project name"
          value={project.name}
          onCommit={(v) => s.commit((p) => void (p.name = v.trim() || 'New rack'))}
        />
      )}

      <Menu label="File" icon="file" testId="menu-file">
        {(close) =>
          readOnly ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => (close(), downloadText(`${safeFilename(project.name)}${FILE_EXTENSION}`, serializeProject(project), 'application/json'))}
            >
              Download project file
            </button>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  const prev = store.getState().project;
                  if (newProject() && prev.devices.length) s.toast('info', `Started a new project. "${prev.name}" is in File → Projects.`);
                }}
              >
                New project
              </button>
              <button type="button" role="menuitem" onClick={() => (close(), setProjects(true))}>
                Projects…
              </button>
              <button type="button" role="menuitem" onClick={() => (close(), fileRef.current?.click())}>
                Open project file…
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => (close(), downloadText(`${safeFilename(project.name)}${FILE_EXTENSION}`, serializeProject(project), 'application/json'))}
              >
                Save project file <span className="menu-hint">Ctrl/⌘+S</span>
              </button>
              <div className="menu-sep" />
              <button type="button" role="menuitem" onClick={() => (close(), setConfirmDelete(true))}>
                Delete project…
              </button>
            </>
          )
        }
      </Menu>
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => e.target.files?.[0] && void openFile(e.target.files[0]).finally(() => (e.target.value = ''))}
      />

      {!readOnly && (
        <>
          <div className="group">
            <button type="button" className="tb-btn" disabled={!canUndo} onClick={s.undo} title="Undo (Ctrl/⌘+Z)" aria-label="Undo">
              <Icon name="undo" size={15} />
            </button>
            <button type="button" className="tb-btn" disabled={!canRedo} onClick={s.redo} title="Redo (Ctrl/⌘+Shift+Z)" aria-label="Redo">
              <Icon name="redo" size={15} />
            </button>
          </div>

          <div className="group" role="radiogroup" aria-label="Tool">
            <button
              type="button"
              role="radio"
              aria-checked={tool === 'select'}
              className={`tb-btn${tool === 'select' ? ' active' : ''}`}
              onClick={() => s.setTool('select')}
              title="Select & move (V)"
            >
              <Icon name="cursor" size={15} />
              <span className="tb-label">Select</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={tool === 'connect'}
              className={`tb-btn${tool === 'connect' ? ' active' : ''}`}
              onClick={() => s.setTool('connect')}
              title="Draw a cable between two ports (C)"
              data-testid="tool-connect"
            >
              <Icon name="cable" size={15} />
              <span className="tb-label">Connect</span>
            </button>
          </div>
        </>
      )}

      <div className="group" role="radiogroup" aria-label="Rack face">
        {(['rear', 'front'] as const).map((f) => (
          <button
            key={f}
            type="button"
            role="radio"
            aria-checked={project.view.face === f}
            className={`tb-btn${project.view.face === f ? ' active' : ''}`}
            onClick={() => s.setView({ face: f })}
            title="Toggle rack face (R)"
            data-testid={`face-${f}`}
          >
            {f === 'rear' ? 'Rear' : 'Front'}
          </button>
        ))}
      </div>

      <Select
        className="tb-select"
        ariaLabel="Routing style"
        value={project.view.routing}
        onChange={(routing) => s.setView({ routing })}
        options={ROUTING_OPTIONS.map((o) => ({ value: o.value, label: `Routing: ${o.label}` }))}
      />

      <div className="spacer" />

      <button type="button" className="tb-btn" onClick={() => setHelp(true)} title="Keyboard shortcuts and help (?)" aria-label="Help">
        <Icon name="help" size={15} />
      </button>
      <button type="button" className="tb-btn" onClick={() => setSharing(true)} title="Share a link to this rack" data-testid="share">
        <Icon name="share" size={15} />
        <span className="tb-label">Share</span>
      </button>
      <Menu label="Export" icon="download" testId="menu-export">
        {(close) => (
          <>
            <button type="button" role="menuitem" onClick={() => (close(), void exportImage('png'))}>
              Diagram as PNG <span className="menu-hint">{project.view.face}</span>
            </button>
            <button type="button" role="menuitem" onClick={() => (close(), void exportImage('svg'))}>
              Diagram as SVG <span className="menu-hint">{project.view.face}</span>
            </button>
            <div className="menu-sep" />
            <button
              type="button"
              role="menuitem"
              onClick={() => (close(), downloadText(`${safeFilename(project.name)}-portmap.csv`, portMapCsv(project), 'text/csv;charset=utf-8'))}
            >
              Port map (CSV)
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => (close(), downloadText(`${safeFilename(project.name)}-bom.csv`, bomCsv(project), 'text/csv;charset=utf-8'))}
            >
              Bill of materials (CSV)
            </button>
            <button type="button" role="menuitem" onClick={() => (close(), s.setMainView('portmap'), setTimeout(() => window.print(), 100))}>
              Port map (print / PDF)
            </button>
          </>
        )}
      </Menu>

      {confirmDelete && (
        <Modal
          title={`Delete "${project.name}"?`}
          onClose={() => setConfirmDelete(false)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn danger"
                data-testid="confirm-delete-project"
                onClick={() => {
                  const name = project.name;
                  setConfirmDelete(false);
                  setProjects(false);
                  deleteCurrentProject();
                  void store.getState().hydratePureDevices();
                  const next = store.getState().project;
                  s.toast('info', `Deleted "${name}".${next.devices.length ? ` Opened "${next.name}".` : ''}`);
                }}
              >
                Delete project
              </button>
            </>
          }
        >
          It is removed from this browser and can't be undone. Download it first (File → Save project file) if you may need it.
        </Modal>
      )}
      {projects && <ProjectsDialog onClose={() => setProjects(false)} onDeleteCurrent={() => setConfirmDelete(true)} />}
      {help && <HelpDialog readOnly={readOnly} onClose={() => setHelp(false)} />}
      {sharing && <ShareDialog onClose={() => setSharing(false)} />}
    </header>
  );
}

function HelpDialog({ readOnly, onClose }: { readOnly: boolean; onClose: () => void }) {
  const editOnly = new Set(['V', 'C', 'Delete', 'Ctrl/⌘ + Z / Shift+Z', 'Ctrl/⌘ + S']);
  const allRows: [string, string][] = [
    ['V', 'Select / move tool'],
    ['C', 'Connect tool (click two ports)'],
    ['R', 'Toggle rear / front'],
    ['F', 'Fit diagram to screen'],
    ['+ / −', 'Zoom in / out'],
    ['Ctrl/⌘ + scroll', 'Zoom at cursor'],
    ['Scroll / drag background', 'Pan'],
    ['Delete', 'Delete selected cable or device'],
    ['Esc', 'Cancel / clear selection'],
    ['Ctrl/⌘ + Z / Shift+Z', 'Undo / redo'],
    ['Ctrl/⌘ + S', 'Save project file'],
  ];
  const rows = readOnly ? allRows.filter(([k]) => !editOnly.has(k)) : allRows;
  return (
    <Modal
      title="Using the cable diagram builder"
      onClose={onClose}
      actions={
        <button type="button" className="btn primary" onClick={onClose}>
          Got it
        </button>
      }
    >
      {readOnly ? (
        <p style={{ marginTop: 0 }}>
          You are viewing a shared rack. Hover or click a cable to highlight it, show and hide cable types under <strong>Layers</strong>, and export the
          diagram, port map or bill of materials. To change the rack, choose <strong>Make an editable copy</strong>.
        </p>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>
            <strong>Build:</strong> choose a FlashArray / FlashBlade model (or paste a purerackdiagram link) and your switches in Quick Build. Ports are cabled
            automatically.
          </p>
          <p>
            <strong>Move a port:</strong> click a cable, then drag its <strong>A</strong> or <strong>B</strong> handle onto another port. Green ports are
            compatible, amber ports swap with the cable already there. You can also change ports from the inspector.
          </p>
          <p>
            <strong>Move a device:</strong> drag it to free rack units. <strong>Rename</strong> devices in the inspector; names are used in the port map.
          </p>
        </>
      )}
      <table className="shortcut-table">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td>
                <span className="kbd">{k}</span>
              </td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
