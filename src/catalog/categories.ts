import type { CategoryId } from '../model/types';

export interface CategoryDef {
  id: CategoryId;
  label: string;
  color: string;
  description: string;
}

/**
 * Colors intentionally match purerackdiagram's port symbols where one exists
 * (management teal, FC orange, Ethernet magenta, replication purple, shelf yellow)
 * so the cable colors read consistently with the Pure port legend.
 */
export const CATEGORIES: CategoryDef[] = [
  { id: 'mgmt', label: 'Management', color: '#00A39A', description: '1GbE out-of-band management' },
  { id: 'fc', label: 'Fibre Channel', color: '#FE5000', description: 'FC host / SAN data' },
  { id: 'eth', label: 'Ethernet Data', color: '#D90368', description: 'iSCSI / NVMe-TCP / NFS / SMB / S3 data' },
  { id: 'replication', label: 'Replication', color: '#934DD6', description: 'Array replication' },
  { id: 'shelf', label: 'Shelf / Back-end', color: '#C9A300', description: 'Controller to expansion shelf' },
  { id: 'uplink', label: 'Uplink / Interconnect', color: '#2F6FDB', description: 'Fabric modules, ISLs, switch uplinks' },
  { id: 'other', label: 'Other', color: '#5B6573', description: 'Anything else' },
];

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

export function category(id: CategoryId): CategoryDef {
  return BY_ID.get(id) ?? CATEGORIES[CATEGORIES.length - 1]!;
}
