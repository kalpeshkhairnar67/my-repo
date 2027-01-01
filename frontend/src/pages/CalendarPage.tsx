import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState } from '../components/StatusState';
import type { AttendancePolicy, CalendarDay } from '../types';

function currentMonth(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7);
}

export function CalendarPage() {
  const { token, user } = useAuth();
  const [month, setMonth] = useState(currentMonth);
  const [days, setDays] = useState<CalendarDay[]>([]);
  const [policy, setPolicy] = useState<AttendancePolicy | null>(null);
  const [dayDate, setDayDate] = useState('');
  const [dayType, setDayType] = useState<CalendarDay['dayType']>('HOLIDAY');
  const [label, setLabel] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const hasLoaded = useRef(false);
  const policyLoaded = useRef(false);
  const loadSequence = useRef(0);
  const canEditPolicy = user?.role === 'ADMIN';

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    const sequence = ++loadSequence.current;
    if (!hasLoaded.current) setLoading(true);
    setError('');
    try {
      const [calendarDays, attendancePolicy] = await Promise.all([
        api.calendarMonth(token, month, signal),
        policyLoaded.current ? Promise.resolve(null) : api.attendancePolicy(token, signal),
      ]);
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setDays(calendarDays);
      if (attendancePolicy) {
        setPolicy(attendancePolicy);
        policyLoaded.current = true;
      }
    } catch (cause) {
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setError(cause instanceof Error ? cause.message : 'Calendar could not be loaded');
    } finally {
      if (!signal?.aborted && sequence === loadSequence.current) {
        hasLoaded.current = true;
        setLoading(false);
      }
    }
  }, [month, token]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      loadSequence.current += 1;
    };
  }, [load]);

  async function saveDay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !dayDate) return;
    setSaving(true);
    setError('');
    try {
      const updated = await api.setCalendarDay(token, dayDate, dayType, label);
      setDays((current) => [
        ...current.filter((day) => day.date !== updated.date),
        ...(updated.date.startsWith(`${month}-`) ? [updated] : []),
      ].sort((first, second) => first.date.localeCompare(second.date)));
      setLabel('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Calendar change could not be saved');
    } finally {
      setSaving(false);
    }
  }

  async function removeDay(date: string) {
    if (!token) return;
    setError('');
    try {
      await api.removeCalendarDay(token, date);
      setDays((current) => current.filter((day) => day.date !== date));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Calendar override could not be removed');
    }
  }

  async function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !policy) return;
    setSaving(true);
    setError('');
    try {
      const updated = await api.updateAttendancePolicy(token, {
        workStart: policy.workStart.slice(0, 5),
        workEnd: policy.workEnd.slice(0, 5),
        weeklyTargetHours: policy.weeklyTargetHours,
        lateThresholdMinutes: policy.lateThresholdMinutes,
        overtimeReviewHours: policy.overtimeReviewHours,
      });
      setPolicy(updated);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Attendance policy could not be saved');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <StatusState loading />;
  if (error && !policy) return <StatusState message={error} onRetry={() => void load()} />;

  return (
    <div className="page-stack">
      <div className="welcome-row">
        <div><p className="eyebrow">Working days & holidays</p><h1>Office calendar</h1>
          <p className="muted">Monday through Saturday are working days. Sunday is the weekly holiday. Public holidays must be entered from the official Maharashtra calendar.</p></div>
        <label className="search-label">Month<input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <section className="panel">
        <h2>Calendar overrides · {month}</h2>
        <form className="calendar-form" onSubmit={(event) => void saveDay(event)}>
          <label>Date<input type="date" required value={dayDate} onChange={(event) => setDayDate(event.target.value)} /></label>
          <label>Type<select value={dayType} onChange={(event) => setDayType(event.target.value as CalendarDay['dayType'])}>
            <option value="HOLIDAY">Holiday</option><option value="OFF_DAY">Off day</option><option value="WORKING_SATURDAY">Working Saturday</option>
          </select></label>
          <label>Label<input maxLength={160} value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Optional" /></label>
          <button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save override'}</button>
        </form>
        {days.length === 0 ? <p className="muted">No calendar overrides for this month.</p> : (
          <ul className="calendar-list">{days.map((day) => <li key={day.date}>
            <div><strong>{day.date}</strong><span>{day.dayType.replace('_', ' ')}{day.label ? ` · ${day.label}` : ''}</span></div>
            <button type="button" className="button button-secondary" onClick={() => void removeDay(day.date)}>Remove</button>
          </li>)}</ul>
        )}
      </section>
      {policy && <section className="panel">
        <h2>Attendance policy</h2>
        <p className="muted">Timezone: {policy.timezone}. Regular hours are fixed at 09:30–18:30, auto-checkout is at 18:30, and the weekly target is 54 hours.</p>
        <form className="policy-form" onSubmit={(event) => void savePolicy(event)}>
          <label>Work starts<input type="time" value={policy.workStart.slice(0, 5)} readOnly /></label>
          <label>Work ends<input type="time" value={policy.workEnd.slice(0, 5)} readOnly /></label>
          <label>Weekly target (hours)<input type="number" value={policy.weeklyTargetHours} readOnly /></label>
          <label>Late threshold (minutes)<input type="number" min={0} required disabled={!canEditPolicy} value={policy.lateThresholdMinutes} onChange={(event) => setPolicy({ ...policy, lateThresholdMinutes: Number(event.target.value) })} /></label>
          <label>Overtime review window (hours)<input type="number" min={1} required disabled={!canEditPolicy} value={policy.overtimeReviewHours} onChange={(event) => setPolicy({ ...policy, overtimeReviewHours: Number(event.target.value) })} /></label>
          {canEditPolicy && <button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save policy'}</button>}
        </form>
      </section>}
    </div>
  );
}
