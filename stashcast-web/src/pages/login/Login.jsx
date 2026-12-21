import { useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import './Login.css';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  async function handleLogin(e) {
    e.preventDefault();
    setLoading(true);
    setErrorMessage('');

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setErrorMessage(error.message);
    }
    setLoading(false);
  }

  return (
    <div id="login-page">
      <div id="login-card">
        <div id="login-header">
          <img src="/stashcast-logo.png" alt="" id="login-logo" />
          <h1 id="login-title">Sign in to StashCast</h1>
          <p id="login-subtitle">
            Use your manager or cashier account
          </p>
        </div>

        {errorMessage && (
          <div id="login-error-banner" className="alert alert-destructive" role="alert">
            <CircleAlert aria-hidden="true" />
            <span className="alert-body">{errorMessage}</span>
          </div>
        )}

        <form id="login-form" onSubmit={handleLogin}>
          <div id="login-email-group" className="login-field-group field">
            <label id="login-email-label" htmlFor="login-email-input" className="login-label label">
              Email
            </label>
            <input
              id="login-email-input"
              className="login-input input"
              type="email"
              autoComplete="email"
              placeholder="manager@stashcast.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div id="login-password-group" className="login-field-group field">
            <label id="login-password-label" htmlFor="login-password-input" className="login-label label">
              Password
            </label>
            <input
              id="login-password-input"
              className="login-input input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <button
            id="login-submit-btn"
            className="btn btn-block"
            type="submit"
            disabled={loading}
          >
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
