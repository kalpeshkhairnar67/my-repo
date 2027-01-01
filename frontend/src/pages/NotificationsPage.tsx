import { Client } from '@stomp/stompjs';
import { Bell, CheckCheck, Megaphone, MessageSquareText } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, webSocketUrl } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState } from '../components/StatusState';
import type { NotificationItem } from '../types';

type NotificationFilter = 'all' | 'unread' | 'messages' | 'system';

function notificationCategory(type: string): 'message' | 'feed' | 'system' {
  if (type === 'MESSAGE') return 'message';
  if (type === 'FEED') return 'feed';
  return 'system';
}

function notificationIcon(type: string) {
  if (type === 'MESSAGE') return MessageSquareText;
  if (type === 'FEED') return Megaphone;
  return Bell;
}

export function NotificationsPage() {
  const { token } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<NotificationFilter>('all');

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

  const unreadCount = items.filter((item) => !item.readAt).length;
  const visibleItems = items.filter((item) => {
    if (filter === 'unread') return !item.readAt;
    if (filter === 'messages') return item.type === 'MESSAGE';
    if (filter === 'system') return item.type !== 'MESSAGE';
    return true;
  });
  const filters: Array<[NotificationFilter, string]> = [
    ['all', 'All'],
    ['unread', 'Unread'],
    ['messages', 'Messages'],
    ['system', 'System'],
  ];

  return (
    <div className="page-stack">
      <div className="welcome-row">
        <div className="notification-heading">
          <p className="eyebrow">Updates that concern you</p>
          <div><h1>Notifications</h1>{unreadCount > 0 && <span className="notification-unread-count">{unreadCount} unread</span>}</div>
        </div>
        <div className="notification-toolbar">
          <button type="button" className="button button-secondary" onClick={() => void markAllRead()} disabled={unreadCount === 0}>
            <CheckCheck size={15} /> Mark all read
          </button>
          <div className="notification-filters" role="group" aria-label="Filter notifications">
            {filters.map(([value, label]) => <button key={value} type="button"
              className={filter === value ? 'notification-filter-active' : ''}
              aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
          </div>
        </div>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <section className="panel notification-list notification-list-scroll" aria-label="Your notifications">
        {visibleItems.length === 0 && <p className="notification-empty-state">{items.length === 0 ? 'No notifications yet.' : 'No notifications match this filter.'}</p>}
        {visibleItems.map((item) => {
          const Icon = notificationIcon(item.type);
          const category = notificationCategory(item.type);
          return (
          <article key={item.id} className={`notification-item${item.readAt ? '' : ' notification-unread'}`}
            onClick={() => void markRead(item)}>
            <div className={`notification-type-icon notification-type-${category}`}><Icon size={18} /></div>
            <div className="notification-copy">
              <div className="notification-title-line">
                <strong>{item.title}</strong>
                {(item.senderName || item.contextLabel) && <small className={`notification-attribution notification-attribution-${category}`}>
                  {item.senderName && <>From {item.senderName}</>}
                  {item.senderName && item.contextLabel && ' · '}
                  {item.contextLabel}
                </small>}
              </div>
              <p>{item.body}</p>
              <small>{new Date(item.createdAt).toLocaleString()}</small>
            </div>
            {item.link && <Link className="button button-secondary" to={item.link} onClick={(event) => event.stopPropagation()}>Open</Link>}
            {!item.readAt && <span className="notification-dot" aria-label="Unread" />}
          </article>
          );
        })}
      </section>
    </div>
  );
}
