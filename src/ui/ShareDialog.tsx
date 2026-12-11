import { useEffect, useRef, useState } from 'react';
import type { Project } from '../model/types';
import { downloadText, FILE_EXTENSION, safeFilename, serializeProject } from '../state/persistence';
import { formatLinkSize, SHARE_LINK_MAX_CHARS, SHARE_LINK_WARN_CHARS, shareUrl, type ShareMode } from '../state/share';
import { store } from '../state/store';
import { Field, Icon, Modal, Seg, Spinner } from './common';

const MODE_OPTIONS: { value: ShareMode; label: string; title: string }[] = [
  { value: 'edit', label: 'Edit a copy', title: 'The link opens as the recipient’s own editable copy of this rack' },
  { value: 'view', label: 'View only', title: 'The link opens read-only; recipients can still export and make their own copy' },
];

type LinkState = { status: 'ready'; url: string } | { status: 'error'; message: string };

export function ShareDialog({ onClose }: { onClose: () => void }) {
  // Share the rack as it was when the dialog opened.
  const [project] = useState<Project>(() => store.getState().project);
  const [mode, setMode] = useState<ShareMode>(() => (store.getState().readOnly ? 'view' : 'edit'));
  const [links, setLinks] = useState<Partial<Record<ShareMode, LinkState>>>({});
  const [copied, setCopied] = useState<{ mode: ShareMode; ok: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const link = links[mode];

  useEffect(() => {
    if (links[mode]) return;
    let cancelled = false;
    shareUrl(project, mode).then(
      (url) => !cancelled && setLinks((l) => ({ ...l, [mode]: { status: 'ready', url } })),
      (e: unknown) =>
        !cancelled && setLinks((l) => ({ ...l, [mode]: { status: 'error', message: e instanceof Error ? e.message : 'Could not create the link.' } })),
    );
    return () => {
      cancelled = true;
    };
  }, [mode, project, links]);

  const url = link?.status === 'ready' ? link.url : undefined;
  const tooLarge = !!url && url.length > SHARE_LINK_MAX_CHARS;

  const selectLink = () => {
    inputRef.current?.focus();
    inputRef.current?.select();
  };

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied({ mode, ok: true });
    } catch {
      // Clipboard blocked (permissions, insecure context): let the user copy by hand.
      selectLink();
      setCopied({ mode, ok: false });
    }
  };

  const downloadFile = () => downloadText(`${safeFilename(project.name)}${FILE_EXTENSION}`, serializeProject(project), 'application/json');
  const copyState = copied?.mode === mode ? copied : null;

  return (
    <Modal
      title="Share this rack"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={downloadFile} data-testid="share-download">
            <Icon name="download" size={14} /> Download project file
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="share-dialog" data-testid="share-dialog">
        <Field label="Anyone with the link can">
          <Seg ariaLabel="Anyone with the link can" value={mode} onChange={setMode} options={MODE_OPTIONS} />
        </Field>
        <p className="muted small share-explain">
          {mode === 'edit'
            ? 'The link opens as the recipient’s own copy, which they can change. Your rack is not affected.'
            : 'The link opens read-only. Recipients can switch faces, show and hide cable types, and export the diagram, port map and bill of materials. They can also make their own editable copy.'}
        </p>

        {!link && (
          <div className="share-pending muted small">
            <Spinner /> Preparing link…
          </div>
        )}
        {link?.status === 'error' && <div className="note error">{link.message}</div>}

        {url && !tooLarge && (
          <>
            <div className="share-link-row">
              <input
                ref={inputRef}
                className="input mono"
                readOnly
                value={url}
                aria-label="Share link"
                onFocus={(e) => e.currentTarget.select()}
                data-testid="share-link"
              />
              <button type="button" className="btn primary" onClick={() => void copy()} data-testid="share-copy">
                {copyState?.ok ? 'Copied' : 'Copy link'}
              </button>
            </div>
            <div className="share-meta small" aria-live="polite">
              <span className="faint" data-testid="share-size">
                Link size: {formatLinkSize(url.length)}
              </span>
              {copyState && !copyState.ok && <span className="share-copy-fallback">Copying was blocked: the link is selected, press Ctrl/⌘+C to copy it.</span>}
            </div>
            {url.length > SHARE_LINK_WARN_CHARS && (
              <div className="note warn">
                This is a long link. Some email and chat apps cut long links short; if it doesn’t open, send the project file instead.
              </div>
            )}
          </>
        )}
        {url && tooLarge && (
          <div className="note warn" data-testid="share-too-large">
            This rack is too large to share as a link ({formatLinkSize(url.length)}; links are limited to {formatLinkSize(SHARE_LINK_MAX_CHARS)}). Download the
            project file and send that instead. It opens with File → Open project.
          </div>
        )}
        <p className="faint small share-privacy">
          The whole rack, including port details, is stored in the link itself. Nothing is uploaded; only people you give the link to can open it.
        </p>
      </div>
    </Modal>
  );
}
