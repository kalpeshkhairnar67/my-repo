import { ArrowRight } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import type { SetupPayload } from '../types';

const initialForm: SetupPayload = { setupToken: '', employeeId: '', displayName: '', username: '', email: '', password: '' };

export function SetupPage() {
  const { setup, loading, error: authError } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState<SetupPayload>(initialForm);
  const [error, setError] = useState('');

  const update = (key: keyof SetupPayload, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      await setup(form);
      navigate('/', { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Setup failed');
    }
  };

  return (
    <div className="auth-layout auth-layout-setup">
      <section className="auth-visual">
        <img src="/brand/sarg-mark.svg" alt="Sarg Softech" />
        <div>
          <small className="auth-kicker">FIRST-RUN SETUP</small>
          <h1>Create the first Admin.</h1>
          <p>This one-time form registers the initial administrator. The setup token is issued by your hosting team and stops working after the first Admin exists.</p>
        </div>
        <span className="auth-note">Asia/Kolkata · Secure workspace</span>
      </section>
      <section className="auth-form-wrap">
        <div className="auth-card">
          <p className="eyebrow">One-time setup</p>
          <h2>Create your Admin</h2>
          <p className="auth-subtitle">The setup token works only before the first Admin exists.</p>
          <form className="auth-form" onSubmit={handleSubmit}>
            <div className="setup-grid">
              <label>
                Setup token
                <input value={form.setupToken} onChange={(event) => update('setupToken', event.target.value)} required />
              </label>
              <label>
                Employee ID
                <input value={form.employeeId} onChange={(event) => update('employeeId', event.target.value)} required />
              </label>
              <label className="setup-wide">
                Full name
                <input value={form.displayName} onChange={(event) => update('displayName', event.target.value)} required />
              </label>
              <label>
                Username
                <input value={form.username} onChange={(event) => update('username', event.target.value)} required />
              </label>
              <label>
                Email
                <input type="email" value={form.email} onChange={(event) => update('email', event.target.value)} required />
              </label>
              <label className="setup-wide">
                Password
                <input type="password" value={form.password} onChange={(event) => update('password', event.target.value)} minLength={12} required />
              </label>
            </div>
            {(error || authError) && <div className="form-error">{error || authError}</div>}
            <button type="submit" className="button button-primary" disabled={loading}>
              {loading ? 'Creating…' : <>Create Admin <ArrowRight size={15} /></>}
            </button>
          </form>
          <p className="auth-help"><Link to="/login">Back to sign in</Link></p>
        </div>
      </section>
    </div>
  );
}
