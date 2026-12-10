import { describe, expect, it } from 'vitest';
import { CAGE_SIZE, CATALOG, EAR_WIDTH, layoutCatalogModel } from './devices';

describe('catalog layouts', () => {
  for (const m of CATALOG) {
    it(`${m.id} fits its faceplate without overlapping ports`, () => {
      const l = layoutCatalogModel(m);
      const expected = m.sections.reduce((s, x) => s + x.count, 0) + (m.oobMgmt ? 1 : 0);
      expect(l.ports.length).toBe(expected);
      expect(new Set(l.ports.map((p) => p.id)).size).toBe(l.ports.length);
      for (const p of l.ports) {
        const { w, h } = CAGE_SIZE[p.cage];
        expect(p.x - w / 2, p.name).toBeGreaterThanOrEqual(EAR_WIDTH);
        expect(p.x + w / 2, p.name).toBeLessThanOrEqual(l.width - EAR_WIDTH);
        expect(p.y - h / 2, p.name).toBeGreaterThan(0);
        expect(p.y + h / 2, p.name).toBeLessThan(l.height);
      }
      for (let i = 0; i < l.ports.length; i++) {
        for (let j = i + 1; j < l.ports.length; j++) {
          const a = l.ports[i]!;
          const b = l.ports[j]!;
          const overlapX = Math.abs(a.x - b.x) < (CAGE_SIZE[a.cage].w + CAGE_SIZE[b.cage].w) / 2;
          const overlapY = Math.abs(a.y - b.y) < (CAGE_SIZE[a.cage].h + CAGE_SIZE[b.cage].h) / 2;
          expect(overlapX && overlapY, `${a.name} overlaps ${b.name}`).toBe(false);
        }
      }
    });
  }
});
