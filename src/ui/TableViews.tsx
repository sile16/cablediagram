import { useMemo, useState } from 'react';
import { CATEGORIES, category } from '../catalog/categories';
import { buildBom, buildPortMap, bomCsv, portMapCsv, PORTMAP_COLUMNS, type PortMapRow } from '../export/portmap';
import { naturalCompare } from '../model/ids';
import { downloadText, safeFilename } from '../state/persistence';
import { store, useStore } from '../state/store';
import { Icon } from './common';
import { useIssues } from './hooks';

export function PortMapView() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const rows = useMemo(() => buildPortMap(project), [project]);
  const [filter, setFilter] = useState('');
  const [cats, setCats] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<{ key: keyof PortMapRow; dir: 1 | -1 } | null>(null);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let out = rows.filter((r) => (cats.size === 0 || cats.has(r.categoryId)) && (!q || Object.values(r).some((v) => String(v).toLowerCase().includes(q))));
    if (sort) out = [...out].sort((a, b) => sort.dir * naturalCompare(String(a[sort.key]), String(b[sort.key])));
    return out;
  }, [rows, filter, cats, sort]);

  const present = new Set(rows.map((r) => r.categoryId));

  return (
    <div className="table-wrap" data-testid="portmap">
      <div className="table-toolbar">
        <input
          className="input"
          style={{ width: 240 }}
          placeholder="Filter by device, port, optic…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter port map"
        />
        {CATEGORIES.filter((c) => present.has(c.id)).map((c) => (
          <button
            key={c.id}
            type="button"
            className={`chip${cats.size && !cats.has(c.id) ? ' off' : ''}`}
            aria-pressed={cats.has(c.id)}
            onClick={() => {
              const n = new Set(cats);
              if (n.has(c.id)) n.delete(c.id);
              else n.add(c.id);
              setCats(n);
            }}
          >
            <span className="swatch" style={{ background: c.color }} /> {c.label}
          </button>
        ))}
        <span className="faint small" style={{ marginLeft: 'auto' }}>
          {visible.length} of {rows.length} cables
        </span>
        <button type="button" className="btn small" onClick={() => window.print()}>
          <Icon name="print" size={13} /> Print / PDF
        </button>
        <button
          type="button"
          className="btn small primary"
          onClick={() => downloadText(`${safeFilename(project.name)}-portmap.csv`, portMapCsv(project), 'text/csv;charset=utf-8')}
        >
          <Icon name="download" size={13} /> CSV
        </button>
      </div>
      <h1 className="print-title">
        {project.name} — {project.racks.length === 1 ? project.racks[0]!.name : `${project.racks.length} racks`} port map
      </h1>
      <div className="table-scroll">
        {rows.length === 0 ? (
          <div className="note" style={{ margin: 16 }}>
            No cables yet. Build a rack with Quick Build or draw cables with the connect tool.
          </div>
        ) : (
          <table className="grid">
            <thead>
              <tr>
                {PORTMAP_COLUMNS.map((c) => (
                  <th
                    key={c.key}
                    onClick={() => setSort((s) => (s?.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 }))}
                    aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                  >
                    {c.label}
                    {sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr
                  key={r.connId}
                  className={selection?.type === 'connection' && selection.id === r.connId ? 'selected' : ''}
                  onMouseEnter={() => store.getState().setHoveredConn(r.connId)}
                  onMouseLeave={() => store.getState().setHoveredConn(null)}
                  onClick={() => store.getState().select({ type: 'connection', id: r.connId })}
                  onDoubleClick={() => store.getState().setMainView('diagram')}
                  style={{ cursor: 'pointer' }}
                >
                  {PORTMAP_COLUMNS.map((c) =>
                    c.key === 'category' ? (
                      <td key={c.key}>
                        <span className="cat-pill">
                          <span className="swatch" style={{ background: category(r.categoryId).color }} />
                          {r.category}
                        </span>
                      </td>
                    ) : (
                      <td key={c.key} className={c.key === 'notes' ? 'wrap' : c.key === 'cableId' || c.key.endsWith('Port') ? 'mono' : undefined}>
                        {r[c.key]}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function BomView() {
  const project = useStore((s) => s.project);
  const lines = useMemo(() => buildBom(project), [project]);
  return (
    <div className="table-wrap" data-testid="bom">
      <div className="table-toolbar">
        <strong>Bill of materials</strong>
        <span className="faint small">Optics counted per port; breakout cables counted once per trunk.</span>
        <span style={{ marginLeft: 'auto' }} />
        <button type="button" className="btn small" onClick={() => window.print()}>
          <Icon name="print" size={13} /> Print / PDF
        </button>
        <button
          type="button"
          className="btn small primary"
          onClick={() => downloadText(`${safeFilename(project.name)}-bom.csv`, bomCsv(project), 'text/csv;charset=utf-8')}
        >
          <Icon name="download" size={13} /> CSV
        </button>
      </div>
      <h1 className="print-title">{project.name} — bill of materials</h1>
      <div className="table-scroll">
        <table className="grid">
          <thead>
            <tr>
              <th>Kind</th>
              <th>Item</th>
              <th>Detail</th>
              <th style={{ textAlign: 'right' }}>Qty</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.kind}</td>
                <td>{l.item}</td>
                <td className="muted">{l.detail}</td>
                <td style={{ textAlign: 'right', fontWeight: 650 }}>{l.qty}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function IssuesView() {
  const issues = useIssues();
  return (
    <div className="table-wrap" data-testid="issues">
      <div className="table-toolbar">
        <strong>Issues</strong>
        <span className="faint small">Physical fit, media, speed, port usage and rack placement checks.</span>
      </div>
      <div className="table-scroll">
        {issues.length === 0 ? (
          <div className="note ok" style={{ margin: 16 }}>
            No issues found.
          </div>
        ) : (
          issues.map((i, k) => (
            <div
              key={k}
              className="issue"
              role="button"
              tabIndex={0}
              onClick={() => {
                const s = store.getState();
                if (i.rackId) {
                  s.select({ type: 'rack', id: i.rackId });
                  s.setMainView('floor');
                  return;
                }
                if (i.connectionId) s.select({ type: 'connection', id: i.connectionId });
                else if (i.deviceId && i.portId) s.select({ type: 'port', deviceId: i.deviceId, portId: i.portId });
                else if (i.deviceId) s.select({ type: 'device', id: i.deviceId });
                s.setMainView('diagram');
              }}
              onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLElement).click()}
            >
              <span className="sev">
                <Icon name={i.severity === 'error' ? 'error' : 'warn'} color={i.severity === 'error' ? '#c62828' : '#b26a00'} />
              </span>
              <span>{i.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
