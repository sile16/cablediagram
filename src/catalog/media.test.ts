import { describe, expect, it } from 'vitest';
import { BASE_T_REACH_M, CABLES, OPTICS, optic, reachLabel, type CableGrade } from './media';

const MMF: CableGrade[] = ['OM2', 'OM3', 'OM4', 'OM5'];

describe('optic reach table', () => {
  it.each(OPTICS.map((o) => [o.id, o] as const))('%s has a reach on grades of its own media only', (_id, o) => {
    const grades = Object.keys(o.reachM) as CableGrade[];
    expect(grades.length).toBeGreaterThan(0);
    const allowed: CableGrade[] = o.media === 'MMF' ? MMF : o.media === 'SMF' ? ['OS2'] : ['cat6', 'cat6a'];
    for (const g of grades) expect(allowed).toContain(g);
    for (const m of Object.values(o.reachM)) expect(m).toBeGreaterThan(0);
    // Better multimode grades never reach less.
    const mm = MMF.map((g) => o.reachM[g]).filter((m): m is number => m !== undefined);
    expect([...mm].sort((a, b) => a - b)).toEqual(mm);
    expect(reachLabel(o)).not.toBe('');
  });

  it('pairs breakout optics with a peer of the right lane speed', () => {
    for (const o of OPTICS.filter((x) => x.breakoutPeer)) {
      const peer = optic(o.breakoutPeer)!;
      expect(peer).toBeDefined();
      expect(peer.speed).toBe(o.laneSpeed);
      expect(peer.media).toBe(o.media);
    }
  });

  it('gives fiber and twisted-pair cables a grade that matches their media', () => {
    for (const c of CABLES.filter((x) => x.kind === 'fiber' || x.kind === 'copper')) {
      expect(c.grade).toBeDefined();
      expect(c.media === 'SMF' ? c.grade === 'OS2' : c.media === 'MMF' ? MMF.includes(c.grade!) : c.grade!.startsWith('cat')).toBe(true);
    }
    expect(BASE_T_REACH_M['10g']).toEqual({ cat6: 55, cat6a: 100 });
  });

  it('labels reach for display', () => {
    expect(reachLabel(optic('sfp-10g-sr')!)).toBe('82 m OM2 / 300 m OM3 / 400 m OM4 / 400 m OM5');
    expect(reachLabel(optic('sfp-10g-lr')!)).toBe('10 km');
  });
});
