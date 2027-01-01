import { Bell, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Clock, HandCoins, KeyRound, LayoutDashboard, ListChecks, MessageSquare, MessageSquareWarning, Radio, TrendingUp, UserPlus, UserRound, Users, UsersRound, Wallet, X } from 'lucide-react';
import type { ComponentType } from 'react';
import { NavLink } from 'react-router-dom';
import type { Role } from '../types';

interface NavigationItem {
  label: string;
  path: string;
  icon: ComponentType<{ size?: number | string }>;
  roles: Role[];
}

const ALL_ROLES: Role[] = ['ADMIN', 'HR', 'PROJECT_MANAGER', 'TEAM_LEADER', 'EMPLOYEE'];

const navigation: NavigationItem[] = [
  { label: 'Dashboard', path: '/', icon: LayoutDashboard, roles: ALL_ROLES },
  { label: 'Notifications', path: '/notifications', icon: Bell, roles: ALL_ROLES },
  { label: 'Messages', path: '/messages', icon: MessageSquare, roles: ALL_ROLES },
  { label: 'Company feed', path: '/feed', icon: Radio, roles: ALL_ROLES },
  { label: 'Hiring', path: '/hiring', icon: UserPlus, roles: ['ADMIN', 'HR'] },
  { label: 'Onboarding', path: '/onboarding', icon: ClipboardList, roles: ALL_ROLES },
  { label: 'Leave management', path: '/leave', icon: CalendarDays, roles: ALL_ROLES },
  { label: 'My attendance', path: '/attendance', icon: Clock, roles: ALL_ROLES },
  { label: 'Attendance overview', path: '/attendance-overview', icon: UsersRound, roles: ['ADMIN', 'HR'] },
  { label: 'Office calendar', path: '/calendar', icon: CalendarDays, roles: ['ADMIN', 'HR'] },
  { label: 'Tasks & reports', path: '/tasks', icon: ListChecks, roles: ['ADMIN', 'PROJECT_MANAGER', 'TEAM_LEADER', 'EMPLOYEE'] },
  { label: 'Performance', path: '/performance', icon: TrendingUp, roles: ALL_ROLES },
  { label: 'Accounts', path: '/accounts', icon: Wallet, roles: ['ADMIN'] },
  { label: 'Executive collection', path: '/collection', icon: HandCoins, roles: ['ADMIN'] },
  { label: 'Users', path: '/users', icon: Users, roles: ['ADMIN', 'HR'] },
  { label: 'Complaints & feedback', path: '/complaints', icon: MessageSquareWarning, roles: ALL_ROLES },
  { label: 'Profile', path: '/profile', icon: UserRound, roles: ALL_ROLES },
  { label: 'Change password', path: '/change-password', icon: KeyRound, roles: ALL_ROLES },
];

interface SidebarProps {
  role: Role;
  collapsed: boolean;
  mobileOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}

export function Sidebar({ role, collapsed, mobileOpen, onToggle, onClose }: SidebarProps) {
  return (
    <div className={`sidebar-layer${collapsed ? ' sidebar-collapsed' : ''}${mobileOpen ? ' sidebar-layer-mobile-open' : ''}`}>
      <aside className="sidebar">
        <div className="sidebar-topline" />
        <div className="sidebar-brand">
          <img className="brand-logo" src="/brand/sarg-logo.png" alt="Sarg Softech" />
          <button type="button" className="sidebar-toggle" onClick={onToggle} aria-label="Toggle sidebar">
            {collapsed ? <ChevronRight size={30} strokeWidth={2.5} /> : <ChevronLeft size={30} strokeWidth={2.5} />}
          </button>
          <button type="button" className="sidebar-close" onClick={onClose} aria-label="Close menu">
            <X size={17} />
          </button>
        </div>
        <div className="workspace-switcher">
          <strong>Sarg Softech CRM</strong>
          <span>Protected workspace</span>
        </div>
        <nav>
          {navigation
            .filter((item) => item.roles.includes(role))
            .map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                end={item.path === '/'}
                onClick={onClose}
                className={({ isActive }) => `nav-item${isActive ? ' nav-item-active' : ''}`}
              >
                <item.icon size={17} />
                <span>{item.label}</span>
              </NavLink>
            ))}
        </nav>
        <div className="sidebar-footnote">
          <span>Role scope</span>
          <strong>{role.replace('_', ' ')}</strong>
        </div>
      </aside>
    </div>
  );
}
