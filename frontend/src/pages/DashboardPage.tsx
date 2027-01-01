import { Building2, CalendarDays, CheckCircle2, Clock, Home, Users, UsersRound } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState } from '../components/StatusState';
import './DashboardPage.css';
import type { AttendanceWorkMode, DashboardData, TaskRecord } from '../types';

const dashboardCache = new Map<string, DashboardData>();
const dashboardCacheLimit = 6;

function dashboardCacheKey(token: string, date: string): string {
  return `${token}\0${date}`;
}

function cacheDashboard(token: string, date: string, data: DashboardData) {
  const key = dashboardCacheKey(token, date);
  dashboardCache.delete(key);
  dashboardCache.set(key, data);
  if (dashboardCache.size > dashboardCacheLimit) {
    const oldestKey = dashboardCache.keys().next().value;
    if (oldestKey) dashboardCache.delete(oldestKey);
  }
}

function clearDashboardCache(token: string) {
  const tokenPrefix = `${token}\0`;
  for (const key of dashboardCache.keys()) {
    if (key.startsWith(tokenPrefix)) dashboardCache.delete(key);
  }
}

function duration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = String(Math.floor(safe / 3600)).padStart(2, '0');
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function hours(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 3600)}h ${Math.floor((safe % 3600) / 60)}m`;
}

function StatCard({ label, value, caption, icon: Icon, accent, href }: {
  label: string; value: string | number; caption: string;
  icon: ComponentType<{ size?: number | string }>; accent: string; href?: string;
}) {
  const content = <>
      <div className="stat-icon"><Icon size={18} /></div>
      <div className="stat-details">
        <span className="stat-label">{label}</span>
        <strong className="stat-value">{value}</strong>
        <span className="stat-caption">{caption}</span>
      </div>
    </>;
  return href
    ? <Link to={href} className={`stat-card stat-${accent}`}>{content}</Link>
    : <div className={`stat-card stat-${accent}`}>{content}</div>;
}

function PanelHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="panel-heading">
      <div>
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { token, user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(
    () => token ? dashboardCache.get(dashboardCacheKey(token, '')) ?? null : null,
  );
  const [error, setError] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState('');
  const [workMode, setWorkMode] = useState<AttendanceWorkMode>('WFO');
  const [refreshing, setRefreshing] = useState(false);
  const [visibleTasks, setVisibleTasks] = useState<TaskRecord[]>([]);
  const loadSequence = useRef(0);
  const role = user?.role;

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    const sequence = ++loadSequence.current;
    setRefreshing(true);
    setError('');
    try {
      const next = await api.dashboard(token, selectedDate || undefined, signal);
      if (signal?.aborted || sequence !== loadSequence.current) return;
      cacheDashboard(token, selectedDate, next);
      setData(next);
    } catch (cause) {
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setError(cause instanceof Error ? cause.message : 'Cannot connect to server');
    } finally {
      if (!signal?.aborted && sequence === loadSequence.current) {
        setRefreshing(false);
      }
    }
  }, [selectedDate, token]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (!token || !role || !['PROJECT_MANAGER', 'TEAM_LEADER', 'EMPLOYEE'].includes(role)) {
      setVisibleTasks([]);
      return;
    }
    const controller = new AbortController();
    api.projectTasks(token, undefined, controller.signal)
      .then((tasks) => {
        if (!controller.signal.aborted) setVisibleTasks(tasks);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Project tasks could not be loaded');
        }
      });
    return () => controller.abort();
  }, [role, token]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!data) {
    return error
      ? <StatusState message={`${error}. Start the CRM server to load live records. No sample records are shown in this preview.`} onRetry={() => void load()} />
      : <StatusState loading />;
  }

  const { attendance, workforce, feed } = data;
  const liveSeconds = attendance.checkedIn && attendance.startedAt
    ? Math.max(0, Math.floor((now - new Date(attendance.startedAt).getTime()) / 1000))
    : attendance.regularSecondsToday;
  const weekPercent = attendance.weeklyTargetSeconds > 0 ? Math.min(100, Math.round((attendance.regularSecondsThisWeek / attendance.weeklyTargetSeconds) * 100)) : 0;
  const canSeeTeam = user?.role === 'ADMIN' || user?.role === 'HR';
  const canManageCalendar = user?.role === 'ADMIN' || user?.role === 'HR';
  const visibleTeam = user?.role === 'HR'
    ? data.team.filter((member) => member.role !== 'ADMIN')
    : data.team;

  async function toggleAttendance() {
    if (!token || !data || actionPending) return;
    setActionPending(true);
    setActionError('');
    try {
      const updatedAttendance = attendance.checkedIn
        ? await api.checkOut(token)
        : await api.checkIn(token, workMode);
      setNow(Date.now());
      const updatedData = { ...data, attendance: updatedAttendance };
      clearDashboardCache(token);
      cacheDashboard(token, selectedDate, updatedData);
      setData(updatedData);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Attendance could not be updated');
    } finally {
      setActionPending(false);
    }
  }

  return (
    <div className="page-stack">
      <div className="welcome-row">
        <div>
          <p className="eyebrow">Live workspace overview</p>
          <h1>{data.greeting || `Welcome, ${user?.displayName ?? 'there'}.`}</h1>
          <p className="muted">All figures load from your CRM server — nothing on this page is sample data.</p>
        </div>
        <div className="dashboard-actions">
          {canSeeTeam && <label className="dashboard-date-filter">
            <span>Team attendance date</span>
            <input type="date" value={selectedDate || data.date} max={data.today}
              onChange={(event) => setSelectedDate(event.target.value)} />
          </label>}
          <button type="button" className="button button-secondary" onClick={() => void load()}
            disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh dashboard'}</button>
          {canManageCalendar && <Link to="/calendar" className="button button-secondary"><CalendarDays size={15} /> Office calendar</Link>}
        </div>
      </div>
      {error && <p className="form-error" role="alert">{error}
        <button type="button" className="text-button" onClick={() => void load()}>Retry</button>
      </p>}

      <section className="attendance-hero">
        <div className="attendance-live">
          <p className="hero-eyebrow">Attendance tracker · LIVE</p>
          <strong>{duration(liveSeconds)}</strong>
          <p>{attendance.checkedIn ? 'Open session' : 'No open session'} · {hours(attendance.regularSecondsThisWeek)} regular this week</p>
          <div className="attendance-controls">
            {attendance.checkedIn
              ? <p>Work mode: {attendance.workMode ?? 'WFO'}</p>
              : <div className="attendance-work-mode" role="group" aria-label="Choose work location">
                <button type="button" className={`work-mode-card work-mode-office${workMode === 'WFO' ? ' work-mode-selected' : ''}`}
                  onClick={() => setWorkMode('WFO')} disabled={actionPending} aria-pressed={workMode === 'WFO'}>
                  <Building2 size={18} /><span>OFFICE</span>
                </button>
                <button type="button" className={`work-mode-card work-mode-home${workMode === 'WFH' ? ' work-mode-selected' : ''}`}
                  onClick={() => setWorkMode('WFH')} disabled={actionPending} aria-pressed={workMode === 'WFH'}>
                  <Home size={18} /><span>HOME</span>
                </button>
              </div>}
            <button type="button" className={`button ${attendance.checkedIn ? 'button-danger' : 'button-success'}`} onClick={() => void toggleAttendance()} disabled={actionPending}>
              {actionPending ? 'Saving…' : attendance.checkedIn ? 'Check out' : 'Check in'}
            </button>
          </div>
          {actionError && <p className="form-error" role="alert">{actionError}</p>}
        </div>
        <div className="attendance-week">
          <div className="week-days">
            {attendance.week.map((day) => (
              <span key={day.date}>
                <b>{new Date(day.date).getDate()}</b>
                <small>{day.status}</small>
              </span>
            ))}
          </div>
          <div className="progress-track"><i style={{ width: `${weekPercent}%` }} /></div>
          <div className="attendance-meta">
            <span>{hours(attendance.regularSecondsThisWeek)} regular</span>
            <span>{hours(attendance.overtimeSecondsThisWeek)} overtime</span>
            <span>{weekPercent}% of weekly target</span>
          </div>
        </div>
      </section>

      {canSeeTeam && <div className="stat-grid">
        <StatCard label="Total workforce" value={workforce.total} caption="Active employees" icon={UsersRound} accent="blue" href="/users" />
        <StatCard label="Present" value={workforce.present} caption={`Checked in on ${data.date}`} icon={CheckCircle2} accent="green" href={`/attendance-overview?date=${data.date}&status=Present`} />
        <StatCard label="Absent" value={workforce.absent} caption={`Total minus present on ${data.date}`} icon={Users} accent="orange" href={`/attendance-overview?date=${data.date}&status=Absent`} />
        <StatCard label="Leave approvals" value={workforce.pendingApprovals} caption="Pending requests you can decide" icon={Clock} accent="pink" href="/leave?approvals=pending" />
      </div>}

      <div className={`dashboard-grid${canSeeTeam ? '' : ' dashboard-grid-role'}`}>
        {canSeeTeam && <section className="panel">
          <PanelHeading title="Team status" subtitle={`Attendance records for ${data.date}.`} />
          {visibleTeam.length === 0 ? <p className="muted">No team attendance records are available for this date.</p> : (
            <div className="table-scroll team-status-scroll"><table className="data-table">
              <thead><tr><th>Employee</th><th>Role</th><th>Status</th><th>Work mode</th><th>Check-in</th></tr></thead>
              <tbody>{visibleTeam.map((member) => <tr key={member.userId}>
                <td><strong>{member.displayName}</strong><small>{member.employeeId}</small></td>
                <td>{member.role.replace('_', ' ')}</td>
                <td><span className={`status-pill status-${member.status.toLowerCase()}`}>{member.status || '—'}</span></td>
                <td>{member.workMode ?? '—'}</td>
                <td>{member.startedAt ? new Intl.DateTimeFormat([], { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(new Date(member.startedAt)) : '—'}</td>
              </tr>)}</tbody>
            </table></div>
          )}
        </section>}
        <section className={`panel${canSeeTeam ? '' : ' dashboard-feed-panel'}`}>
          <PanelHeading title="Company feed" subtitle="Latest updates, decisions and upcoming events." />
          {feed.length === 0 ? (
            <p className="muted">No feed updates are available.</p>
          ) : (
            <ul className="feed-list">
              {feed.map((item) => (
                <li key={item.id}>
                  <strong>{item.title}</strong>
                  <span>{item.date}{item.time ? ` · ${item.time}` : ''}{item.place ? ` · ${item.place}` : ''}</span>
                  {item.description && <p>{item.description}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
        {!canSeeTeam && <>
          <section className="panel dashboard-side-card">
            <PanelHeading title="Project tasks" subtitle={`${visibleTasks.length} visible task${visibleTasks.length === 1 ? '' : 's'}.`} />
            {visibleTasks.length === 0 ? <p className="muted">No project tasks are available.</p> : (
              <div className="dashboard-task-list">
                {visibleTasks.slice(0, 6).map((task) => <article key={task.id}>
                  <strong>{task.title}</strong>
                  <small>{task.projectName} · {task.status.replace('_', ' ')}{task.dueDate ? ` · Due ${task.dueDate}` : ''}</small>
                </article>)}
              </div>
            )}
          </section>
        </>}
      </div>
    </div>
  );
}
