/**
 * Exports the rendered diagram as a standalone SVG or PNG.
 *
 * The live <svg> is cloned, interactive-only elements (class "no-export") are
 * removed, the pan/zoom transform is replaced by a viewBox covering the whole
 * scene, and Pure images (blob: URLs) are swapped for embedded data URLs.
 */

import type { Scene } from '../layout/router';

export interface ExportImages {
  /** blob/object URL -> data URL */
  dataUrls: Map<string, string>;
}

const MAX_PNG_DIM = 8000;
const SVG_NS = 'http://www.w3.org/2000/svg';

export interface ExportHeader {
  title: string;
  subtitle: string;
  legend: { label: string; color: string; count: number }[];
}

export interface ExportedSvg {
  text: string;
  width: number;
  height: number;
}

function el(name: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const n = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
}

export function buildExportSvg(svg: SVGSVGElement, scene: Scene, images: ExportImages, header: ExportHeader): ExportedSvg {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll('.no-export').forEach((n) => n.remove());
  const viewport = clone.querySelector<SVGGElement>('[data-viewport]');
  viewport?.removeAttribute('transform');
  const { x, y, w } = scene.bounds;
  // A title block and cable legend are added below the rack.
  const FOOT = 300;
  const h = scene.bounds.h + FOOT;
  clone.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  clone.setAttribute('width', String(Math.round(w)));
  clone.setAttribute('height', String(Math.round(h)));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  clone.removeAttribute('class');
  clone.removeAttribute('style');

  // White page background.
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('x', String(x));
  bg.setAttribute('y', String(y));
  bg.setAttribute('width', String(w));
  bg.setAttribute('height', String(h));
  bg.setAttribute('fill', '#ffffff');
  clone.insertBefore(bg, clone.firstChild);

  clone.insertBefore(el('title', {}, header.title), clone.firstChild);

  const foot = el('g', { 'font-family': 'Arial, sans-serif' });
  const fy = y + scene.bounds.h;
  foot.appendChild(el('line', { x1: x + 120, x2: x + w - 120, y1: fy + 20, y2: fy + 20, stroke: '#c9ced8', 'stroke-width': 4 }));
  foot.appendChild(el('text', { x: x + 120, y: fy + 120, 'font-size': 72, 'font-weight': 700, fill: '#1b2230' }, header.title));
  foot.appendChild(el('text', { x: x + 120, y: fy + 200, 'font-size': 44, fill: '#5f6b7d' }, header.subtitle));
  let lx = x + w - 120;
  for (const item of [...header.legend].reverse()) {
    const label = `${item.label} (${item.count})`;
    const tw = label.length * 26 + 120;
    lx -= tw;
    foot.appendChild(el('line', { x1: lx, x2: lx + 80, y1: fy + 150, y2: fy + 150, stroke: item.color, 'stroke-width': 14, 'stroke-linecap': 'round' }));
    foot.appendChild(el('text', { x: lx + 100, y: fy + 164, 'font-size': 44, fill: '#1b2230' }, label));
  }
  clone.appendChild(foot);

  clone.querySelectorAll('image').forEach((img) => {
    const href = img.getAttribute('href') ?? img.getAttribute('xlink:href') ?? '';
    const data = images.dataUrls.get(href);
    if (data) img.setAttribute('href', data);
  });

  // Hover/selection dimming must not leak into exports.
  clone.querySelectorAll('[opacity]').forEach((n) => {
    if (n.closest('[data-cable]')) n.removeAttribute('opacity');
  });

  return { text: '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone), width: w, height: h };
}

export async function svgToPng(svgText: string, width: number, height: number): Promise<Blob> {
  const scale = Math.min(1, MAX_PNG_DIM / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not render the diagram to PNG.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available in this browser.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
