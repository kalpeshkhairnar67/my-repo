import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState, UploadProgress } from '../components/StatusState';
import type { EmployeeProfile, HrFile, UserProfile } from '../types';
import './AccountPage.css';

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="profile-detail"><span>{label}</span><strong>{value || '—'}</strong></div>;
}

export function AccountPage({ mode }: { mode: 'profile' | 'password' }) {
  const { user, token, changePassword } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmation) {
      setError('The new passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await changePassword(currentPassword, newPassword);
      navigate('/login', { replace: true, state: { message: 'Password changed. Sign in with your new password.' } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to change password');
    } finally {
      setSaving(false);
    }
  };

  if (!user) return null;
  return mode === 'profile'
    ? <Profile user={user} token={token} targetUserId={searchParams.get('userId') || user.id} />
    : (
    <div className="page-stack">
      <div><p className="eyebrow">Account security</p><h1>Change password</h1></div>
      {user.forcePasswordChange && <p className="form-error">Your administrator issued a temporary password. Change it before continuing.</p>}
      <section className="panel account-panel">
        <form className="auth-form" onSubmit={(event) => void submit(event)}>
          <label>Current password<input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label>
          <label>New password (minimum 12 characters)<input type="password" autoComplete="new-password" minLength={12} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></label>
          <label>Confirm new password<input type="password" autoComplete="new-password" minLength={12} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required /></label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Changing…' : 'Change password'}</button>
        </form>
      </section>
    </div>
  );
}

function Profile({ user, token, targetUserId }: {
  user: UserProfile;
  token: string | null;
  targetUserId: string;
}) {
  const [profile, setProfile] = useState<EmployeeProfile | null>(null);
  const [files, setFiles] = useState<HrFile[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const loadSequence = useRef(0);
  const isOwnProfile = targetUserId === user.id;

  const load = useCallback(async (signal?: AbortSignal) => {
    const sequence = ++loadSequence.current;
    if (!token) {
      setError('Your session has expired. Sign in again to view this profile.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [record, documents] = await Promise.all([
        api.employeeProfile(token, targetUserId, signal),
        api.employeeProfileFiles(token, targetUserId, signal),
      ]);
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setProfile(record);
      setFiles(documents);
    } catch (cause) {
      if (signal?.aborted || sequence !== loadSequence.current) return;
      setError(cause instanceof Error ? cause.message : 'Unable to load employee profile');
    } finally {
      if (!signal?.aborted && sequence === loadSequence.current) setLoading(false);
    }
  }, [targetUserId, token]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      loadSequence.current += 1;
    };
  }, [load]);

  const canManageProfile = user.role === 'ADMIN' || (user.role === 'HR' && profile?.role === 'EMPLOYEE');
  const canEditProfile = isOwnProfile || canManageProfile;

  function updateProfile<Key extends keyof EmployeeProfile>(key: Key, value: EmployeeProfile[Key]) {
    setProfile((current) => current ? { ...current, [key]: value } : current);
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (!token || !profile) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const updated = canManageProfile
        ? await api.updateEmployeeProfile(token, targetUserId, {
          phone: profile.phone?.trim() || null,
          department: profile.department?.trim() || null,
          designation: profile.designation?.trim() || null,
          joiningDate: profile.joiningDate,
          dateOfBirth: profile.dateOfBirth,
        })
        : await api.updateEmployeeProfileContact(token, targetUserId, {
          phone: profile.phone?.trim() || null,
          dateOfBirth: profile.dateOfBirth,
        });
      setProfile(updated);
      setNotice('Profile details saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save profile details');
    } finally {
      setSaving(false);
    }
  }

  async function uploadFile() {
    if (!token || !selectedFile) {
      setError('Choose a document to upload.');
      return;
    }
    setUploading(true);
    setUploadProgress(0);
    setError('');
    setNotice('');
    try {
      const uploaded = await api.uploadEmployeeProfileFile(token, targetUserId, selectedFile, setUploadProgress);
      setFiles((current) => [uploaded, ...current]);
      setSelectedFile(null);
      setFileInputKey((current) => current + 1);
      setNotice('Document uploaded.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to upload document');
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  }

  async function downloadFile(file: HrFile) {
    if (!token) return;
    setError('');
    try {
      const blob = await api.employeeProfileFile(token, file.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.originalFilename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to download document');
    }
  }

  if (loading) return <StatusState loading />;
  if (!profile) return <StatusState message={error || 'Employee profile is unavailable'} onRetry={() => void load()} />;

  return (
    <div className="page-stack">
      <div><p className="eyebrow">{isOwnProfile ? 'Your account' : 'People & access'}</p><h1>{isOwnProfile ? 'Profile' : 'Employee profile'}</h1></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      <section className="panel profile-panel">
        <div className="profile-heading"><span className="avatar">{profile.displayName.slice(0, 2).toUpperCase()}</span><div><h2>{profile.displayName}</h2><p>{profile.role.replace(/_/g, ' ')}</p></div></div>
        <div className="profile-details">
          <Detail label="Employee ID" value={profile.employeeId} />
          <Detail label="Username" value={profile.username} />
          <Detail label="Email" value={profile.email} />
          <Detail label="Account status" value={profile.active ? 'Active' : 'Inactive'} />
          {!canManageProfile && <>
            <Detail label="Department" value={profile.department ?? ''} />
            <Detail label="Designation" value={profile.designation ?? ''} />
            <Detail label="Joining date" value={profile.joiningDate ?? ''} />
          </>}
        </div>
        <form className="auth-form profile-edit-form" onSubmit={(event) => void saveProfile(event)}>
          <label>Phone<input maxLength={30} value={profile.phone ?? ''} disabled={!canEditProfile} onChange={(event) => updateProfile('phone', event.target.value)} /></label>
          {canManageProfile && <>
            <label>Department<input maxLength={100} value={profile.department ?? ''} onChange={(event) => updateProfile('department', event.target.value)} /></label>
            <label>Designation<input maxLength={120} value={profile.designation ?? ''} onChange={(event) => updateProfile('designation', event.target.value)} /></label>
            <label>Joining date<input type="date" value={profile.joiningDate ?? ''} onChange={(event) => updateProfile('joiningDate', event.target.value || null)} /></label>
          </>}
          <label>Date of birth<input type="date" max={new Date().toISOString().slice(0, 10)} value={profile.dateOfBirth ?? ''} disabled={!canEditProfile} onChange={(event) => updateProfile('dateOfBirth', event.target.value || null)} /></label>
          {canEditProfile && <button type="submit" className="button button-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save profile'}
          </button>}
        </form>
      </section>
      <section className="panel profile-files">
        <div><h2>Private documents</h2><p className="muted">PDF, image, and Office documents up to 5 MB are stored privately.</p></div>
        {canEditProfile && <div className="profile-file-upload">
          <label className="profile-file-picker">
            <span>Choose a document</span>
            <strong>{selectedFile?.name ?? 'No file selected'}</strong>
            <input
            key={fileInputKey}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
            onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <button type="button" className="button button-secondary" disabled={!selectedFile || uploading} onClick={() => void uploadFile()}>
            {uploading ? `Uploading ${uploadProgress ?? 0}%` : 'Upload document'}
          </button>
          {uploadProgress !== null && <UploadProgress label="Document upload" value={uploadProgress} />}
        </div>}
        {files.length === 0 ? <p className="muted">No documents have been uploaded.</p> : (
          <ul className="profile-file-list">
            {files.map((file) => <li key={file.id}>
              <div><strong>{file.originalFilename}</strong><span>{Math.ceil(file.fileSize / 1024)} KB · uploaded by {file.uploadedByName}</span></div>
              <button type="button" className="button button-secondary" onClick={() => void downloadFile(file)}>Download</button>
            </li>)}
          </ul>
        )}
      </section>
      {user.forcePasswordChange && isOwnProfile && <p className="form-error">An administrator issued a temporary password. Change it before continuing.</p>}
    </div>
  );
}
