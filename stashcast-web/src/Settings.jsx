import { useState, useEffect } from 'react';
import { supabase } from './supabase';

const DEFAULT_PREFS = {
  defaultHorizon: 7,
  defaultReorderLevel: 30,
  currency: 'RM',
  lowStockBanner: true,
};

export default function Settings({ session, role, theme, onThemeChange }) {
  // Profile & Staff Directory States
  const [profile, setProfile] = useState(null);
  const [fullName, setFullName] = useState('');
  const [staffList, setStaffList] = useState([]);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Password Change States
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  // System Preferences (saved in localStorage)
  const [prefs, setPrefs] = useState(() => {
    try {
      const saved = localStorage.getItem('stashcast_prefs');
      return saved ? { ...DEFAULT_PREFS, ...JSON.parse(saved) } : DEFAULT_PREFS;
    } catch {
      return DEFAULT_PREFS;
    }
  });

  const [statusMessage, setStatusMessage] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadAccountData();
  }, [session, role]);

  async function loadAccountData() {
    setIsLoading(true);
    const email = session?.user?.email;

    if (email) {
      const { data: me } = await supabase
        .from('Salesman')
        .select('*')
        .eq('email', email)
        .single();

      if (me) {
        setProfile(me);
        setFullName(me.full_name || '');
      }
    }

    if (role === 'Manager') {
      const { data: staff } = await supabase
        .from('Salesman')
        .select('*')
        .order('salesman_id');
      if (staff) setStaffList(staff);
    }

    setIsLoading(false);
  }

  // --- 1. UPDATE DISPLAY NAME ---
  async function handleSaveProfile(e) {
    e.preventDefault();
    const trimmed = fullName.trim();
    if (!trimmed || !profile) return;

    setIsSavingProfile(true);
    setStatusMessage(null);

    const { error } = await supabase
      .from('Salesman')
      .update({ full_name: trimmed })
      .eq('salesman_id', profile.salesman_id);

    if (error) {
      setStatusMessage({ type: 'error', text: `Could not update profile: ${error.message}` });
    } else {
      await loadAccountData();
      setStatusMessage({ type: 'success', text: 'Display name updated successfully.' });
    }
    setIsSavingProfile(false);
  }

  // --- 2. CHANGE PASSWORD ---
  async function handleChangePassword(e) {
    e.preventDefault();
    setStatusMessage(null);

    if (newPassword.length < 6) {
      setStatusMessage({ type: 'error', text: 'New password must be at least 6 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setStatusMessage({ type: 'error', text: 'Passwords do not match.' });
      return;
    }

    setIsUpdatingPassword(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });

    if (error) {
      setStatusMessage({ type: 'error', text: `Password update failed: ${error.message}` });
    } else {
      setNewPassword('');
      setConfirmPassword('');
      setStatusMessage({ type: 'success', text: 'Password updated successfully.' });
    }
    setIsUpdatingPassword(false);
  }

  // --- 3. SAVE SYSTEM PREFERENCES ---
  function handlePrefChange(key, value) {
    const updated = { ...prefs, [key]: value };
    setPrefs(updated);
    localStorage.setItem('stashcast_prefs', JSON.stringify(updated));
    setStatusMessage({ type: 'success', text: 'System preferences saved.' });
  }

  const cardStyle = {
    background: 'var(--bg-card)',
    padding: '22px 24px',
    borderRadius: '8px',
    border: '1px solid var(--border-color)',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px'
  };

  if (isLoading) {
    return (
      <div style={cardStyle}>
        <span style={{ color: 'var(--text-muted)' }}>Loading settings...</span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', maxWidth: '920px' }}>

      {/* Header */}
      <div style={cardStyle}>
        <div>
          <h2 style={{ margin: '0 0 4px 0', color: 'var(--text-primary)' }}>System Settings</h2>
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--text-muted)' }}>
            Manage your account credentials, switch between light and dark mode, and configure store preferences.
          </p>
        </div>
      </div>

      {/* Feedback Banner */}
      {statusMessage && (
        <div style={{
          padding: '12px 16px',
          borderRadius: '8px',
          fontSize: '14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: statusMessage.type === 'success' ? '#f0fdf4' : '#fef2f2',
          border: `1px solid ${statusMessage.type === 'success' ? '#86efac' : '#f87171'}`,
          color: statusMessage.type === 'success' ? '#166534' : '#991b1b'
        }}>
          <span>{statusMessage.text}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: '16px' }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Section 1: Appearance (Light / Dark Mode) */}
      <div style={cardStyle}>
        <div>
          <h3 style={{ margin: '0 0 4px 0', color: 'var(--text-primary)' }}>Appearance</h3>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)' }}>
            Choose how StashCast looks on this device. Your preference is saved automatically.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          {[
            { id: 'light', label: '☀️ Light Mode', desc: 'Clean bright workspace' },
            { id: 'dark', label: '🌙 Dark Mode', desc: 'Reduced glare for low-light use' }
          ].map((opt) => {
            const isActive = theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onThemeChange(opt.id)}
                style={{
                  flex: '1 1 200px',
                  textAlign: 'left',
                  padding: '14px 16px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  border: isActive ? '2px solid #4f46e5' : '1px solid var(--border-color)',
                  background: isActive ? (theme === 'dark' ? '#312e81' : '#eef2ff') : 'var(--bg-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                <div style={{ fontWeight: 'bold', fontSize: '14px' }}>{opt.label}</div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>{opt.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: Account Management */}
      <div style={cardStyle}>
        <div>
          <h3 style={{ margin: '0 0 4px 0', color: 'var(--text-primary)' }}>Account Management</h3>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)' }}>
            Signed in as <strong>{session?.user?.email}</strong> ({role})
          </p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
          {/* Update Display Name */}
          <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)' }}>Profile Details</div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                Display Name
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                style={{
                  width: '100%',
                  padding: '9px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  boxSizing: 'border-box'
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                Email Address (Read-only)
              </label>
              <input
                type="email"
                disabled
                value={session?.user?.email || ''}
                style={{
                  width: '100%',
                  padding: '9px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  opacity: 0.7,
                  boxSizing: 'border-box'
                }}
              />
            </div>
            <button
              type="submit"
              disabled={isSavingProfile}
              style={{
                alignSelf: 'flex-start',
                padding: '9px 16px',
                background: '#4f46e5',
                color: 'white',
                border: 'none',
                borderRadius: '6px',
                fontWeight: 'bold',
                fontSize: '13px',
                cursor: 'pointer'
              }}
            >
              {isSavingProfile ? 'Saving...' : 'Save Name'}
            </button>
          </form>

          {/* Change Password */}
          <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)' }}>Change Password</div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                New Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                style={{
                  width: '100%',
                  padding: '9px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  boxSizing: 'border-box'
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                Confirm New Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                style={{
                  width: '100%',
                  padding: '9px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  boxSizing: 'border-box'
                }}
              />
            </div>
            <button
              type="submit"
              disabled={isUpdatingPassword}
              style={{
                alignSelf: 'flex-start',
                padding: '9px 16px',
                background: '#0f172a',
                color: 'white',
                border: '1px solid #334155',
                borderRadius: '6px',
                fontWeight: 'bold',
                fontSize: '13px',
                cursor: 'pointer'
              }}
            >
              {isUpdatingPassword ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>

        {/* Manager-Only Staff Directory */}
        {role === 'Manager' && staffList.length > 0 && (
          <div style={{ marginTop: '8px', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '10px' }}>
              Registered Store Accounts ({staffList.length})
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <th style={{ padding: '8px 10px', color: 'var(--text-muted)' }}>Name</th>
                    <th style={{ padding: '8px 10px', color: 'var(--text-muted)' }}>Email</th>
                    <th style={{ padding: '8px 10px', color: 'var(--text-muted)' }}>Role</th>
                  </tr>
                </thead>
                <tbody>
                  {staffList.map((s) => (
                    <tr key={s.salesman_id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '8px 10px', fontWeight: 500, color: 'var(--text-primary)' }}>{s.full_name}</td>
                      <td style={{ padding: '8px 10px', color: 'var(--text-secondary)' }}>{s.email}</td>
                      <td style={{ padding: '8px 10px' }}>
                        <span style={{
                          padding: '2px 8px',
                          borderRadius: '10px',
                          fontSize: '11px',
                          fontWeight: 'bold',
                          background: s.role === 'Manager' ? '#eef2ff' : '#f0fdf4',
                          color: s.role === 'Manager' ? '#4338ca' : '#15803d'
                        }}>
                          {s.role}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Section 3: System Preferences (Manager Only) */}
      {role === 'Manager' && (
        <div style={cardStyle}>
          <div>
            <h3 style={{ margin: '0 0 4px 0', color: 'var(--text-primary)' }}>Store & Forecast Preferences</h3>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)' }}>
              Configure default behavior for inventory thresholds and forecasting.
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '5px' }}>
                Default Forecast Horizon
              </label>
              <select
                value={prefs.defaultHorizon}
                onChange={(e) => handlePrefChange('defaultHorizon', Number(e.target.value))}
                style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid var(--border-color)' }}
              >
                <option value={7}>7 Days (Recommended for Restocking)</option>
                <option value={28}>28 Days (Monthly Planning)</option>
                <option value={84}>12 Weeks (Long-Term Estimate)</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '5px' }}>
                Default Reorder Level (Units)
              </label>
              <input
                type="number"
                min="5"
                max="500"
                value={prefs.defaultReorderLevel}
                onChange={(e) => handlePrefChange('defaultReorderLevel', Number(e.target.value))}
                style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '5px' }}>
                Store Currency
              </label>
              <input
                type="text"
                disabled
                value="MYR (RM) — Malaysia"
                style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', opacity: 0.7, boxSizing: 'border-box' }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}