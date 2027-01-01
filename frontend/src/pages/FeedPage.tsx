import { Client } from '@stomp/stompjs';
import { Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, webSocketUrl } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState } from '../components/StatusState';
import { RecordDetails, RecordDetailsDialog } from '../components/RecordDetailsDialog';
import type { FeedRecord, Role } from '../types';

const FEED_MANAGERS: Role[] = ['ADMIN', 'HR'];

export function FeedPage() {
  const { token, user } = useAuth();
  const [items, setItems] = useState<FeedRecord[]>([]);
  const [selected, setSelected] = useState<FeedRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const canManage = user ? FEED_MANAGERS.includes(user.role) : false;

  const load = useCallback(async () => {
    if (token) setItems(await api.feed(token));
  }, [token]);

  useEffect(() => {
    setLoading(true);
    load()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Feed could not be loaded'))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    if (!token) return;
    const client = new Client({
      brokerURL: webSocketUrl,
      connectHeaders: { Authorization: `Bearer ${token}` },
      reconnectDelay: 5000,
      onConnect: () => client.subscribe('/user/queue/feed', () => {
        void load().catch((cause: unknown) =>
          setError(cause instanceof Error ? cause.message : 'Feed could not be refreshed'));
      }),
    });
    client.activate();
    return () => { void client.deactivate(); };
  }, [token, load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api.createFeed(token, {
        title: String(form.get('title')),
        startsAt: String(form.get('startsAt')),
        place: String(form.get('place')),
        description: String(form.get('description')),
      });
      formElement.reset();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Feed update could not be created');
    }
  }

  async function remove(id: string) {
    if (!token) return;
    try {
      await api.deleteFeed(token, id);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Feed update could not be removed');
    }
  }

  if (loading) return <StatusState loading />;
  if (error && !items.length) return <StatusState message={error} onRetry={() => void load()} />;
  return (
    <div className="page-stack">
      <div><p className="eyebrow">Company announcements and events</p><h1>Feed</h1></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {canManage && <form className="panel feed-form" onSubmit={(event) => void create(event)}>
        <h2><Plus size={17} /> Create a feed update</h2>
        <label>Title<input name="title" required maxLength={180} /></label>
        <label>Date and time<input name="startsAt" type="datetime-local" required /></label>
        <label>Place<input name="place" required maxLength={180} /></label>
        <label>Description<textarea name="description" required maxLength={2000} rows={3} /></label>
        <button type="submit" className="button button-primary">Publish update</button>
      </form>}
      <section className="panel feed-page-list">
        {items.length === 0 && <p className="muted">No feed updates yet.</p>}
        {items.map((item) => (
          <article key={item.id} className="feed-page-item">
            <div className="record-preview">
              <strong>{item.title}</strong>
              <span className="record-preview-meta">{new Date(item.startsAt).toLocaleString()} · {item.place} · by {item.authorName}</span>
              <p>{item.description}</p>
            </div>
            <div className="record-actions">
              <button type="button" className="button button-secondary" onClick={() => setSelected(item)}>Advanced View</button>
              {canManage && <button type="button" className="icon-button" aria-label={`Delete ${item.title}`} onClick={() => void remove(item.id)}><Trash2 size={15} /></button>}
            </div>
          </article>
        ))}
      </section>
      <RecordDetailsDialog open={Boolean(selected)} title={selected?.title ?? 'Feed update'}
        eyebrow="Company feed" onClose={() => setSelected(null)}>
        {selected && <RecordDetails fields={[
          ['Title', selected.title],
          ['Date and time', new Date(selected.startsAt).toLocaleString()],
          ['Place', selected.place],
          ['Posted by', selected.authorName],
          ['Description', selected.description],
        ]} />}
      </RecordDetailsDialog>
    </div>
  );
}
