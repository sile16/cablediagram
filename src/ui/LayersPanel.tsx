import { CATEGORIES } from '../catalog/categories';
import { ROUTING_OPTIONS } from './routingOptions';
import { store, useStore } from '../state/store';
import { Check, Field, Icon, Seg } from './common';

export function LayersPanel() {
  const view = useStore((s) => s.project.view);
  const connections = useStore((s) => s.project.connections);
  const setView = store.getState().setView;
  const hidden = new Set(view.hiddenCategories);
  const counts = new Map<string, number>();
  for (const c of connections) counts.set(c.category, (counts.get(c.category) ?? 0) + 1);

  const toggle = (id: (typeof CATEGORIES)[number]['id']) => {
    const next = hidden.has(id) ? view.hiddenCategories.filter((x) => x !== id) : [...view.hiddenCategories, id];
    setView({ hiddenCategories: next });
  };

  return (
    <div className="panel-body" data-testid="layers-panel">
      <div className="section">
        <h3>Cable types</h3>
        {CATEGORIES.map((c) => {
          const n = counts.get(c.id) ?? 0;
          const off = hidden.has(c.id);
          return (
            <div
              key={c.id}
              className={`layer-row${off ? ' off' : ''}`}
              role="switch"
              aria-checked={!off}
              tabIndex={0}
              onClick={() => toggle(c.id)}
              onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), toggle(c.id))}
              title={c.description}
            >
              <span className="line" style={{ background: c.color }} />
              <span className="name">{c.label}</span>
              <span className="badge">{n}</span>
              <Icon name={off ? 'eyeoff' : 'eye'} size={15} color={off ? '#8a94a6' : '#5f6b7d'} />
            </div>
          );
        })}
        <div className="btn-row" style={{ marginTop: 8 }}>
          <button type="button" className="btn small" onClick={() => setView({ hiddenCategories: [] })}>
            Show all
          </button>
          <button type="button" className="btn small" onClick={() => setView({ hiddenCategories: CATEGORIES.map((c) => c.id) })}>
            Hide all
          </button>
        </div>
      </div>

      <div className="section">
        <h3>Routing</h3>
        <Field label="Style">
          <Seg ariaLabel="Routing style" value={view.routing} onChange={(routing) => setView({ routing })} options={ROUTING_OPTIONS} />
        </Field>
        <Check checked={view.cableChannels} onChange={(cableChannels) => setView({ cableChannels })}>
          Add cable space between devices (not to scale)
        </Check>
        <Check checked={view.collapseEmpty} onChange={(collapseEmpty) => setView({ collapseEmpty })}>
          Collapse empty rack space
        </Check>
      </div>

      <div className="section">
        <h3>Labels</h3>
        <Check checked={view.showPortLabels} onChange={(showPortLabels) => setView({ showPortLabels })}>
          Port names
        </Check>
        <Check checked={view.showCableLabels} onChange={(showCableLabels) => setView({ showCableLabels })}>
          Cable IDs
        </Check>
      </div>
      <p className="faint small">Hover a cable to highlight it. Hidden types are also left out of image exports.</p>
    </div>
  );
}
