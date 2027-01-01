import { Bell, LogOut, Menu, MessageSquare } from 'lucide-react';
import { Client } from '@stomp/stompjs';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api, webSocketUrl } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Sidebar } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';
import './AppShell.css';

interface FloatingPosition {
  right: number;
  bottom: number;
}

type FloatingStyle = CSSProperties & {
  '--floating-right'?: string;
  '--floating-bottom'?: string;
};

const floatingPositionKey = 'sargcrm:floating-message-position';

function readFloatingPosition(): FloatingPosition | null {
  try {
    const stored = localStorage.getItem(floatingPositionKey);
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed === 'object' && parsed !== null
      && 'right' in parsed && typeof parsed.right === 'number' && Number.isFinite(parsed.right)
      && 'bottom' in parsed && typeof parsed.bottom === 'number' && Number.isFinite(parsed.bottom)) {
      return {
        right: Math.max(8, Math.min(window.innerWidth - 72, parsed.right)),
        bottom: Math.max(8, Math.min(window.innerHeight - 56, parsed.bottom)),
      };
    }
  } catch {
    console.error('Could not read the saved Messages button position.');
    return null;
  }
  try {
    localStorage.removeItem(floatingPositionKey);
  } catch (cause) {
    console.error('Could not clear the invalid Messages button position.', cause);
  }
  return null;
}

function pageTitle(pathname: string): string {
  if (pathname === '/') return 'Dashboard';
  return pathname
    .slice(1)
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, token, signOut } = useAuth();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unread, setUnread] = useState({ messages: 0, notifications: 0 });
  const [unreadError, setUnreadError] = useState('');
  const [floatingPosition, setFloatingPosition] = useState<FloatingPosition | null>(readFloatingPosition);
  const floatingPositionRef = useRef(floatingPosition);
  const dragTimer = useRef<number | null>(null);
  const pointerStart = useRef<{
    x: number;
    y: number;
    pointerId: number;
    element: HTMLAnchorElement;
  } | null>(null);
  const dragging = useRef(false);
  const suppressClick = useRef(false);

  useEffect(() => {
    document.body.classList.toggle('mobile-menu-open', mobileOpen);
    return () => document.body.classList.remove('mobile-menu-open');
  }, [mobileOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [mobileOpen]);

  const refreshUnread = useCallback(async () => {
    if (!token) return;
    try {
      setUnread(await api.unreadCounts(token));
      setUnreadError('');
    } catch (cause) {
      setUnreadError(cause instanceof Error ? cause.message : 'Unread counts could not be refreshed');
    }
  }, [token]);

  useEffect(() => {
    void refreshUnread();
    if (!token) return;
    const client = new Client({
      brokerURL: webSocketUrl,
      connectHeaders: { Authorization: `Bearer ${token}` },
      reconnectDelay: 5000,
      onConnect: () => {
        void refreshUnread();
        client.subscribe('/user/queue/notifications', () => {
          void refreshUnread();
        });
      },
    });
    client.activate();
    return () => { void client.deactivate(); };
  }, [token, refreshUnread]);

  const today = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date());
  const floatingStyle: FloatingStyle | undefined = floatingPosition ? {
    '--floating-right': `${floatingPosition.right}px`,
    '--floating-bottom': `${floatingPosition.bottom}px`,
  } : undefined;

  function clearDragTimer() {
    if (dragTimer.current !== null) {
      window.clearTimeout(dragTimer.current);
      dragTimer.current = null;
    }
  }

  function startFloatingDrag(event: ReactPointerEvent<HTMLAnchorElement>) {
    if ((event.pointerType === 'mouse' && event.button !== 0) || !event.isPrimary) return;
    pointerStart.current = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
      element: event.currentTarget,
    };
    const start = pointerStart.current;
    dragTimer.current = window.setTimeout(() => {
      dragging.current = true;
      start.element.setPointerCapture(start.pointerId);
    }, 350);
  }

  function moveFloatingDrag(event: ReactPointerEvent<HTMLAnchorElement>) {
    const start = pointerStart.current;
    if (!start) return;
    if (!dragging.current) {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) clearDragTimer();
      return;
    }
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const rootStyle = window.getComputedStyle(document.documentElement);
    const safeRight = Number.parseFloat(rootStyle.getPropertyValue('--sargcrm-safe-area-right')) || 0;
    const safeBottom = Number.parseFloat(rootStyle.getPropertyValue('--sargcrm-safe-area-bottom')) || 0;
    const next = {
      right: Math.max(8, Math.min(
        window.innerWidth - rect.width - safeRight - 8,
        window.innerWidth - event.clientX - rect.width / 2 - safeRight,
      )),
      bottom: Math.max(8, Math.min(
        window.innerHeight - rect.height - safeBottom - 8,
        window.innerHeight - event.clientY - rect.height / 2 - safeBottom,
      )),
    };
    floatingPositionRef.current = next;
    setFloatingPosition(next);
  }

  function endFloatingDrag() {
    clearDragTimer();
    if (dragging.current) {
      if (floatingPositionRef.current) {
        try {
          localStorage.setItem(floatingPositionKey, JSON.stringify(floatingPositionRef.current));
        } catch (cause) {
          console.error('Could not save the Messages button position.', cause);
        }
      }
      suppressClick.current = true;
    }
    dragging.current = false;
    pointerStart.current = null;
  }

  return (
    <div className="app-shell">
      <Sidebar role={user?.role ?? 'EMPLOYEE'} collapsed={collapsed} mobileOpen={mobileOpen}
        onToggle={() => setCollapsed((value) => !value)} onClose={() => setMobileOpen(false)} />
      {mobileOpen && <button type="button" className="sidebar-scrim" onClick={() => setMobileOpen(false)} aria-label="Close menu" />}
      <main className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="mobile-menu-button" onClick={() => setMobileOpen(true)} aria-label="Open menu">
              <Menu size={20} />
            </button>
            <div className="breadcrumbs">
              <span>Workspace</span>
              <strong>{pageTitle(location.pathname)}</strong>
            </div>
          </div>
          <div className="topbar-right">
            <span className="topbar-date">{unreadError || today}</span>
            <ThemeToggle />
            <Link to="/notifications" className="icon-button" aria-label="Notifications">
              <Bell size={17} />
              {unread.notifications > 0 && <span className="topbar-count">{unread.notifications > 99 ? '99+' : unread.notifications}</span>}
            </Link>
            <div className="topbar-avatar">{user?.displayName.slice(0, 2).toUpperCase()}</div>
            <button type="button" className="icon-button" onClick={() => void signOut()} aria-label="Sign out">
              <LogOut size={17} />
            </button>
          </div>
        </header>
        <div className="page-content">{children}</div>
        {location.pathname !== '/messages' && <Link
          to="/messages"
          className={`floating-message${dragging.current ? ' floating-message-dragging' : ''}`}
          style={floatingStyle}
          onPointerDown={startFloatingDrag}
          onPointerMove={moveFloatingDrag}
          onPointerUp={endFloatingDrag}
          onPointerCancel={endFloatingDrag}
          onClick={(event) => {
            if (suppressClick.current) {
              event.preventDefault();
              suppressClick.current = false;
            }
          }}
          aria-label="Open Messages; long press and drag to move"
        >
          <MessageSquare size={16} /> Messages{unread.messages > 0 && <b>{unread.messages > 99 ? '99+' : unread.messages}</b>}
        </Link>}
      </main>
    </div>
  );
}
