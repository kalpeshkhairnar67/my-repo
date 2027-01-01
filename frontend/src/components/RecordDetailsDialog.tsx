import { useEffect, useRef, type ReactNode } from 'react';

export function RecordDetailsDialog({ open, title, eyebrow, onClose, children }: {
  open: boolean;
  title: string;
  eyebrow: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return <dialog ref={dialog} className="record-details-dialog" aria-labelledby="record-details-title"
    onClose={onClose}
    onClick={(event) => {
      if (event.target === event.currentTarget) dialog.current?.close();
    }}>
    <header className="record-details-heading">
      <div><p className="eyebrow">{eyebrow}</p><h2 id="record-details-title">{title}</h2></div>
      <button type="button" className="button button-secondary" onClick={() => dialog.current?.close()}>Close</button>
    </header>
    {children}
  </dialog>;
}

export function RecordDetails({ fields }: { fields: Array<[string, ReactNode]> }) {
  return <dl className="record-details-grid">
    {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}
  </dl>;
}
