import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState, UploadProgress } from '../components/StatusState';
import { RecordDetails, RecordDetailsDialog } from '../components/RecordDetailsDialog';
import type {
  ComplaintRecord, HiringCandidate, HrFile, OnboardingRecord, PerformanceRecord, UserProfile,
} from '../types';

export function PeopleOperationsPage() {
  const path = useLocation().pathname;
  if (path === '/complaints') return <ComplaintsPage />;
  if (path === '/performance') return <PerformancePage />;
  if (path === '/hiring') return <HiringPage />;
  return <OnboardingPage />;
}

function ComplaintsPage() {
  const { token, user } = useAuth();
  const [records, setRecords] = useState<ComplaintRecord[]>([]);
  const [selected, setSelected] = useState<ComplaintRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const isHr = user?.role === 'ADMIN' || user?.role === 'HR';

  const load = useCallback(async () => {
    if (!token) return;
    setRecords(await api.complaints(token));
  }, [token]);

  useEffect(() => {
    load().catch((cause: unknown) => setError(message(cause, 'Complaints could not be loaded')))
      .finally(() => setLoading(false));
  }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api.submitComplaint(token, {
        category: String(form.get('category')),
        subject: String(form.get('subject')),
        description: String(form.get('description')),
        urgency: String(form.get('urgency')) as ComplaintRecord['urgency'],
        anonymous: form.get('anonymous') === 'on',
      });
      formElement.reset();
      await load();
    } catch (cause) {
      setError(message(cause, 'Complaint could not be submitted'));
    }
  }

  async function decide(record: ComplaintRecord, form: HTMLFormElement) {
    if (!token) return;
    const values = new FormData(form);
    try {
      const updated = await api.decideComplaint(token, record.id,
        String(values.get('status')) as ComplaintRecord['status'], String(values.get('resolution') ?? ''));
      setRecords((current) => current.map((item) => item.id === updated.id ? updated : item));
      setSelected(updated);
    } catch (cause) {
      setError(message(cause, 'Complaint could not be updated'));
    }
  }

  if (loading) return <StatusState loading />;
  return <div className="page-stack">
    <header className="welcome-row"><div><p className="eyebrow">Workplace</p><h1>Complaints & feedback</h1>
      <p className="muted">Submit a confidential concern and follow its review status.</p></div></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    <form className="panel auth-form" onSubmit={(event) => void submit(event)}>
      <h2>Raise a concern</h2>
      <label>Category<input name="category" required maxLength={80} placeholder="Workplace, safety, or other" /></label>
      <label>Subject<input name="subject" required maxLength={180} /></label>
      <label>Description<textarea name="description" required maxLength={3000} rows={4} /></label>
      <label>Urgency<select name="urgency" defaultValue="MEDIUM">
        <option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option>
      </select></label>
      <label className="active-toggle"><input type="checkbox" name="anonymous" /> Submit anonymously</label>
      <button className="button button-primary" type="submit">Submit concern</button>
    </form>
    <section className="panel"><h2>{isHr ? 'Submitted concerns' : 'My concerns'}</h2>
      {records.length === 0 ? <p className="muted">No concerns have been submitted.</p> : records.map((record) => (
        <article className="record-list-card" key={record.id}>
          <div className="record-preview">
            <strong>{record.subject}</strong>
            <span className="record-preview-meta">{record.category} · {record.urgency} · {record.status.replace('_', ' ')} · {record.anonymous ? 'Anonymous' : record.submitterName}</span>
            <p>{record.description}</p>
          </div>
          <button type="button" className="button button-secondary" onClick={() => setSelected(record)}>Advanced View</button>
        </article>
      ))}
    </section>
    <RecordDetailsDialog open={Boolean(selected)} title={selected?.subject ?? 'Concern'}
      eyebrow="Submitted concern" onClose={() => setSelected(null)}>
      {selected && <>
        <RecordDetails fields={[
          ['Category', selected.category], ['Urgency', selected.urgency], ['Status', selected.status.replace('_', ' ')],
          ['Submitted by', selected.anonymous ? 'Anonymous' : selected.submitterName],
          ['Submitted', new Date(selected.submittedAt).toLocaleString()],
          ['Description', selected.description], ['Resolution', selected.resolution],
        ]} />
        {isHr && <form className="auth-form" onSubmit={(event) => { event.preventDefault(); void decide(selected, event.currentTarget); }}>
          <label>Status<select name="status" defaultValue={selected.status}>
            <option value="OPEN">Open</option><option value="IN_REVIEW">In review</option><option value="RESOLVED">Resolved</option><option value="CLOSED">Closed</option>
          </select></label>
          <label>Resolution note<textarea name="resolution" defaultValue={selected.resolution} maxLength={2000} rows={3} /></label>
          <button className="button button-secondary" type="submit">Save decision</button>
        </form>}
      </>}
    </RecordDetailsDialog>
  </div>;
}

function PerformancePage() {
  const { token, user } = useAuth();
  const [records, setRecords] = useState<PerformanceRecord[]>([]);
  const [selected, setSelected] = useState<PerformanceRecord | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const canReview = user?.role === 'ADMIN' || user?.role === 'HR'
    || user?.role === 'PROJECT_MANAGER' || user?.role === 'TEAM_LEADER';

  const load = useCallback(async () => {
    if (!token) return;
    setRecords(await api.performance(token));
  }, [token]);

  useEffect(() => {
    load().catch((cause: unknown) => setError(message(cause, 'Performance records could not be loaded')))
      .finally(() => setLoading(false));
  }, [load]);

  async function review(event: FormEvent<HTMLFormElement>, record: PerformanceRecord) {
    event.preventDefault();
    if (!token) return;
    const formElement = event.currentTarget;
    const values = new FormData(formElement);
    try {
      const updated = await api.addPerformanceReview(token, record.userId, Number(values.get('rating')), String(values.get('review')));
      formElement.reset();
      setRecords((current) => current.map((item) => item.userId === updated.userId ? updated : item));
      setSelected(updated);
    } catch (cause) {
      setError(message(cause, 'Performance review could not be saved'));
    }
  }

  if (loading) return <StatusState loading />;
  const visibleRecords = records.filter((record) =>
    `${record.displayName} ${record.role.replace(/_/g, ' ')}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="page-stack">
    <header className="welcome-row"><div><p className="eyebrow">Growth</p><h1>Performance</h1>
      <p className="muted">Task delivery indicators and documented review history.</p></div>
      <input className="record-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search employees" aria-label="Search employees" />
    </header>
    {error && <p className="form-error" role="alert">{error}</p>}
    {visibleRecords.length === 0 ? <section className="panel"><p className="muted">{records.length ? 'No employees match your search.' : 'No performance records are visible in your scope.'}</p></section>
      : <section className="panel"><h2>Team performance</h2>{visibleRecords.map((record) => <article className="record-list-card" key={record.userId}>
        <div className="record-preview"><strong>{record.displayName}</strong>
          <span className="record-preview-meta">{record.role.replace(/_/g, ' ')} · {record.averageRating?.toFixed(1) ?? '—'} / 5 · {record.completedTasks}/{record.taskCount} tasks complete · {record.delayedTasks} overdue</span>
        </div>
        <button type="button" className="button button-secondary" onClick={() => setSelected(record)}>Advanced View</button>
      </article>)}</section>}
    <RecordDetailsDialog open={Boolean(selected)} title={selected?.displayName ?? 'Performance'}
      eyebrow="Performance record" onClose={() => setSelected(null)}>
      {selected && <>
        <RecordDetails fields={[
          ['Role', selected.role.replace(/_/g, ' ')], ['Tasks completed', `${selected.completedTasks} of ${selected.taskCount}`],
          ['Overdue tasks', selected.delayedTasks], ['Average rating', selected.averageRating?.toFixed(1) ?? '—'],
        ]} />
        <h3>Reviews</h3>
        {selected.reviews.length === 0 ? <p className="muted">No reviews recorded.</p> : selected.reviews.map((item) => <article className="task-comment" key={item.id}>
          <strong>{item.rating}/5 · {item.reviewerName}</strong><p>{item.review}</p>
          <small>{new Date(item.createdAt).toLocaleDateString()}</small>
        </article>)}
        {canReview && <form className="comment-compose" onSubmit={(event) => void review(event, selected)}>
          <label>Rating<select name="rating" defaultValue="5"><option value="5">5 · Excellent</option><option value="4">4 · Strong</option><option value="3">3 · Meets expectations</option><option value="2">2 · Needs improvement</option><option value="1">1 · Unsatisfactory</option></select></label>
          <input name="review" aria-label={`Review for ${selected.displayName}`} required maxLength={2000} placeholder="Write a review" />
          <button className="button button-secondary" type="submit">Add review</button>
        </form>}
      </>}
    </RecordDetailsDialog>
  </div>;
}

function HiringPage() {
  const { token } = useAuth();
  const [records, setRecords] = useState<HiringCandidate[]>([]);
  const [selected, setSelected] = useState<HiringCandidate | null>(null);
  const [candidateFiles, setCandidateFiles] = useState<HrFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadingCandidateId, setUploadingCandidateId] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setRecords(await api.hiringCandidates(token));
  }, [token]);

  useEffect(() => {
    load().catch((cause: unknown) => setError(message(cause, 'Hiring records could not be loaded')))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    if (!token || !selected) {
      setCandidateFiles([]);
      return;
    }
    const controller = new AbortController();
    api.candidateFiles(token, selected.id, controller.signal)
      .then((files) => {
        if (!controller.signal.aborted) setCandidateFiles(files);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(message(cause, 'Candidate documents could not be loaded'));
        }
      });
    return () => controller.abort();
  }, [token, selected]);

  async function createCandidate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api.createHiringCandidate(token, {
        fullName: String(form.get('fullName')), email: String(form.get('email')), phone: String(form.get('phone')),
        jobTitle: String(form.get('jobTitle')), experienceYears: Number(form.get('experienceYears')),
        skills: String(form.get('skills')), source: String(form.get('source')),
      });
      formElement.reset();
      await load();
    } catch (cause) {
      setError(message(cause, 'Candidate could not be added'));
    }
  }

  async function changeStatus(candidateId: string, status: HiringCandidate['status']) {
    if (!token) return;
    try {
      await api.updateHiringStatus(token, candidateId, status);
      await load();
    } catch (cause) {
      setError(message(cause, 'Candidate status could not be updated'));
    }
  }

  async function upload(candidateId: string, file?: File) {
    if (!token || !file || uploadingCandidateId) return;
    setUploadingCandidateId(candidateId);
    setUploadProgress(0);
    setError('');
    try {
      await api.uploadCandidateFile(token, candidateId, file, setUploadProgress);
      setSelected(records.find((candidate) => candidate.id === candidateId) ?? null);
      setCandidateFiles(await api.candidateFiles(token, candidateId));
    } catch (cause) {
      setError(message(cause, 'Candidate document could not be uploaded'));
    } finally {
      setUploadingCandidateId('');
      setUploadProgress(null);
    }
  }

  if (loading) return <StatusState loading />;
  return <div className="page-stack">
    <header className="welcome-row"><div><p className="eyebrow">Talent pipeline</p><h1>Hiring</h1>
      <p className="muted">Track candidate details, stages, and privately stored resumes.</p></div></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    <form className="panel auth-form" onSubmit={(event) => void createCandidate(event)}>
      <h2>Add candidate</h2>
      <label>Full name<input name="fullName" required maxLength={180} /></label>
      <label>Email<input type="email" name="email" required maxLength={254} /></label>
      <label>Phone<input name="phone" maxLength={30} /></label>
      <label>Position<input name="jobTitle" required maxLength={180} /></label>
      <label>Years of experience<input type="number" name="experienceYears" min="0" max="80" step="0.5" defaultValue="0" required /></label>
      <label>Skills<input name="skills" maxLength={1000} /></label>
      <label>Source<input name="source" maxLength={80} placeholder="Referral, careers page..." /></label>
      <button className="button button-primary" type="submit">Add candidate</button>
    </form>
    <section className="panel"><h2>Candidates</h2>
      {records.length === 0 ? <p className="muted">No candidates in the pipeline.</p> : <div className="table-scroll"><table className="data-table">
        <thead><tr><th>Candidate</th><th>Position</th><th>Experience</th><th>Stage</th><th>Documents</th></tr></thead>
        <tbody>{records.map((candidate) => <tr key={candidate.id}>
          <td>{candidate.fullName}<small>{candidate.email} · {candidate.source || 'Source not set'}</small></td>
          <td>{candidate.jobTitle}<small>{candidate.skills}</small></td><td>{candidate.experienceYears} years</td>
          <td><select aria-label={`Stage for ${candidate.fullName}`} value={candidate.status} onChange={(event) => void changeStatus(candidate.id, event.target.value as HiringCandidate['status'])}>
            <option value="NEW">New</option><option value="SCREENING">Screening</option><option value="INTERVIEW">Interview</option><option value="SELECTED">Selected</option><option value="REJECTED">Rejected</option>
          </select></td>
          <td><button type="button" className="button button-secondary" onClick={() => setSelected(candidate)}>Advanced View</button>
            <label className="file-upload-button compact">{uploadingCandidateId === candidate.id ? `Uploading ${uploadProgress ?? 0}%` : 'Upload'}<input type="file" accept="image/png,image/jpeg,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx" disabled={Boolean(uploadingCandidateId)} onChange={(event) => void upload(candidate.id, event.target.files?.[0])} /></label></td>
        </tr>)}</tbody>
      </table></div>}
      {uploadProgress !== null && <UploadProgress label="Candidate document" value={uploadProgress} />}
    </section>
    <RecordDetailsDialog open={Boolean(selected)} title={selected?.fullName ?? 'Candidate'}
      eyebrow="Hiring candidate" onClose={() => setSelected(null)}>
      {selected && <>
        <RecordDetails fields={[
          ['Position', selected.jobTitle], ['Stage', selected.status], ['Email', selected.email], ['Phone', selected.phone],
          ['Experience', `${selected.experienceYears} years`], ['Skills', selected.skills], ['Source', selected.source],
          ['Added', new Date(selected.createdAt).toLocaleString()],
        ]} />
        <h3>Candidate documents</h3>
        <HrFileList files={candidateFiles} token={token} />
      </>}
    </RecordDetailsDialog>
  </div>;
}

function OnboardingPage() {
  const { token, user } = useAuth();
  const [records, setRecords] = useState<OnboardingRecord[]>([]);
  const [selected, setSelected] = useState<OnboardingRecord | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadingRecordId, setUploadingRecordId] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const isHr = user?.role === 'ADMIN' || user?.role === 'HR';

  const load = useCallback(async () => {
    if (!token) return [];
    const available = await api.onboardings(token);
    setRecords(available);
    if (isHr) setUsers((await api.users(token)).filter((person) => person.active
      && ['EMPLOYEE', 'TEAM_LEADER', 'PROJECT_MANAGER'].includes(person.role)));
    return available;
  }, [isHr, token]);

  useEffect(() => {
    load().catch((cause: unknown) => setError(message(cause, 'Onboarding records could not be loaded')))
      .finally(() => setLoading(false));
  }, [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api.createOnboarding(token, {
        userId: String(form.get('userId')), startDate: String(form.get('startDate')),
        checklist: String(form.get('checklist')).split('\n').map((line) => line.trim()).filter(Boolean),
      });
      formElement.reset();
      await load();
    } catch (cause) {
      setError(message(cause, 'Onboarding checklist could not be created'));
    }
  }

  async function setCompleted(record: OnboardingRecord, itemId: string, completed: boolean) {
    if (!token) return;
    try {
      const updated = await api.updateOnboardingItem(token, record.id, itemId, completed);
      setRecords((current) => current.map((item) => item.id === updated.id ? updated : item));
      setSelected(updated);
    } catch (cause) {
      setError(message(cause, 'Checklist item could not be updated'));
    }
  }

  async function upload(recordId: string, file?: File) {
    if (!token || !file || uploadingRecordId) return;
    setUploadingRecordId(recordId);
    setUploadProgress(0);
    setError('');
    try {
      await api.uploadOnboardingFile(token, recordId, file, setUploadProgress);
      const updated = await load();
      setSelected(updated.find((record) => record.id === recordId) ?? null);
    } catch (cause) {
      setError(message(cause, 'Onboarding document could not be uploaded'));
    } finally {
      setUploadingRecordId('');
      setUploadProgress(null);
    }
  }

  if (loading) return <StatusState loading />;
  return <div className="page-stack">
    <header className="welcome-row"><div><p className="eyebrow">New joiners</p><h1>Onboarding</h1>
      <p className="muted">Track setup tasks and employee documents in a private checklist.</p></div></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    {isHr && <form className="panel auth-form onboarding-create" onSubmit={(event) => void create(event)}>
      <h2>Create onboarding checklist</h2>
      <label>Employee<select name="userId" required defaultValue=""><option value="" disabled>Select an employee</option>
        {users.filter((person) => !records.some((record) => record.userId === person.id)).map((person) => <option key={person.id} value={person.id}>{person.displayName} · {person.employeeId}</option>)}
      </select></label>
      <label>Start date<input type="date" name="startDate" required /></label>
      <label>Checklist items<textarea name="checklist" rows={4} required placeholder={'Welcome meeting\nAccount setup\nPolicy acknowledgement'} /></label>
      <button className="button button-primary" type="submit">Create checklist</button>
    </form>}
    {records.length === 0 ? <section className="panel"><p className="muted">No onboarding checklist is available.</p></section>
      : records.map((record) => <article className="record-list-card" key={record.id}>
        <div className="record-preview">
          <strong>{record.displayName}</strong>
          <span className="record-preview-meta">Start date {record.startDate} · {record.status.replace('_', ' ')} · {record.items.filter((item) => item.completed).length}/{record.items.length} tasks complete</span>
        </div>
        <button type="button" className="button button-secondary" onClick={() => setSelected(record)}>Advanced View</button>
      </article>)}
    <RecordDetailsDialog open={Boolean(selected)} title={selected?.displayName ?? 'Onboarding'}
      eyebrow="Onboarding checklist" onClose={() => setSelected(null)}>
      {selected && <>
        <RecordDetails fields={[
          ['Start date', selected.startDate], ['Status', selected.status.replace('_', ' ')],
          ['Progress', `${selected.items.filter((item) => item.completed).length} of ${selected.items.length} tasks complete`],
        ]} />
        <h3>Checklist</h3>
        <ul className="capability-list">{selected.items.map((item) => <li key={item.id}>
          <label className="active-toggle"><input type="checkbox" checked={item.completed} onChange={(event) => void setCompleted(selected, item.id, event.target.checked)} />{item.title}</label>
        </li>)}</ul>
        <label className="file-upload-button">{uploadingRecordId === selected.id ? `Uploading ${uploadProgress ?? 0}%` : 'Upload onboarding document'}<input type="file" accept="image/png,image/jpeg,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx" disabled={Boolean(uploadingRecordId)} onChange={(event) => void upload(selected.id, event.target.files?.[0])} /></label>
        {uploadingRecordId === selected.id && uploadProgress !== null && <UploadProgress label="Onboarding document" value={uploadProgress} />}
        <HrFileList files={selected.files} token={token} />
      </>}
    </RecordDetailsDialog>
  </div>;
}

function HrFileList({ files, token }: { files: HrFile[]; token: string | null }) {
  const [error, setError] = useState('');

  async function download(file: HrFile) {
    if (!token) return;
    try {
      const blob = await api.hrFile(token, file.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.originalFilename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(message(cause, 'Document could not be downloaded'));
    }
  }

  return <div className="project-file-list">
    {error && <p className="form-error" role="alert">{error}</p>}
    {files.length === 0 ? <p className="muted">No documents attached.</p> : files.map((file) => (
      <div key={file.id}><span>{file.originalFilename}<small>{file.uploadedByName} · {(file.fileSize / 1024).toFixed(0)} KB</small></span>
        <button type="button" className="button button-secondary" onClick={() => void download(file)}>Download</button></div>
    ))}
  </div>;
}

function message(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}
