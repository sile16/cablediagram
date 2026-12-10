let counter = 0;

/** Short unique id. Uses crypto when available; counter suffix guards same-ms collisions. */
export function uid(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  counter = (counter + 1) % 1_000_000;
  return `${prefix}_${rand}${counter.toString(36)}`;
}

/** Natural-order comparison so "fc10" sorts after "fc9" and "Eth1/2" before "Eth1/10". */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}
