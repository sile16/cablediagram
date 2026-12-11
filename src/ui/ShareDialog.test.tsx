import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '../state/store';
import { ShareDialog } from './ShareDialog';

const shareUrl = vi.hoisted(() => vi.fn<(p: unknown, mode: 'edit' | 'view') => Promise<string>>());
vi.mock('../state/share', async (importOriginal) => ({ ...(await importOriginal<typeof import('../state/share')>()), shareUrl }));

const initial = store.getState();

beforeEach(() => {
  store.setState(initial, true);
  shareUrl.mockReset();
  shareUrl.mockImplementation(async (_p, mode) => `https://example.test/app/${mode === 'view' ? '#view&s=' : '#s='}2z.${'a'.repeat(1500)}`);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ShareDialog', () => {
  it('shows an edit link by default and a view-only link on request, with its size', async () => {
    render(<ShareDialog onClose={() => undefined} />);
    const input = (await screen.findByTestId('share-link')) as HTMLInputElement;
    expect(input.value).toContain('#s=2z.');
    expect(screen.getByTestId('share-size').textContent).toBe('Link size: 1.5 KB');

    fireEvent.click(screen.getByRole('radio', { name: 'View only' }));
    await vi.waitFor(() => expect((screen.getByTestId('share-link') as HTMLInputElement).value).toContain('#view&s=2z.'));
    expect(shareUrl).toHaveBeenCalledTimes(2);
  });

  it('defaults to view only when already viewing a shared rack', async () => {
    store.setState({ readOnly: true });
    render(<ShareDialog onClose={() => undefined} />);
    expect((await screen.findByTestId('share-link')).getAttribute('value')).toContain('#view&s=');
  });

  it('copies to the clipboard', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(<ShareDialog onClose={() => undefined} />);
    await screen.findByTestId('share-link');
    fireEvent.click(screen.getByTestId('share-copy'));
    await screen.findByText('Copied');
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('#s=2z.'));
  });

  it('selects the link when the clipboard is blocked', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) } });
    render(<ShareDialog onClose={() => undefined} />);
    const input = (await screen.findByTestId('share-link')) as HTMLInputElement;
    fireEvent.click(screen.getByTestId('share-copy'));
    await screen.findByText(/Copying was blocked/);
    expect(document.activeElement).toBe(input);
    expect(input.selectionEnd! - input.selectionStart!).toBe(input.value.length);
  });

  it('offers the project file instead of a link that is too long', async () => {
    shareUrl.mockResolvedValue(`https://example.test/#s=2z.${'a'.repeat(40_000)}`);
    render(<ShareDialog onClose={() => undefined} />);
    expect((await screen.findByTestId('share-too-large')).textContent).toMatch(/too large to share as a link \(39\.1 KB; links are limited to 32 KB\)/);
    expect(screen.queryByTestId('share-link')).toBeNull();
    expect(screen.getByTestId('share-download')).toBeTruthy();
  });

  it('warns about long links that some apps may truncate', async () => {
    shareUrl.mockResolvedValue(`https://example.test/#s=2z.${'a'.repeat(10_000)}`);
    render(<ShareDialog onClose={() => undefined} />);
    await screen.findByTestId('share-link');
    expect(screen.getByText(/This is a long link/)).toBeTruthy();
  });
});
