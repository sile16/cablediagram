/** True for pointer events that start on the zoom controls (or anything else that should keep its own clicks). */
export function fromCanvasControls(e: { target: EventTarget }): boolean {
  return e.target instanceof Element && !!e.target.closest('.zoom-controls');
}
