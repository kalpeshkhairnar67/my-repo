import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState, UploadProgress } from '../components/StatusState';
import type { LeaveBalance, LeavePolicy, LeaveRequestRecord, LeaveType } from '../types';

function currentLeaveYear(): number {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric' }).format(new Date()));
}

export function LeavePage() {
  const { token, user } = useAuth();
  const [searchParams] = useSearchParams();
  const [year, setYear] = useState(currentLeaveYear);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [requests, setRequests] = useState<LeaveRequestRecord[]>([]);
  const [policy, setPolicy] = useState<LeavePolicy | null>(null);
  const [leaveType, setLeaveType] = useState<LeaveType>('PAID');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [certificate, setCertificate] = useState<File | undefined>();
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [busyRequestId, setBusyRequestId] = useState('');
  const [error, setError] = useState('');
  const applicationForm = useRef<HTMLFormElement>(null);
  const loadSequence = useRef(0);
  const hasLoaded = useRef(false);
  const isPeopleAdmin = user?.role === 'ADMIN' || user?.role === 'HR';
  const canEditPolicy = user?.role === 'ADMIN';

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    const sequence = ++loadSequence.current;
    if (!hasLoaded.current) setLoading(true);
    setError('');
    try {
      const [balanceRows, requestRows, currentPolicy] = await Promise.all([
        api.leaveBalances(token, year, undefined, signal),
        api.leaveRequests(token, signal),
        isPeopleAdmin ? api.leavePolicy(token, signal) : Promise.resolve(null),
      ]);
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setBalances(balanceRows);
      setRequests(requestRows);
      setPolicy(currentPolicy);
      hasLoaded.current = true;
    } catch (cause) {
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setError(cause instanceof Error ? cause.message : 'Leave records could not be loaded');
    } finally {
      if (!signal?.aborted && sequence === loadSequence.current) setLoading(false);
    }
  }, [isPeopleAdmin, token, year]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      loadSequence.current += 1;
    };
  }, [load]);

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setSaving(true);
    setError('');
    try {
      const created = await api.applyForLeave(
        token,
        { leaveType, startDate, endDate, reason },
        certificate,
        certificate ? setUploadProgress : undefined,
      );
      setRequests((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setStartDate('');
      setEndDate('');
      setReason('');
      setCertificate(undefined);
      applicationForm.current?.reset();
      try {
        setBalances(await api.leaveBalances(token, year));
      } catch (cause) {
        setError(`Leave request was submitted, but balances could not be refreshed: ${
          cause instanceof Error ? cause.message : 'Unknown error'
        }`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Leave request could not be submitted');
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  }

  async function decide(requestId: string, status: 'APPROVED' | 'REJECTED') {
    if (!token) return;
    setBusyRequestId(requestId);
    setError('');
    try {
      const updated = await api.decideLeave(token, requestId, status, decisionNotes[requestId] ?? '');
      setRequests((current) => current.map((item) => item.id === updated.id ? updated : item));
      try {
        setBalances(await api.leaveBalances(token, year));
      } catch (cause) {
        setError(`Decision was saved, but balances could not be refreshed: ${
          cause instanceof Error ? cause.message : 'Unknown error'
        }`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Leave decision could not be saved');
    } finally {
      setBusyRequestId('');
    }
  }

  async function downloadCertificate(item: LeaveRequestRecord) {
    if (!token || !item.attachmentId) return;
    setError('');
    try {
      const blob = await api.leaveAttachment(token, item.attachmentId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = item.attachmentName ?? 'medical-certificate';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Certificate could not be downloaded');
    }
  }

  async function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !policy) return;
    setSaving(true);
    setError('');
    try {
      setPolicy(await api.updateLeavePolicy(token, policy));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Leave policy could not be saved');
    } finally {
      setSaving(false);
    }
  }

  const canDecide = (item: LeaveRequestRecord) => {
    if (!user || item.status !== 'PENDING' || item.applicantId === user.id) return false;
    if (user.role === 'ADMIN') return item.applicantRole === 'HR';
    return user.role === 'HR'
      && ['EMPLOYEE', 'TEAM_LEADER', 'PROJECT_MANAGER'].includes(item.applicantRole);
  };
  const approvalView = searchParams.get('approvals') === 'pending';
  const visibleRequests = approvalView ? requests.filter(canDecide) : requests;
  useEffect(() => {
    if (!approvalView || loading) return;
    document.getElementById('leave-requests')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [approvalView, loading]);
  const approvedByMonth = requests.filter((item) => item.status === 'APPROVED').reduce<Record<string, number>>((months, item) => {
    const month = item.startDate.slice(0, 7);
    months[month] = (months[month] ?? 0) + item.requestedDays;
    return months;
  }, {});
  const chartMonths = Object.entries(approvedByMonth).sort(([first], [second]) => first.localeCompare(second)).slice(-6);
  const maxMonthDays = Math.max(1, ...chartMonths.map(([, days]) => days));

  if (loading) return <StatusState loading />;
  if (error && balances.length === 0 && requests.length === 0) {
    return <StatusState message={error} onRetry={() => void load()} />;
  }

  return (
    <div className="page-stack">
      <div className="welcome-row">
        <div><p className="eyebrow">Time away from work</p><h1>Leave management</h1>
          <p className="muted">Paid leave is for future dates; sick leave may start today. Non-working days are excluded from balances.</p></div>
        <label className="search-label">Leave year<input type="number" min={2000} max={2200} value={year} onChange={(event) => {
          if (event.target.value) setYear(Number(event.target.value));
        }} /></label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}

      <section className="leave-balance-grid">
        {balances.map((balance) => (
          <article className={`leave-balance-card leave-${balance.leaveType.toLowerCase()}`} key={balance.leaveType}>
            <span>{balance.leaveType === 'PAID' ? 'Paid leave' : 'Sick leave'} · {balance.year}</span>
            <strong>{balance.availableDays}</strong>
            <small>days available of {balance.entitledDays} · {balance.usedDays} used · {balance.pendingDays} pending</small>
          </article>
        ))}
      </section>

      <section className="panel">
        <h2>Apply for leave</h2>
        <form ref={applicationForm} className="leave-application-form" onSubmit={(event) => void apply(event)}>
          <label>Leave type<select value={leaveType} onChange={(event) => setLeaveType(event.target.value as LeaveType)}>
            <option value="PAID">Paid leave</option><option value="SICK">Sick leave</option>
          </select></label>
          <label>Start date<input type="date" required value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label>
          <label>End date<input type="date" required min={startDate || undefined} value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label>
          <label className="leave-reason">Reason<textarea required maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          {leaveType === 'SICK' && <label>Medical certificate (PDF, PNG or JPEG; max 5 MB)<input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={(event) => setCertificate(event.target.files?.[0])} /></label>}
          <button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Submitting…' : 'Submit request'}</button>
          {uploadProgress !== null && <UploadProgress label="Medical certificate" value={uploadProgress} />}
        </form>
        {policy && <p className="muted">A certificate is required for sick leave exceeding {policy.sickCertificateAfterDays} working days.</p>}
      </section>

      {policy && <section className="panel">
        <h2>Leave policy</h2>
        {canEditPolicy ? (
          <form className="policy-form" onSubmit={(event) => void savePolicy(event)}>
            <label>Paid days per year<input type="number" min={0} max={365} value={policy.paidDaysPerYear} onChange={(event) => setPolicy({ ...policy, paidDaysPerYear: Number(event.target.value) })} /></label>
            <label>Sick days per year<input type="number" min={0} max={365} value={policy.sickDaysPerYear} onChange={(event) => setPolicy({ ...policy, sickDaysPerYear: Number(event.target.value) })} /></label>
            <label>Certificate threshold (working days)<input type="number" min={0} max={365} value={policy.sickCertificateAfterDays} onChange={(event) => setPolicy({ ...policy, sickCertificateAfterDays: Number(event.target.value) })} /></label>
            <button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save policy'}</button>
          </form>
        ) : <p className="muted">{policy.paidDaysPerYear} paid and {policy.sickDaysPerYear} sick days per year.</p>}
      </section>}

      <section className="panel">
        <h2 id="leave-requests">{approvalView ? 'Leave approvals' : 'Leave history and approvals'}</h2>
        {visibleRequests.length === 0 ? <p className="muted">{approvalView ? 'No pending leave requests need your decision.' : 'No leave requests have been submitted.'}</p> : (
          <div className="table-scroll"><table className="data-table leave-table">
            <thead><tr><th>Employee</th><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Status</th><th>Decision</th></tr></thead>
            <tbody>{visibleRequests.map((item) => (
              <tr key={item.id}>
                <td><strong>{item.applicantName}</strong><small>{item.employeeId} · {item.applicantRole.replace('_', ' ')}</small></td>
                <td>{item.leaveType}</td>
                <td>{item.startDate} – {item.endDate}</td>
                <td>{item.requestedDays}</td>
                <td>{item.reason}{item.attachmentId && <button type="button" className="text-button" onClick={() => void downloadCertificate(item)}>Download certificate</button>}</td>
                <td><span className={`status-pill status-${item.status.toLowerCase()}`}>{item.status}</span></td>
                <td>{canDecide(item) ? <div className="leave-decision">
                  <input aria-label={`Decision note for ${item.applicantName}`} maxLength={1000} placeholder="Optional note" value={decisionNotes[item.id] ?? ''} onChange={(event) => setDecisionNotes((notes) => ({ ...notes, [item.id]: event.target.value }))} />
                  <div><button type="button" className="button button-success" disabled={busyRequestId === item.id} onClick={() => void decide(item.id, 'APPROVED')}>Approve</button>
                    <button type="button" className="button button-danger" disabled={busyRequestId === item.id} onClick={() => void decide(item.id, 'REJECTED')}>Reject</button></div>
                </div> : item.decidedAt ? `${item.decidedByName ?? 'Approver'} · ${new Date(item.decidedAt).toLocaleDateString()}` : '—'}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="panel">
        <h2>Approved leave by month</h2>
        {chartMonths.length === 0 ? <p className="muted">No approved leave has been recorded yet.</p> : (
          <div className="monthly-chart leave-monthly-chart" role="img" aria-label="Approved leave by month">
            {chartMonths.map(([month, days]) => <div className="chart-column" key={month} title={`${month}: ${days} days`}>
              <i style={{ height: `${Math.max(3, (days / maxMonthDays) * 100)}%` }} /><small>{month}</small>
            </div>)}
          </div>
        )}
      </section>
    </div>
  );
}
