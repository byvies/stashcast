import { useState } from 'react';
import { supabase } from './supabase';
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
          <h2 id="login-title">StashCast</h2>
          <p id="login-subtitle">
            Sign in with your Manager or Cashier account
          </p>
        </div>

        {errorMessage && (
          <div id="login-error-banner">
            {errorMessage}
          </div>
        )}

        <form id="login-form" onSubmit={handleLogin}>
          <div id="login-email-group" className="login-field-group">
            <label id="login-email-label" htmlFor="login-email-input" className="login-label">
              Email Address
            </label>
            <input
              id="login-email-input"
              className="login-input"
              type="email"
              placeholder="manager@stashcast.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div id="login-password-group" className="login-field-group">
            <label id="login-password-label" htmlFor="login-password-input" className="login-label">
              Password
            </label>
            <input
              id="login-password-input"
              className="login-input"
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <button
            id="login-submit-btn"
            type="submit"
            disabled={loading}
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}