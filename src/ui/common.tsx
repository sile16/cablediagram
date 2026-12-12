import { useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type IconName =
  | 'undo'
  | 'redo'
  | 'fit'
  | 'plus'
  | 'minus'
  | 'cursor'
  | 'cable'
  | 'share'
  | 'download'
  | 'file'
  | 'trash'
  | 'swap'
  | 'refresh'
  | 'eye'
  | 'eyeoff'
  | 'error'
  | 'warn'
  | 'ok'
  | 'chevron'
  | 'rack'
  | 'link'
  | 'print'
  | 'help'
  | 'wand'
  | 'flip'
  | 'panelLeft'
  | 'panelRight'
  | 'rotate'
  | 'tray'
  | 'upload';

const PATHS: Record<IconName, string> = {
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'm15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  fit: 'M3 9V5a2 2 0 0 1 2-2h4M15 3h4a2 2 0 0 1 2 2v4M21 15v4a2 2 0 0 1-2 2h-4M9 21H5a2 2 0 0 1-2-2v-4',
  plus: 'M12 5v14M5 12h14',
  upload: 'M12 16V4m-5 5 5-5 5 5M5 20h14',
  minus: 'M5 12h14',
  cursor: 'm4 4 7 17 2.5-7.5L21 11z',
  cable: 'M4 6h4v4H4zM16 14h4v4h-4zM8 8c6 0 2 8 8 8',
  share: 'M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
  trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6',
  swap: 'M7 4v16M7 4 3 8M7 4l4 4M17 20V4M17 20l4-4M17 20l-4-4',
  refresh: 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6',
  eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeoff:
    'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22',
  error: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM15 9l-6 6M9 9l6 6',
  warn: 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01',
  ok: 'M22 11.08V12a10 10 0 1 1-5.93-9.14M22 4 12 14.01l-3-3',
  chevron: 'm6 9 6 6 6-6',
  rack: 'M4 3h16v18H4zM4 8h16M4 13h16M4 18h16',
  link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  print: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
  help: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01',
  wand: 'M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5',
  flip: 'M12 3v18M16 7l4 5-4 5M8 7l-4 5 4 5',
  panelLeft: 'M3 4h18v16H3zM9 4v16',
  panelRight: 'M3 4h18v16H3zM15 4v16',
  rotate: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
  tray: 'M3 8v8h18V8M3 12h18M7 8v8M12 8v8M17 8v8',
};

export function Icon({ name, size = 16, color = 'currentColor', title }: { name: IconName; size?: number; color?: string; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title && <title>{title}</title>}
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export interface Option<T extends string | number> {
  value: T;
  label: string;
  group?: string;
  disabled?: boolean;
}

export function Select<T extends string | number>({
  value,
  options,
  onChange,
  id,
  ariaLabel,
  className = 'select',
}: {
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
  id?: string;
  ariaLabel?: string;
  className?: string;
}) {
  const groups = new Map<string, Option<T>[]>();
  const loose: Option<T>[] = [];
  for (const o of options) {
    if (o.group) groups.set(o.group, [...(groups.get(o.group) ?? []), o]);
    else loose.push(o);
  }
  const isNum = typeof value === 'number';
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      className={className}
      value={String(value)}
      onChange={(e) => onChange((isNum ? Number(e.target.value) : e.target.value) as T)}
    >
      {loose.map((o) => (
        <option key={String(o.value)} value={String(o.value)} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
      {[...groups].map(([g, opts]) => (
        <optgroup key={g} label={g}>
          {opts.map((o) => (
            <option key={String(o.value)} value={String(o.value)} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

export function Seg<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: string; title?: string }[];
  onChange: (v: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'on' : ''}
          title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/** Text input that commits on blur / Enter, so typing does not spam history. */
export function TextInput({
  value,
  onCommit,
  placeholder,
  id,
  ariaLabel,
  className = 'input',
  validate,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  id?: string;
  ariaLabel?: string;
  className?: string;
  validate?: (v: string) => boolean;
}) {
  const [draft, setDraft] = useState(value);
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    // Sync when the underlying value changes (undo, selection change).
    setPrev(value);
    setDraft(value);
  }
  const invalid = validate ? !validate(draft) : false;
  const commit = () => {
    if (draft !== value && !invalid) onCommit(draft);
    else if (invalid) setDraft(value);
  };
  return (
    <input
      id={id}
      aria-label={ariaLabel}
      className={`${className}${invalid ? ' invalid' : ''}`}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function Modal({
  title,
  children,
  actions,
  onClose,
  wide,
  testId,
}: {
  title: string;
  children: ReactNode;
  actions: ReactNode;
  onClose: () => void;
  wide?: boolean;
  testId?: string;
}) {
  const id = useId();
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  // Portal to <body> so a dialog opened from the dark top bar doesn't inherit its styles.
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={wide ? 'modal wide' : 'modal'} role="dialog" aria-modal="true" aria-labelledby={id} data-testid={testId}>
        <header id={id}>{title}</header>
        <div className="modal-body">{children}</div>
        <footer>{actions}</footer>
      </div>
    </div>,
    document.body,
  );
}

export function Spinner() {
  return <span className="spinner" aria-hidden />;
}
