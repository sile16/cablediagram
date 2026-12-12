/** Test helper: purerackdiagram fetches served from src/test/fixtures, through the real headless fetch. */
import { FIXTURES } from './helpers';
import { fetchPurePorts } from '../pure/headless';
import { PRD_API } from '../pure/url';

export type FixtureKey = keyof typeof FIXTURES;

export function fixtureLink(key: FixtureKey): string {
  return `${PRD_API}?${FIXTURES[key]!.query}`;
}

/** A fetcher that answers every link with the fixture's API response, counting calls. */
export function fixtureFetcher(key: FixtureKey) {
  const fetcher = Object.assign(
    (link: string) => {
      fetcher.calls++;
      return fetchPurePorts(link, async () => ({ ok: true, status: 200, text: async () => JSON.stringify(FIXTURES[key]) }));
    },
    { calls: 0 },
  );
  return fetcher;
}
