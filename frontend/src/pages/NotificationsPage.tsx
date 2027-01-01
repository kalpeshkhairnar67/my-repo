import { Client } from '@stomp/stompjs';
import { CheckCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, webSocketUrl } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState } from '../components/StatusState';
import type { NotificationItem } from '../types';

export function NotificationsPage() {
  const { token } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setItems(await api.notifications(token));
  }, [token]);

  useEffect(() => {
    setLoading(true);
    load()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Notifications could not be loaded'))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    if (!token) return;
    const client = new Client({
      brokerURL: webSocketUrl,
      connectHeaders: { Authorization: `Bearer ${token}` },
      reconnectDelay: 5000,
      onConnect: () => client.subscribe('/user/queue/notifications', () => {
        void load().catch((cause: unknown) =>
          setError(cause instanceof Error ? cause.message : 'Notifications could not be refreshed'));
      }),
    });
    client.activate();
    return () => { void client.deactivate(); };
  }, [token, load]);

  async function markRead(item: NotificationItem) {
    if (!token || item.readAt) return;
    try {
      await api.markNotificationRead(token, item.id);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Notification could not be updated');
    }
  }

  async function markAllRead() {
    if (!token) return;
    try {
      await api.markAllNotificationsRead(token);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Notifications could not be updated');
    }
  }

  if (loading) return <StatusState loading />;
  if (error && !items.length) return <StatusState message={error} onRetry={() => void load()} />;

  return (
    <div className="page-stack">
      <div className="welcome-row">
        <div><p className="eyebrow">Updates that concern you</p><h1>Notifications</h1></div>
        <button type="button" className="button button-secondary" onClick={() => void markAllRead()}><CheckCheck size={15} /> Mark all read</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <section className="panel notification-list">
        {items.length === 0 && <p className="muted">No notifications yet.</p>}
        {items.map((item) => (
          <article key={item.id} className={`notification-item${item.readAt ? '' : ' notification-unread'}`} onClick={() => void markRead(item)}>
            <div>
              <strong>{item.title}</strong>
              {(item.senderName || item.contextLabel) && <small className="notification-attribution">
                {item.senderName && <>From {item.senderName}</>}
                {item.senderName && item.contextLabel && ' · '}
                {item.contextLabel}
              </small>}
              <p>{item.body}</p>
              <small>{new Date(item.createdAt).toLocaleString()}</small>
            </div>
            {item.link && <Link className="button button-secondary" to={item.link}>Open</Link>}
            {!item.readAt && <span className="notification-dot" aria-label="Unread" />}
          </article>
        ))}
      </section>
    </div>
  );
}
