import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

export function LoginPage() {
  const { signIn, signInPending, error, clearError } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    clearError();
    try {
      await signIn(username, password);
      navigate('/', { replace: true });
    } catch {
      // error message is surfaced by the auth context
    }
  };

  return (
    <div className="auth-layout">
      <section className="auth-visual">
        <img src="/brand/sarg-logo.png" alt="Sarg Softech" />
        <div>
          <small className="auth-kicker">SARG SOFTECH CRM</small>
          <h1>One calm workspace for focused teams.</h1>
          <p>Attendance, people, projects and decisions connected with clear ownership and secure, role-based access.</p>
          <div className="auth-metrics">
            <div><strong>Role-based</strong><span>Access control</span></div>
            <div><strong>Audit-ready</strong><span>Records</span></div>
            <div><strong>Live</strong><span>Attendance</span></div>
          </div>
        </div>
        <span className="auth-note">Asia/Kolkata · Secure workspace</span>
      </section>
      <section className="auth-form-wrap">
        <div className="auth-card">
          <div className="auth-badge"><ShieldCheck size={18} /></div>
          <p className="eyebrow">Sarg Softech CRM</p>
          <h2>Welcome back</h2>
          <p className="auth-subtitle">Sign in to your protected workspace.</p>
          <form className="auth-form" onSubmit={handleSubmit}>
            <label>
              Username or email
              <span className="input-with-icon">
                <Mail size={15} />
                <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
              </span>
            </label>
            <label>
              Password
              <span className="input-with-icon">
                <LockKeyhole size={15} />
                <input type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
                <button type="button" className="field-icon-button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </span>
            </label>
            {error && <div className="form-error">{error}</div>}
            <button type="submit" className="button button-primary" disabled={signInPending}>
              {signInPending ? 'Signing in…' : <>Sign in <ArrowRight size={15} /></>}
            </button>
          </form>
          <p className="auth-help">First-time setup? <Link to="/setup">Create the first Admin</Link></p>
          <p className="auth-security">Your session is protected. Access is limited to your assigned role.</p>
        </div>
      </section>
    </div>
  );
}
