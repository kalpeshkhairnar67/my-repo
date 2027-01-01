import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState } from '../components/StatusState';
import type { Role, UserCreatePayload, UserProfile, UserUpdatePayload } from '../types';

const roles: Role[] = ['ADMIN', 'HR', 'PROJECT_MANAGER', 'TEAM_LEADER', 'EMPLOYEE'];
const initialForm: UserCreatePayload = {
  employeeId: '',
  displayName: '',
  username: '',
  email: '',
  password: '',
  role: 'EMPLOYEE',
};

function editableUser(user: UserProfile): UserUpdatePayload {
  return {
    employeeId: user.employeeId,
    displayName: user.displayName,
    username: user.username,
    email: user.email,
    role: user.role,
    active: user.active,
  };
}

function roleFromInput(value: string): Role {
  return roles.find((role) => role === value) ?? 'EMPLOYEE';
}

export function UsersPage() {
  const { token, user: currentUser } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [edits, setEdits] = useState<Record<string, UserUpdatePayload>>({});
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<UserCreatePayload>(initialForm);
  const [adding, setAdding] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const hasLoaded = useRef(false);
  const loadSequence = useRef(0);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    const sequence = ++loadSequence.current;
    if (!hasLoaded.current) setLoading(true);
    setError('');
    try {
      const records = await api.users(token, search, signal);
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setUsers(records);
      setEdits(Object.fromEntries(records.map((record) => [record.id, editableUser(record)])));
    } catch (cause) {
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setError(cause instanceof Error ? cause.message : 'Unable to load users');
    } finally {
      if (!signal?.aborted && sequence === loadSequence.current) {
        hasLoaded.current = true;
        setLoading(false);
      }
    }
  }, [search, token]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      loadSequence.current += 1;
    };
  }, [load]);

  const updateForm = <Key extends keyof UserCreatePayload>(key: Key, value: UserCreatePayload[Key]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const submitNewUser = async (event: FormEvent) => {
    event.preventDefault();
    if (!token) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.createUser(token, form);
      setForm(initialForm);
      setAdding(false);
      setNotice('User added.');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to add user');
    } finally {
      setSaving(false);
    }
  };

  const saveUser = async (userId: string) => {
    if (!token || !edits[userId]) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.updateUser(token, userId, edits[userId]);
      setNotice('User details saved.');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save user');
    } finally {
      setSaving(false);
    }
  };

  const resetPassword = async (target: UserProfile) => {
    if (!token || !window.confirm(`Issue a temporary password for ${target.displayName}?`)) return;
    setSaving(true);
    setError('');
    setTemporaryPassword('');
    try {
      const result = await api.resetUserPassword(token, target.id);
      setTemporaryPassword(result.temporaryPassword);
      setNotice(`Temporary password for ${target.displayName}. Copy it now; it will not be shown again.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to reset password');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page-stack">
      <div className="welcome-row">
        <div>
          <p className="eyebrow">People & access</p>
          <h1>Users</h1>
          <p className="muted">Accounts are managed by role; inactive accounts are retained for audit history.</p>
        </div>
        {currentUser?.role === 'ADMIN' && (
          <button type="button" className="button button-primary" onClick={() => setAdding((current) => !current)}>
            {adding ? 'Cancel' : 'Add user'}
          </button>
        )}
      </div>

      {error && <div className="form-error" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      {temporaryPassword && <p className="temporary-password"><strong>Temporary password:</strong> <code>{temporaryPassword}</code></p>}

      {adding && currentUser?.role === 'ADMIN' && (
        <section className="panel">
          <h2>Create a user</h2>
          <form className="user-create-form auth-form" onSubmit={(event) => void submitNewUser(event)}>
            <label>Employee ID<input value={form.employeeId} onChange={(event) => updateForm('employeeId', event.target.value)} required /></label>
            <label>Full name<input value={form.displayName} onChange={(event) => updateForm('displayName', event.target.value)} required /></label>
            <label>Username<input value={form.username} onChange={(event) => updateForm('username', event.target.value)} minLength={3} required /></label>
            <label>Email<input type="email" value={form.email} onChange={(event) => updateForm('email', event.target.value)} required /></label>
            <label>Temporary password<input type="password" value={form.password} onChange={(event) => updateForm('password', event.target.value)} minLength={12} required /></label>
            <label>Role<select value={form.role} onChange={(event) => updateForm('role', roleFromInput(event.target.value))}>{roles.map((role) => <option key={role} value={role}>{role.replace(/_/g, ' ')}</option>)}</select></label>
            <button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Saving…' : 'Create user'}</button>
          </form>
        </section>
      )}

      <section className="panel users-panel">
        <div className="panel-heading">
          <div><h2>Directory</h2><p>{users.length} user{users.length === 1 ? '' : 's'} in this result</p></div>
          <label className="search-label">Search<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, ID, username, email" /></label>
        </div>
        {loading ? <StatusState loading /> : error && users.length === 0 ? (
          <StatusState message={error} onRetry={() => void load()} />
        ) : users.length === 0 ? (
          <p className="muted">No users match this search.</p>
        ) : (
          <div className="user-list">
            {users.map((record) => {
              const edit = edits[record.id];
              const isAdmin = currentUser?.role === 'ADMIN';
              const isHrEmployee = currentUser?.role === 'HR' && record.role === 'EMPLOYEE';
              return (
                <article className="user-row" key={record.id}>
                  <div className="user-row-identity">
                    <span className="avatar">{record.displayName.slice(0, 2).toUpperCase()}</span>
                    <div><strong>{record.displayName}</strong><span>{record.employeeId} · {record.email}</span><small>@{record.username}</small></div>
                  </div>
                  {isAdmin && edit ? (
                    <div className="user-row-controls">
                      <label>Role<select value={edit.role} onChange={(event) => setEdits((state) => ({ ...state, [record.id]: { ...edit, role: roleFromInput(event.target.value) } }))}>{roles.map((role) => <option key={role} value={role}>{role.replace(/_/g, ' ')}</option>)}</select></label>
                      <label className="active-toggle"><input type="checkbox" checked={edit.active} onChange={(event) => setEdits((state) => ({ ...state, [record.id]: { ...edit, active: event.target.checked } }))} /> Active</label>
                      <button type="button" className="button button-secondary" disabled={saving} onClick={() => void saveUser(record.id)}>Save</button>
                      <button type="button" className="button button-secondary" disabled={saving} onClick={() => void resetPassword(record)}>Reset password</button>
                    </div>
                  ) : isHrEmployee && edit ? (
                    <div className="user-row-controls">
                      <label>Employee ID<input value={edit.employeeId} onChange={(event) => setEdits((state) => ({ ...state, [record.id]: { ...edit, employeeId: event.target.value } }))} /></label>
                      <label>Name<input value={edit.displayName} onChange={(event) => setEdits((state) => ({ ...state, [record.id]: { ...edit, displayName: event.target.value } }))} /></label>
                      <label>Email<input type="email" value={edit.email} onChange={(event) => setEdits((state) => ({ ...state, [record.id]: { ...edit, email: event.target.value } }))} /></label>
                      <label>Username<input value={edit.username} onChange={(event) => setEdits((state) => ({ ...state, [record.id]: { ...edit, username: event.target.value } }))} /></label>
                      <button type="button" className="button button-secondary" disabled={saving} onClick={() => void saveUser(record.id)}>Save details</button>
                    </div>
                  ) : <span className={`role-badge${record.active ? '' : ' inactive'}`}>{record.role.replace(/_/g, ' ')} · {record.active ? 'Active' : 'Inactive'}</span>}
                  {(isAdmin || isHrEmployee) && <Link
                    className="button button-secondary"
                    to={`/profile?userId=${encodeURIComponent(record.id)}`}
                  >Profile</Link>}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
