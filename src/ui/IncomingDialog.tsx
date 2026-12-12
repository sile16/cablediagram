import { useState } from 'react';
import { findFreeRu } from '../model/rack';
import { devicesInRack } from '../model/racks';
import type { PureFetchResult } from '../pure/client';
import { modelDisplayName } from '../pure/url';
import { incomingHasOptions, startNewProjectWith } from '../state/incoming';
import { addPureSystem } from '../state/operations';
import { store, useStore } from '../state/store';
import { Check, Field, Modal, Select, Seg } from './common';

/** Where a system sent from purerackdiagram goes, when there is already a project. */
export function IncomingDialog() {
  const incoming = useStore((s) => s.incoming);
  if (!incoming) return null;
  return <IncomingChoice r={incoming} onClose={() => store.getState().setIncoming(null)} />;
}

function IncomingChoice({ r, onClose }: { r: PureFetchResult; onClose: () => void }) {
  const project = useStore((s) => s.project);
  const ru = r.source.ru;
  // Default to the first rack with room for it, else a new rack.
  const fits = (rackId: string) => {
    const rack = project.racks.find((x) => x.id === rackId)!;
    return findFreeRu(devicesInRack(project, rack.id), ru, rack.heightRu, { fromTop: true }) !== undefined;
  };
  // Build options in the link apply to a new project, so offer that first when there are any.
  const [mode, setMode] = useState<'add' | 'new'>(() => (incomingHasOptions() ? 'new' : 'add'));
  const [rackId, setRackId] = useState<string>(() => project.racks.find((x) => fits(x.id))?.id ?? 'new');
  const [cable, setCable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const name = modelDisplayName(r.source.model);

  const add = () => {
    const s = store.getState();
    let added: ReturnType<typeof addPureSystem> | undefined;
    const trial = addPureSystem(structuredClone(s.project), r, rackId);
    if ('error' in trial) {
      setError(`${trial.error} Choose another rack or a new rack.`);
      return;
    }
    s.commit((p) => void (added = addPureSystem(p, r, rackId)));
    if (!added || 'error' in added) return;
    const dev = added.device;
    s.ensureImages(r.source.url);
    onClose();
    s.setMainView('diagram');
    if (cable) s.runAutoCable();
    s.select({ type: 'device', id: dev.id });
    s.toast(
      'success',
      `Added ${dev.name} at U${dev.ru} in ${s.project.racks.find((x) => x.id === dev.rackId)?.name}.${r.notes.length ? ' ' + r.notes.join(' ') : ''}`,
    );
  };

  const startNew = async () => {
    onClose();
    try {
      await startNewProjectWith(r);
    } catch (e) {
      store.getState().toast('error', e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Modal
      title={`${name} from purerackdiagram`}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {mode === 'add' ? (
            <button type="button" className="btn primary" onClick={add} data-testid="incoming-add">
              Add to project
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={() => void startNew()} data-testid="incoming-new">
              Build new project
            </button>
          )}
        </>
      }
    >
      <p className="muted small" style={{ marginTop: 0 }}>
        {name} ({ru}U, {r.ports.length} ports) is ready. Where should it go?
      </p>
      <Field label="Put it in">
        <Seg
          ariaLabel="Destination"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'add', label: `Current project` },
            { value: 'new', label: 'New project' },
          ]}
        />
      </Field>
      {mode === 'add' ? (
        <>
          <Field label="Rack" hint={`In "${project.name}", placed at the highest free ${ru}U.`}>
            <Select
              ariaLabel="Rack"
              value={rackId}
              onChange={(v) => {
                setRackId(v);
                setError(null);
              }}
              options={[
                ...project.racks.map((x) => ({ value: x.id, label: `${x.name}${fits(x.id) ? '' : ' (no room)'}` })),
                { value: 'new', label: 'New rack' },
              ]}
            />
          </Field>
          <Check checked={cable} onChange={setCable}>
            Auto-cable it to the switches (cables you edited are kept)
          </Check>
        </>
      ) : (
        <p className="small" style={{ lineHeight: 1.45 }}>
          Builds a new cabled rack around {name} with your Quick build switch settings. &ldquo;{project.name}&rdquo; is kept under{' '}
          <strong>File → Projects</strong>.
        </p>
      )}
      {error && <div className="note error">{error}</div>}
    </Modal>
  );
}
