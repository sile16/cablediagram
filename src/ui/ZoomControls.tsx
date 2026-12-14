import { Icon } from './common';

/**
 * Zoom in / zoom out / fit buttons in the corner of a canvas. Each shows what it does on hover. Canvases ignore pointer
 * presses inside `.zoom-controls`, so their pan / drag handling doesn't swallow the click.
 */
export function ZoomControls({ onZoom, onFit }: { onZoom: (factor: number) => void; onFit: () => void }) {
  return (
    <div className="zoom-controls no-print">
      <button type="button" data-tip="Zoom in (+)" aria-label="Zoom in" onClick={() => onZoom(1.25)}>
        <Icon name="plus" />
      </button>
      <button type="button" data-tip="Zoom out (−)" aria-label="Zoom out" onClick={() => onZoom(0.8)}>
        <Icon name="minus" />
      </button>
      <button type="button" data-tip="Fit everything on screen (F)" aria-label="Fit to screen" onClick={onFit}>
        <Icon name="fit" />
      </button>
    </div>
  );
}
