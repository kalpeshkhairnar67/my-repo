import { Building2, Home } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState } from '../components/StatusState';
import type { AttendanceHistory, AttendanceSummary, AttendanceTeamMember, AttendanceWorkMode } from '../types';

function localDateInKolkata(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
}

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

function formatIndiaDateTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function teamStatusFromQuery(value: string | null): string {
  return ['Present', 'Absent', 'Late', 'On leave', 'Holiday'].includes(value ?? '') ? value! : 'ALL';
}

function validDateParam(value: string | null, fallback: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? fallback : value;
}

export function AttendancePage({ teamMode = false }: { teamMode?: boolean }) {
  const { token, user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const today = localDateInKolkata(new Date());
  const monthStart = `${today.slice(0, 7)}-01`;
  const previousWeekDay = new Date(`${today}T12:00:00Z`);
  previousWeekDay.setUTCDate(previousWeekDay.getUTCDate() - 7);
  const previousWeekDate = previousWeekDay.toISOString().slice(0, 10);
  const [history, setHistory] = useState<AttendanceHistory[]>([]);
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [previousWeekSummary, setPreviousWeekSummary] = useState<AttendanceSummary | null>(null);
  const [rangeFrom, setRangeFrom] = useState(() => validDateParam(searchParams.get('from'), monthStart));
  const [rangeTo, setRangeTo] = useState(() => validDateParam(searchParams.get('to'), today));
  const [team, setTeam] = useState<AttendanceTeamMember[]>([]);
  const [teamDate, setTeamDate] = useState(() => validDateParam(searchParams.get('date'), today));
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState(() => teamStatusFromQuery(searchParams.get('status')));
  const [workMode, setWorkMode] = useState<AttendanceWorkMode>('WFO');
  const [loading, setLoading] = useState(true);
  const [actionPending, setActionPending] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const loadSequence = useRef(0);
  const canSeeTeam = user?.role === 'ADMIN' || user?.role === 'HR';

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    const sequence = ++loadSequence.current;
    setError('');
    try {
      if (teamMode) {
        const teamRows = canSeeTeam ? await api.attendanceTeam(token, teamDate, signal) : [];
        if (sequence !== loadSequence.current) return;
        setTeam(teamRows);
        return;
      }
      const [personalHistory, summaryData, previousSummary] = await Promise.all([
        api.attendanceHistory(token, rangeFrom, rangeTo, signal),
        api.attendanceSummary(token, undefined, signal),
        api.attendanceSummary(token, previousWeekDate, signal),
      ]);
      if (sequence !== loadSequence.current) return;
      setHistory(personalHistory);
      setSummary(summaryData);
      setPreviousWeekSummary(previousSummary);
    } catch (cause) {
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setError(cause instanceof Error ? cause.message : 'Attendance records could not be loaded');
    } finally {
      if (sequence === loadSequence.current && !signal?.aborted) setLoading(false);
    }
  }, [canSeeTeam, previousWeekDate, rangeFrom, rangeTo, teamDate, teamMode, token]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function toggleAttendance() {
    if (!token || !summary || actionPending) return;
    setActionPending(true);
    setActionError('');
    try {
      const updatedSummary = summary.checkedIn
        ? await api.checkOut(token)
        : await api.checkIn(token, workMode);
      setSummary(updatedSummary);
      try {
        setHistory(await api.attendanceHistory(token, rangeFrom, rangeTo));
      } catch (cause) {
        setActionError(`Attendance was updated, but history could not be refreshed: ${
          cause instanceof Error ? cause.message : 'Unknown error'
        }`);
      }
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Attendance could not be updated');
    } finally {
      setActionPending(false);
    }
  }

  async function exportTeam() {
    if (!token) return;
    setError('');
    try {
      const blob = await api.attendanceTeamCsv(token, teamDate);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `attendance-${teamDate}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Attendance export could not be downloaded');
    }
  }

  const historyByDate = history.reduce<Record<string, { regular: number; overtime: number }>>((days, item) => {
    const date = localDateInKolkata(new Date(item.startedAt));
    const day = days[date] ?? { regular: 0, overtime: 0 };
    if (item.type === 'REGULAR') day.regular += item.durationSeconds;
    else day.overtime += item.durationSeconds;
    days[date] = day;
    return days;
  }, {});
  const visibleHistory = history.filter((item) => typeFilter === 'ALL' || item.type === typeFilter);
  const visibleTeam = team.filter((member) =>
    !(user?.role === 'HR' && member.role === 'ADMIN')
    && (statusFilter === 'ALL' || member.status === statusFilter));
  const monthDays = Array.from({ length: Number(today.slice(8, 10)) }, (_, index) => {
    const date = `${today.slice(0, 8)}${String(index + 1).padStart(2, '0')}`;
    return { date, ...(historyByDate[date] ?? { regular: 0, overtime: 0 }) };
  });

  if (loading && !summary) return <StatusState loading />;
  if (error && history.length === 0 && team.length === 0) {
    return <StatusState message={error} onRetry={() => void load()} />;
  }

  return (
    <div className="page-stack">
      <div className="welcome-row">
        <div><p className="eyebrow">Attendance records</p><h1>{teamMode ? 'Attendance overview' : 'My attendance'}</h1>
          <p className="muted">Attendance times are recorded in Asia/Kolkata. Regular hours stop at the scheduled work end.</p></div>
        <button type="button" className="button button-secondary" onClick={() => void load()}>Refresh</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}

      {!teamMode && summary && <section className="panel attendance-action-panel">
        <div>
          <h2>{summary.checkedIn ? 'You are checked in' : 'No active attendance session'}</h2>
          <p className="muted">{summary.checkedIn
            ? `Work mode: ${summary.workMode ?? 'WFO'}`
            : 'Choose your work location before checking in.'}</p>
        </div>
        {!summary.checkedIn && <div className="attendance-page-work-modes" role="group" aria-label="Choose work location">
          <button type="button" className={`attendance-page-work-mode${workMode === 'WFO' ? ' attendance-page-work-mode-selected' : ''}`}
            onClick={() => setWorkMode('WFO')} disabled={actionPending} aria-pressed={workMode === 'WFO'}>
            <Building2 size={18} /><span>OFFICE</span>
          </button>
          <button type="button" className={`attendance-page-work-mode${workMode === 'WFH' ? ' attendance-page-work-mode-selected' : ''}`}
            onClick={() => setWorkMode('WFH')} disabled={actionPending} aria-pressed={workMode === 'WFH'}>
            <Home size={18} /><span>HOME</span>
          </button>
        </div>}
        <button type="button" className={`button ${summary.checkedIn ? 'button-danger' : 'button-success'}`}
          onClick={() => void toggleAttendance()} disabled={actionPending}>
          {actionPending ? 'Saving…' : summary.checkedIn ? 'Check out' : 'Check in'}
        </button>
        {actionError && <p className="form-error" role="alert">{actionError}</p>}
      </section>}

      {teamMode && canSeeTeam && <section className="panel">
        <div className="panel-heading"><div><h2>Team status · {teamDate}</h2><p>Choose a day to inspect team attendance.</p></div>
          <div className="team-tools">
            <label className="search-label">Date<input type="date" value={teamDate} onChange={(event) => {
              const next = event.target.value;
              setTeamDate(next);
              const params = new URLSearchParams(searchParams);
              params.set('date', next);
              setSearchParams(params, { replace: true });
            }} /></label>
            <button type="button" className="button button-secondary" onClick={() => setTeamDate(today)}>Today</button>
            <button type="button" className="button button-secondary" onClick={() => {
              const prior = new Date(`${today}T12:00:00Z`);
              prior.setUTCDate(prior.getUTCDate() - 7);
              setTeamDate(prior.toISOString().slice(0, 10));
            }}>Previous week</button>
            <button type="button" className="button button-secondary" onClick={() => void exportTeam()}>Export CSV</button>
          </div>
        </div>
        <label className="search-label">Status
          <select value={statusFilter} onChange={(event) => {
            const next = event.target.value;
            setStatusFilter(next);
            const params = new URLSearchParams(searchParams);
            if (next === 'ALL') params.delete('status');
            else params.set('status', next);
            setSearchParams(params, { replace: true });
          }}>
            <option value="ALL">All statuses</option><option value="Present">Present</option>
            <option value="Absent">Absent</option><option value="Late">Late</option>
            <option value="On leave">On leave</option><option value="Holiday">Holiday</option>
          </select>
        </label>
        {visibleTeam.length === 0 ? <p className="muted">No employees match this status.</p> : (
          <div className="table-scroll"><table className="data-table">
            <thead><tr><th>Employee</th><th>Role</th><th>Status</th><th>Work mode</th><th>Check-in</th></tr></thead>
            <tbody>{visibleTeam.map((member) => <tr key={member.userId}>
              <td><strong>{member.displayName}</strong><small>{member.employeeId}</small></td>
              <td>{member.role.replace('_', ' ')}</td>
              <td><span className={`status-pill status-${member.status.toLowerCase().replace(/\s+/g, '-')}`}>{member.status || 'Not started'}</span></td>
              <td>{member.workMode ?? '—'}</td>
              <td>{member.startedAt ? new Intl.DateTimeFormat([], { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(new Date(member.startedAt)) : '—'}</td>
            </tr>)}</tbody>
          </table></div>
        )}
      </section>}

      {!teamMode && <section className="panel">
        <div className="panel-heading"><div><h2>My sessions · {rangeFrom} to {rangeTo}</h2><p>Regular and overtime are tracked separately.</p></div>
          <div className="team-tools">
            <label className="search-label">From<input type="date" value={rangeFrom} onChange={(event) => {
              const next = event.target.value;
              setRangeFrom(next);
              const params = new URLSearchParams(searchParams);
              params.set('from', next);
              setSearchParams(params, { replace: true });
            }} /></label>
            <label className="search-label">To<input type="date" value={rangeTo} onChange={(event) => {
              const next = event.target.value;
              setRangeTo(next);
              const params = new URLSearchParams(searchParams);
              params.set('to', next);
              setSearchParams(params, { replace: true });
            }} /></label>
            <label className="search-label">Segment<select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
              <option value="ALL">All segments</option><option value="REGULAR">Regular</option><option value="OVERTIME">Overtime</option>
            </select></label>
          </div>
        </div>
        {summary && <div className="attendance-summary-cards">
          <div><span>Regular today</span><strong>{formatDuration(summary.regularSecondsToday)}</strong></div>
          <div><span>Regular this week</span><strong>{formatDuration(summary.regularSecondsThisWeek)}</strong></div>
          <div><span>Overtime this week</span><strong>{formatDuration(summary.overtimeSecondsThisWeek)}</strong></div>
          <div><span>Weekly target</span><strong>{formatDuration(summary.weeklyTargetSeconds)}</strong></div>
          <div><span>Remaining regular time</span><strong>{formatDuration(Math.max(0, summary.weeklyTargetSeconds - summary.regularSecondsThisWeek))}</strong></div>
          <div><span>Previous week overtime</span><strong>{formatDuration(previousWeekSummary?.overtimeSecondsThisWeek ?? 0)}</strong></div>
        </div>}
        <h3 className="chart-title">Regular hours by day</h3>
        <div className="monthly-chart attendance-monthly-chart" role="img" aria-label="Regular attendance hours by day this month">
          {monthDays.map((day) => <div className="chart-column" key={day.date} title={`${day.date}: ${formatDuration(day.regular)}`}>
            <i style={{ height: `${Math.min(100, day.regular / 324)}%` }} />
            <small>{Number(day.date.slice(8, 10))}</small>
          </div>)}
        </div>
        {visibleHistory.length === 0 ? <p className="muted">No attendance sessions match this filter.</p> : (
          <div className="table-scroll"><table className="data-table">
            <thead><tr><th>Check-in</th><th>Check-out</th><th>Segment</th><th>Work mode</th><th>Duration</th><th>Review</th></tr></thead>
            <tbody>{visibleHistory.map((item) => <tr key={item.id}>
              <td>{formatIndiaDateTime(item.startedAt)}</td>
              <td>{item.checkedOutAt ? formatIndiaDateTime(item.checkedOutAt) : 'Open'}</td>
              <td>{item.type}</td>
              <td>{item.workMode}</td>
              <td>{formatDuration(item.durationSeconds)}</td>
              <td>{item.reviewRequired ? 'Awaiting HR/Admin' : '—'}</td>
            </tr>)}</tbody>
          </table></div>
        )}
      </section>}
    </div>
  );
}
