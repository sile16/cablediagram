import { useMemo, useRef, useState } from 'react';
import type { Project } from '../model/types';
import {
  browserLabel,
  deleteProject,
  LibraryFullError,
  listProjects,
  readProject,
  storageUsedBytes,
  storeProject,
  summarize,
  withUniqueId,
  type LibraryEntry,
} from '../state/library';
import { downloadText, FILE_EXTENSION, parseProject, safeFilename, serializeProject } from '../state/persistence';
import { newProject, openStoredProject } from '../state/projects';
import { store, useStore } from '../state/store';
import { Icon, Modal } from './common';

/** localStorage allows about 5 MB per site in Chrome, Edge, Firefox and Safari. */
const QUOTA_BYTES = 5 * 1024 * 1024;

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function edited(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'Edited just now';
  if (min < 60) return `Edited ${min} min ago`;
  const d = new Date(t);
  const sameDay = d.toDateString() === new Date().toDateString();
  return `Edited ${sameDay ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })}`;
}

const counts = (e: Pick<LibraryEntry, 'racks' | 'devices' | 'cables'>) =>
  `${e.racks} rack${e.racks === 1 ? '' : 's'} · ${e.devices} device${e.devices === 1 ? '' : 's'} · ${e.cables} cable${e.cables === 1 ? '' : 's'}`;

const download = (p: Project) => downloadText(`${safeFilename(p.name)}${FILE_EXTENSION}`, serializeProject(p), 'application/json');

/** The projects kept in this browser: open, download, delete, upload files, start a new one. */
export function ProjectsDialog({ onClose, onDeleteCurrent }: { onClose: () => void; onDeleteCurrent: () => void }) {
  const project = useStore((s) => s.project);
  // Re-read the list after every change made here.
  const [rev, setRev] = useState(0);
  const stored = useMemo(() => {
    void rev;
    return listProjects().filter((e) => e.id !== project.id);
  }, [rev, project.id]);
  // Cheap enough to read on every render of this dialog.
  const used = storageUsedBytes();
  const current = summarize(project);
  const fileRef = useRef<HTMLInputElement>(null);
  const where = browserLabel();

  const open = (id: string) => {
    if (openStoredProject(id)) {
      void store.getState().hydratePureDevices();
      onClose();
    } else setRev((r) => r + 1);
  };

  const remove = (e: LibraryEntry) => {
    if (!window.confirm(`Delete "${e.name}" from this browser? This can't be undone; download it first if you may need it.`)) return;
    deleteProject(e.id);
    setRev((r) => r + 1);
    store.getState().toast('info', `Deleted "${e.name}".`);
  };

  const upload = async (files: FileList) => {
    const s = store.getState();
    const added: string[] = [];
    for (const f of Array.from(files)) {
      try {
        const p = withUniqueId(parseProject(JSON.parse(await f.text())), [project.id]);
        storeProject({ ...p, updatedAt: p.updatedAt || new Date().toISOString() });
        added.push(p.name);
      } catch (e) {
        s.toast('error', e instanceof LibraryFullError ? e.message : `${f.name}: ${e instanceof Error ? e.message : 'not a project file.'}`);
      }
    }
    setRev((r) => r + 1);
    if (added.length) s.toast('success', added.length === 1 ? `Added "${added[0]}" to your projects.` : `Added ${added.length} projects.`);
  };

  return (
    <Modal
      title="Projects"
      wide
      testId="projects-dialog"
      onClose={onClose}
      actions={
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="projects">
        <div>
          <div className="projects-toolbar">
            <button
              type="button"
              className="btn primary small"
              onClick={() => {
                if (newProject()) onClose();
              }}
            >
              <Icon name="plus" size={14} /> New project
            </button>
            <button type="button" className="btn small" onClick={() => fileRef.current?.click()}>
              <Icon name="upload" size={14} /> Upload project files
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              multiple
              hidden
              data-testid="projects-upload"
              onChange={(e) => e.target.files?.length && void upload(e.target.files).finally(() => (e.target.value = ''))}
            />
          </div>
          <div className="project-list" role="list" aria-label="Projects in this browser">
            <div className="project-row current" role="listitem" data-testid="project-row-current">
              <div className="grow">
                <div className="pname">
                  {project.name}
                  <span className="badge-open">Open</span>
                </div>
                <div className="meta">
                  {counts(current)} · {edited(project.updatedAt)}
                </div>
              </div>
              <div className="actions">
                <button type="button" className="btn small" onClick={() => download(project)} title="Download as a project file">
                  <Icon name="download" size={13} /> Download
                </button>
                <button type="button" className="btn small" onClick={onDeleteCurrent} title="Delete this project">
                  <Icon name="trash" size={13} />
                  <span className="sr-only">Delete {project.name}</span>
                </button>
              </div>
            </div>
            {stored.map((e) => (
              <div key={e.id} className="project-row" role="listitem" data-testid="project-row">
                <div className="grow">
                  <div className="pname" title={e.name}>
                    {e.name}
                  </div>
                  <div className="meta">
                    {counts(e)} · {edited(e.updatedAt)}
                  </div>
                </div>
                <div className="actions">
                  <button type="button" className="btn small primary" onClick={() => open(e.id)}>
                    Open
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      const p = readProject(e.id);
                      if (p) download(p);
                      else store.getState().toast('error', 'That project could not be read.');
                    }}
                    title="Download as a project file"
                  >
                    <Icon name="download" size={13} />
                    <span className="sr-only">Download {e.name}</span>
                  </button>
                  <button type="button" className="btn small" onClick={() => remove(e)} title="Delete">
                    <Icon name="trash" size={13} />
                    <span className="sr-only">Delete {e.name}</span>
                  </button>
                </div>
              </div>
            ))}
            {stored.length === 0 && <div className="project-row meta">No other projects yet. Starting a new project keeps this one here.</div>}
          </div>
        </div>
        <aside className="storage-note" data-testid="storage-note">
          <p>
            Saved in this browser: <strong>{where}</strong>.
          </p>
          <p>Projects are saved as you edit and stay on this computer. They are not uploaded anywhere, and another browser or computer won't see them.</p>
          <p>
            Clearing this site's data in the browser deletes them. Download a project to keep a copy, send it to someone, or move it to another computer, then
            upload it there.
          </p>
          <p>
            Using {formatBytes(used)} of about {formatBytes(QUOTA_BYTES)}.
          </p>
        </aside>
      </div>
    </Modal>
  );
}
