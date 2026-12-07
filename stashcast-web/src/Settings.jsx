import { useState, useEffect } from 'react';
import { supabase } from './supabase';
import './Settings.css';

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

  if (isLoading) {
    return (
      <div id="settings-loading" className="settings-card">
        <span id="settings-loading-text">Loading settings...</span>
      </div>
    );
  }

  return (
    <div id="settings-page">

      {/* Header */}
      <div id="settings-header-card" className="settings-card">
        <div id="settings-header-info">
          <h2 id="settings-title">System Settings</h2>
          <p id="settings-subtitle">
            Manage your account credentials, switch between light and dark mode, and configure store preferences.
          </p>
        </div>
      </div>

      {/* Feedback Banner */}
      {statusMessage && (
        <div
          id="settings-status-banner"
          className={`settings-status-banner is-${statusMessage.type}`}
        >
          <span id="settings-status-text">{statusMessage.text}</span>
          <button
            id="settings-status-close-btn"
            type="button"
            onClick={() => setStatusMessage(null)}
          >
            ✕
          </button>
        </div>
      )}

      {/* Section 1: Appearance (Light / Dark Mode) */}
      <div id="settings-appearance-card" className="settings-card">
        <div id="settings-appearance-heading">
          <h3 id="settings-appearance-title" className="settings-section-title">Appearance</h3>
          <p id="settings-appearance-subtitle" className="settings-section-subtitle">
            Choose how StashCast looks on this device. Your preference is saved automatically.
          </p>
        </div>

        <div id="settings-theme-options">
          {[
            { id: 'light', label: '☀️ Light Mode', desc: 'Clean bright workspace' },
            { id: 'dark', label: '🌙 Dark Mode', desc: 'Reduced glare for low-light use' }
          ].map((opt) => {
            const isActive = theme === opt.id;
            return (
              <button
                key={opt.id}
                id={`settings-theme-${opt.id}-btn`}
                className={`settings-theme-option${isActive ? ' is-active' : ''}`}
                type="button"
                onClick={() => onThemeChange(opt.id)}
              >
                <div className="settings-theme-label">{opt.label}</div>
                <div className="settings-theme-desc">{opt.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: Account Management */}
      <div id="settings-account-card" className="settings-card">
        <div id="settings-account-heading">
          <h3 id="settings-account-title" className="settings-section-title">Account Management</h3>
          <p id="settings-account-subtitle" className="settings-section-subtitle">
            Signed in as <strong>{session?.user?.email}</strong> ({role})
          </p>
        </div>

        <div id="settings-account-forms-grid">
          {/* Update Display Name */}
          <form id="settings-profile-form" className="settings-form" onSubmit={handleSaveProfile}>
            <div className="settings-form-heading">Profile Details</div>
            <div id="settings-display-name-group">
              <label htmlFor="settings-display-name-input" className="settings-field-label">
                Display Name
              </label>
              <input
                id="settings-display-name-input"
                className="settings-input"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <div id="settings-email-group">
              <label htmlFor="settings-email-input" className="settings-field-label">
                Email Address (Read-only)
              </label>
              <input
                id="settings-email-input"
                className="settings-input is-readonly"
                type="email"
                disabled
                value={session?.user?.email || ''}
              />
            </div>
            <button
              id="settings-save-name-btn"
              type="submit"
              disabled={isSavingProfile}
            >
              {isSavingProfile ? 'Saving...' : 'Save Name'}
            </button>
          </form>

          {/* Change Password */}
          <form id="settings-password-form" className="settings-form" onSubmit={handleChangePassword}>
            <div className="settings-form-heading">Change Password</div>
            <div id="settings-new-password-group">
              <label htmlFor="settings-new-password-input" className="settings-field-label">
                New Password
              </label>
              <input
                id="settings-new-password-input"
                className="settings-input"
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 6 characters"
              />
            </div>
            <div id="settings-confirm-password-group">
              <label htmlFor="settings-confirm-password-input" className="settings-field-label">
                Confirm New Password
              </label>
              <input
                id="settings-confirm-password-input"
                className="settings-input"
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
              />
            </div>
            <button
              id="settings-update-password-btn"
              type="submit"
              disabled={isUpdatingPassword}
            >
              {isUpdatingPassword ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>

        {/* Manager-Only Staff Directory */}
        {role === 'Manager' && staffList.length > 0 && (
          <div id="settings-staff-section">
            <div id="settings-staff-heading">
              Registered Store Accounts ({staffList.length})
            </div>
            <div id="settings-staff-table-wrapper">
              <table id="settings-staff-table">
                <thead>
                  <tr id="settings-staff-thead-row">
                    <th className="settings-staff-th">Name</th>
                    <th className="settings-staff-th">Email</th>
                    <th className="settings-staff-th">Role</th>
                  </tr>
                </thead>
                <tbody>
                  {staffList.map((s) => (
                    <tr key={s.salesman_id} className="settings-staff-row">
                      <td className="settings-staff-td settings-staff-name">{s.full_name}</td>
                      <td className="settings-staff-td settings-staff-email">{s.email}</td>
                      <td className="settings-staff-td">
                        <span className={`settings-role-badge ${s.role === 'Manager' ? 'role-manager' : 'role-staff'}`}>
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
        <div id="settings-prefs-card" className="settings-card">
          <div id="settings-prefs-heading">
            <h3 id="settings-prefs-title" className="settings-section-title">Store & Forecast Preferences</h3>
            <p id="settings-prefs-subtitle" className="settings-section-subtitle">
              Configure default behavior for inventory thresholds and forecasting.
            </p>
          </div>

          <div id="settings-prefs-grid">
            <div id="settings-default-horizon-group">
              <label htmlFor="settings-default-horizon-select" className="settings-pref-label">
                Default Forecast Horizon
              </label>
              <select
                id="settings-default-horizon-select"
                className="settings-select"
                value={prefs.defaultHorizon}
                onChange={(e) => handlePrefChange('defaultHorizon', Number(e.target.value))}
              >
                <option value={7}>7 Days (Recommended for Restocking)</option>
                <option value={28}>28 Days (Monthly Planning)</option>
                <option value={84}>12 Weeks (Long-Term Estimate)</option>
              </select>
            </div>

            <div id="settings-default-reorder-group">
              <label htmlFor="settings-default-reorder-input" className="settings-pref-label">
                Default Reorder Level (Units)
              </label>
              <input
                id="settings-default-reorder-input"
                className="settings-input"
                type="number"
                min="5"
                max="500"
                value={prefs.defaultReorderLevel}
                onChange={(e) => handlePrefChange('defaultReorderLevel', Number(e.target.value))}
              />
            </div>

            <div id="settings-currency-group">
              <label htmlFor="settings-currency-input" className="settings-pref-label">
                Store Currency
              </label>
              <input
                id="settings-currency-input"
                className="settings-input is-readonly"
                type="text"
                disabled
                value="MYR (RM) — Malaysia"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}