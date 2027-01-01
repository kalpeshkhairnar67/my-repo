import { AlertTriangle, ServerCrash } from 'lucide-react';

interface StatusProps {
  title?: string;
  message?: string;
  loading?: boolean;
  onRetry?: () => void;
}

export function StatusState({ title, message, loading = false, onRetry }: StatusProps) {
  if (loading) {
    return (
      <div className="loading-skeleton" role="status" aria-label={title ?? 'Loading records'}>
        <p className="loading-skeleton-label">Loading live records…</p>
        <span className="skeleton-heading" />
        <span />
        <span />
        <span className="skeleton-short" />
      </div>
    );
  }
  return (
    <div className="status-state" role="alert">
      <div className="status-icon"><ServerCrash size={22} /></div>
      <h2>{title ?? 'Cannot connect to server'}</h2>
      <p>{message ?? 'The preview does not contain sample records. Start the CRM server to load live data, then try again.'}</p>
      {onRetry && (
        <button type="button" className="button button-primary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="empty-state">
      <AlertTriangle size={20} />
      <div>
        <strong>{title}</strong>
        <p>{message}</p>
      </div>
    </div>
  );
}

export function UploadProgress({ label, value }: { label: string; value: number }) {
  return (
    <div className="upload-progress" role="status" aria-label={`${label}: ${value}%`}>
      <div className="upload-progress-label"><span>{label}</span><strong>{value}%</strong></div>
      <progress max={100} value={value} aria-label={label} />
    </div>
  );
}
