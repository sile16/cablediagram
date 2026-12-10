import { describe, expect, it } from 'vitest';
import { autoCable, incompatibilityReason, portsCompatible } from '../cabling/autocable';
import { resolveEndpoint, validateConnection } from '../cabling/validate';
import { standardProject } from '../test/helpers';
import { moveEndpoint, moveTargetState } from './operations';

function cabled() {
  const p = standardProject();
  p.connections = autoCable(p).connections;
  return p;
}

const dev = (p: ReturnType<typeof cabled>, name: string) => p.devices.find((d) => d.name === name)!;
const port = (p: ReturnType<typeof cabled>, name: string, portName: string) => dev(p, name).ports.find((x) => x.name === portName)!;

describe('port compatibility', () => {
  it('refuses RJ45 to FC and fiber data ports to RJ45', () => {
    const p = cabled();
    const gi = port(p, 'MGMT-SW-A', 'Gi1/0/20');
    expect(portsCompatible(gi, port(p, 'FC-SW-A', 'fc1/20'))).toBe(false);
    expect(incompatibilityReason(gi, port(p, 'FC-SW-A', 'fc1/20'))).toMatch(/can't be cabled together/);
    const repl = p.connections.find((c) => c.category === 'replication')!;
    const arrayPort = resolveEndpoint(p, repl.a)!.port;
    expect(portsCompatible(arrayPort, gi)).toBe(false);
  });

  it('allows RJ45 into a 1G-capable SFP uplink', () => {
    const p = cabled();
    expect(portsCompatible(port(p, 'MGMT-SW-A', 'Gi1/0/20'), port(p, 'MGMT-SW-B', 'Te1/1/1'))).toBe(true);
  });
});

describe('moving cable ends', () => {
  it('marks incompatible drop targets', () => {
    const p = cabled();
    const repl = p.connections.find((c) => c.category === 'replication')!;
    const mgmt = dev(p, 'MGMT-SW-A');
    expect(moveTargetState(p, repl, 'b', { device: mgmt, port: port(p, 'MGMT-SW-A', 'Gi1/0/30') })).toBe('incompatible');
    const fc = p.connections.find((c) => c.category === 'fc')!;
    expect(moveTargetState(p, fc, 'b', { device: dev(p, 'FC-SW-A'), port: port(p, 'FC-SW-A', 'fc1/40') })).toBe('compatible');
  });

  it('keeps the optic on the end that did not move', () => {
    const p = cabled();
    const fc = p.connections.find((c) => c.category === 'fc')!;
    const storageOptic = fc.a.optic;
    moveEndpoint(p, fc.id, 'b', { deviceId: dev(p, 'FC-SW-A').id, portId: port(p, 'FC-SW-A', 'fc1/40').id });
    const moved = p.connections.find((c) => c.id === fc.id)!;
    expect(moved.a.optic).toBe(storageOptic);
    expect(moved.auto).toBe(false);
    expect(validateConnection(p, moved).filter((f) => f.severity === 'error')).toEqual([]);
  });
});
