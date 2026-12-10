import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { backupAutosave, decodeShare, loadAutosave, readShareFromLocation, saveAutosave } from './state/persistence';
import { store } from './state/store';
import './styles.css';

async function boot() {
  const shared = readShareFromLocation();
  const s = store.getState();
  if (shared) {
    try {
      const p = decodeShare(shared);
      backupAutosave();
      s.loadProject(p);
      history.replaceState(null, '', location.pathname + location.search);
      s.toast('info', `Opened shared rack "${p.name}". Your previous local project is under File → Restore previous local project.`);
    } catch (e) {
      s.toast('error', e instanceof Error ? e.message : 'Could not open the shared link.');
      const local = loadAutosave();
      if (local) s.loadProject(local);
    }
  } else {
    const local = loadAutosave();
    if (local) s.loadProject(local);
  }

  // Autosave (debounced).
  let t: ReturnType<typeof setTimeout> | undefined;
  store.subscribe((state, prev) => {
    if (state.project === prev.project) return;
    clearTimeout(t);
    t = setTimeout(() => saveAutosave(store.getState().project), 400);
  });
  window.addEventListener('beforeunload', () => saveAutosave(store.getState().project));

  await store.getState().hydratePureDevices();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
void boot();
