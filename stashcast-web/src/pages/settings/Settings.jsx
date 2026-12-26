import { useState, useEffect } from 'react';
import { Sun, Moon, X, CheckCircle2, CircleAlert, RefreshCw, UserPlus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { mlFetch } from '@/lib/api';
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

  // Add Staff States (Manager Only)
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffRole, setNewStaffRole] = useState('Salesman');
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [isCreatingStaff, setIsCreatingStaff] = useState(false);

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
  const [loadError, setLoadError] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadAccountData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, role]);

  async function loadAccountData() {
    setIsLoading(true);
    setLoadError(null);
    const email = session?.user?.email;

    if (email) {
      const { data: me, error: meErr } = await supabase
        .from('Salesman')
        .select('*')
        .ilike('email', email)
        .single();

      if (meErr) {
        setLoadError(meErr.message || 'Could not load your profile from Supabase.');
      } else if (me) {
        setProfile(me);
        setFullName(me.full_name || '');
      }
    }

    if (role === 'Manager') {
      const { data: staff, error: staffErr } = await supabase
        .from('Salesman')
        .select('*')
        .order('salesman_id');
      if (staffErr) {
        setLoadError((prev) => prev || staffErr.message || 'Could not load store accounts.');
      } else if (staff) {
        setStaffList(staff);
      }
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
      setStatusMessage({ type: 'success', text: 'Display name updated.' });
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
      setStatusMessage({ type: 'success', text: 'Password updated.' });
    }
    setIsUpdatingPassword(false);
  }

  // --- 3. SAVE SYSTEM PREFERENCES ---
  function handlePrefChange(key, value) {
    const updated = { ...prefs, [key]: value };
    setPrefs(updated);
    localStorage.setItem('stashcast_prefs', JSON.stringify(updated));
    setStatusMessage({ type: 'success', text: 'Preferences saved.' });
  }

  // --- 4. ADD STAFF ACCOUNT (MANAGER ONLY) ---
  async function handleCreateStaff(e) {
    e.preventDefault();
    setStatusMessage(null);

    const trimmedName = newStaffName.trim();
    const trimmedEmail = newStaffEmail.trim().toLowerCase();

    if (!trimmedName || !trimmedEmail) {
      setStatusMessage({ type: 'error', text: 'Full name and email are required.' });
      return;
    }
    if (newStaffPassword.length < 6) {
      setStatusMessage({
        type: 'error',
        text: 'Temporary password must be at least 6 characters.',
      });
      return;
    }

    setIsCreatingStaff(true);
    try {
      const res = await mlFetch('/admin/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: trimmedName,
          email: trimmedEmail,
          role: newStaffRole,
          password: newStaffPassword,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMessage({
          type: 'error',
          text: data.detail || 'Could not create staff account.',
        });
        return;
      }

      setNewStaffName('');
      setNewStaffEmail('');
      setNewStaffRole('Salesman');
      setNewStaffPassword('');
      setShowAddStaff(false);
      await loadAccountData();
      setStatusMessage({
        type: 'success',
        text: `Staff account created for ${trimmedEmail}. They can sign in with the temporary password and change it in Settings.`,
      });
    } catch {
      setStatusMessage({
        type: 'error',
        text: 'Could not reach the backend server. Check that it is running and try again.',
      });
    } finally {
      setIsCreatingStaff(false);
    }
  }

  if (isLoading) {
    return (
      <div id="settings-loading" className="page">
        <div id="settings-loading-text" className="state">
          Loading settings…
        </div>
      </div>
    );
  }

  return (
    <div id="settings-page" className="page">
      <div id="settings-header-card" className="page-header">
        <div id="settings-header-info">
          <h2 id="settings-title" className="page-title">Settings</h2>
          <p id="settings-subtitle" className="page-description">
            Manage account credentials, workspace theme, and store defaults.
          </p>
        </div>
      </div>

      {loadError && (
        <div className="alert alert-destructive" role="alert">
          <CircleAlert aria-hidden="true" />
          <div className="alert-body">{loadError}</div>
          <button type="button" className="btn btn-sm btn-outline" onClick={loadAccountData}>
            <RefreshCw aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {statusMessage && (
        <div
          id="settings-status-banner"
          className={`alert ${
            statusMessage.type === 'success' ? 'alert-success' : 'alert-destructive'
          } is-${statusMessage.type}`}
          role={statusMessage.type === 'error' ? 'alert' : 'status'}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 aria-hidden="true" />
          ) : (
            <CircleAlert aria-hidden="true" />
          )}
          <span id="settings-status-text" className="alert-body">
            {statusMessage.text}
          </span>
          <button
            id="settings-status-close-btn"
            className="btn btn-ghost btn-icon btn-xs"
            type="button"
            aria-label="Dismiss message"
            onClick={() => setStatusMessage(null)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Section 1: Appearance (Light / Dark Mode) */}
      <div id="settings-appearance-card" className="card settings-card">
        <div id="settings-appearance-heading" className="card-header">
          <div>
            <h3 id="settings-appearance-title" className="card-title">Appearance</h3>
            <p id="settings-appearance-subtitle" className="card-description">
              Saved automatically for this browser
            </p>
          </div>
        </div>

        <div id="settings-theme-options" role="group" aria-label="Color theme">
          {[
            { id: 'light', label: 'Light', desc: 'Bright neutral workspace', Icon: Sun },
            { id: 'dark', label: 'Dark', desc: 'Reduced glare for low-light use', Icon: Moon },
          ].map((opt) => {
            const isActive = theme === opt.id;
            const ThemeIcon = opt.Icon;
            return (
              <button
                key={opt.id}
                id={`settings-theme-${opt.id}-btn`}
                className={`settings-theme-option${isActive ? ' is-active' : ''}`}
                type="button"
                aria-pressed={isActive}
                onClick={() => onThemeChange(opt.id)}
              >
                <div className="settings-theme-label">
                  <ThemeIcon aria-hidden="true" />
                  <span>{opt.label}</span>
                </div>
                <div className="settings-theme-desc">{opt.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: Account Management */}
      <div id="settings-account-card" className="card settings-card">
        <div id="settings-account-heading" className="card-header">
          <div>
            <h3 id="settings-account-title" className="card-title">Account</h3>
            <p id="settings-account-subtitle" className="card-description">
              Signed in as <strong>{session?.user?.email}</strong> ({role})
            </p>
          </div>
        </div>

        <div id="settings-account-forms-grid">
          <form id="settings-profile-form" className="settings-form" onSubmit={handleSaveProfile}>
            <div className="settings-form-heading">Profile details</div>
            <div id="settings-display-name-group" className="field">
              <label htmlFor="settings-display-name-input" className="label settings-field-label">
                Display name
              </label>
              <input
                id="settings-display-name-input"
                className="input settings-input"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <div id="settings-email-group" className="field">
              <label htmlFor="settings-email-input" className="label settings-field-label">
                Email address
              </label>
              <input
                id="settings-email-input"
                className="input settings-input is-readonly"
                type="email"
                disabled
                value={session?.user?.email || ''}
              />
            </div>
            <button
              id="settings-save-name-btn"
              className="btn"
              type="submit"
              disabled={isSavingProfile}
            >
              {isSavingProfile ? 'Saving…' : 'Save name'}
            </button>
          </form>

          <form
            id="settings-password-form"
            className="settings-form"
            onSubmit={handleChangePassword}
          >
            <div className="settings-form-heading">Change password</div>
            <div id="settings-new-password-group" className="field">
              <label htmlFor="settings-new-password-input" className="label settings-field-label">
                New password
              </label>
              <input
                id="settings-new-password-input"
                className="input settings-input"
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 6 characters"
              />
            </div>
            <div id="settings-confirm-password-group" className="field">
              <label
                htmlFor="settings-confirm-password-input"
                className="label settings-field-label"
              >
                Confirm new password
              </label>
              <input
                id="settings-confirm-password-input"
                className="input settings-input"
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
              />
            </div>
            <button
              id="settings-update-password-btn"
              className="btn"
              type="submit"
              disabled={isUpdatingPassword}
            >
              {isUpdatingPassword ? 'Updating…' : 'Update password'}
            </button>
          </form>
        </div>

        {/* Manager-Only Staff Directory */}
        {role === 'Manager' && (
          <>
            <hr className="separator" />
            <div id="settings-staff-section">
              <div id="settings-staff-header">
                <div id="settings-staff-heading">
                  Registered store accounts ({staffList.length})
                </div>
                <button
                  id="settings-toggle-add-staff-btn"
                  type="button"
                  className={`btn btn-sm ${showAddStaff ? 'btn-outline' : ''}`}
                  onClick={() => setShowAddStaff((prev) => !prev)}
                >
                  {showAddStaff ? (
                    <>
                      <X aria-hidden="true" />
                      <span>Cancel</span>
                    </>
                  ) : (
                    <>
                      <UserPlus aria-hidden="true" />
                      <span>Add staff</span>
                    </>
                  )}
                </button>
              </div>

              {showAddStaff && (
                <form
                  id="settings-add-staff-form"
                  className="settings-add-staff-panel"
                  onSubmit={handleCreateStaff}
                >
                  <div className="settings-form-heading">Create new staff account</div>
                  <p className="settings-add-staff-hint">
                    Set a temporary password below. The staff member can change it anytime on their
                    Settings page.
                  </p>

                  <div id="settings-add-staff-grid">
                    <div className="field">
                      <label htmlFor="settings-staff-name-input" className="label">
                        Full name
                      </label>
                      <input
                        id="settings-staff-name-input"
                        className="input"
                        type="text"
                        required
                        placeholder="e.g. Cashier Terminal 3"
                        value={newStaffName}
                        onChange={(e) => setNewStaffName(e.target.value)}
                      />
                    </div>

                    <div className="field">
                      <label htmlFor="settings-staff-email-input" className="label">
                        Email address
                      </label>
                      <input
                        id="settings-staff-email-input"
                        className="input"
                        type="email"
                        required
                        placeholder="cashier3@stashcast.com"
                        value={newStaffEmail}
                        onChange={(e) => setNewStaffEmail(e.target.value)}
                      />
                    </div>

                    <div className="field">
                      <label htmlFor="settings-staff-role-select" className="label">
                        Role
                      </label>
                      <select
                        id="settings-staff-role-select"
                        className="select"
                        value={newStaffRole}
                        onChange={(e) => setNewStaffRole(e.target.value)}
                      >
                        <option value="Salesman">Salesman (Cashier / POS)</option>
                        <option value="Manager">Manager (Full access)</option>
                      </select>
                    </div>

                    <div className="field">
                      <label htmlFor="settings-staff-password-input" className="label">
                        Temporary password
                      </label>
                      <input
                        id="settings-staff-password-input"
                        className="input"
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={6}
                        placeholder="Minimum 6 characters"
                        value={newStaffPassword}
                        onChange={(e) => setNewStaffPassword(e.target.value)}
                      />
                    </div>
                  </div>

                  <div id="settings-add-staff-actions">
                    <button
                      id="settings-create-staff-submit-btn"
                      className="btn btn-sm"
                      type="submit"
                      disabled={isCreatingStaff}
                    >
                      {isCreatingStaff ? 'Creating account…' : 'Create staff account'}
                    </button>
                  </div>
                </form>
              )}

              {staffList.length > 0 && (
                <div id="settings-staff-table-wrapper" className="table-wrap table-bordered">
                  <table id="settings-staff-table" className="table">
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
                          <td className="settings-staff-td settings-staff-email muted">{s.email}</td>
                          <td className="settings-staff-td">
                            <span
                              className={`badge ${
                                s.role === 'Manager' ? 'role-manager' : 'badge-secondary role-staff'
                              }`}
                            >
                              {s.role}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Section 3: System Preferences (Manager Only) */}
      {role === 'Manager' && (
        <div id="settings-prefs-card" className="card settings-card">
          <div id="settings-prefs-heading" className="card-header">
            <div>
              <h3 id="settings-prefs-title" className="card-title">Store &amp; forecast defaults</h3>
              <p id="settings-prefs-subtitle" className="card-description">
                Default thresholds and horizons saved on this device
              </p>
            </div>
          </div>

          <div id="settings-prefs-grid">
            <div id="settings-default-horizon-group" className="field">
              <label
                htmlFor="settings-default-horizon-select"
                className="label settings-pref-label"
              >
                Default forecast horizon
              </label>
              <select
                id="settings-default-horizon-select"
                className="select settings-select"
                value={prefs.defaultHorizon}
                onChange={(e) => handlePrefChange('defaultHorizon', Number(e.target.value))}
              >
                <option value={7}>7 Days (recommended for restocking)</option>
                <option value={28}>28 Days (monthly planning)</option>
                <option value={84}>12 Weeks (long-term estimate)</option>
              </select>
            </div>

            <div id="settings-default-reorder-group" className="field">
              <label
                htmlFor="settings-default-reorder-input"
                className="label settings-pref-label"
              >
                Default reorder level (units)
              </label>
              <input
                id="settings-default-reorder-input"
                className="input tabular settings-input"
                type="number"
                min="5"
                max="500"
                value={prefs.defaultReorderLevel}
                onChange={(e) => handlePrefChange('defaultReorderLevel', Number(e.target.value))}
              />
            </div>

            <div id="settings-currency-group" className="field">
              <label htmlFor="settings-currency-input" className="label settings-pref-label">
                Store currency
              </label>
              <input
                id="settings-currency-input"
                className="input settings-input is-readonly"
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