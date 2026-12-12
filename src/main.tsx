import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installPageApi } from './api/browser';
import { openInitialProject, startAutosave, watchShareLinks } from './state/session';
import { store } from './state/store';
import './styles.css';

async function boot() {
  await openInitialProject();
  // For agents driving the page (see llms.txt); installed once the start-up project is open.
  installPageApi();
  startAutosave();
  watchShareLinks();
  // Legacy share links and older saves may lack Pure port lists: fetch them.
  await store.getState().hydratePureDevices();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
void boot();
