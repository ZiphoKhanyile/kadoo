import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { supabase } from '../utils/supabaseClient';
import '../styles/signup.css';

export const Signup = () => {
  const navigate = useNavigate();

  // Form state
  const [email, setEmail]                   = useState('');
  const [firstName, setFirstName]           = useState('');
  const [lastName, setLastName]             = useState('');
  const [contact, setContact]               = useState('');
  const [role, setRole]                     = useState('poster'); // 'poster' | 'tasker' | 'both'
  const [password, setPassword]             = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // UI state
  const [showPw, setShowPw]               = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [errors, setErrors]               = useState({});
  const [pwStrength, setPwStrength]       = useState(0);
  const [isSubmitting, setIsSubmitting]   = useState(false);
  const [toast, setToast]                 = useState({ show: false, msg: '', type: 'info' });

  const showToast = (msg, type = 'info') => {
    setToast({ show: true, msg, type });
    setTimeout(() => setToast({ show: false, msg: '', type: 'info' }), 3500);
  };

  // Password strength
  useEffect(() => {
    let score = 0;
    if (password.length >= 8) score++;
    if (/[A-Z]/.test(password)) score++;
    if (/[0-9]/.test(password)) score++;
    if (/[^A-Za-z0-9]/.test(password)) score++;
    setPwStrength(score);
  }, [password]);

  // Validation — open to any valid email now, no institutional domain gate.
  const validate = () => {
    const errs = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      errs.email = 'Please enter a valid email address';
    if (!firstName.trim()) errs.firstName = 'First name is required';
    if (!lastName.trim())  errs.lastName  = 'Last name is required';
    if (!/^[0-9]{10}$/.test(contact.trim()))
      errs.contact = 'Must be a valid 10-digit number';
    if (password.length < 8)
      errs.password = 'Password must be at least 8 characters';
    if (password !== confirmPassword)
      errs.confirmPassword = 'Passwords do not match';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  // Submit
  const submitRegistration = async () => {
    if (!validate()) { showToast('Please correct the errors on the form.', 'error'); return; }
    setIsSubmitting(true);

    try {
      // 1. Create Supabase Auth account
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
      });

      if (authError) { showToast(authError.message, 'error'); setIsSubmitting(false); return; }

      const userId = authData.user?.id;
      if (!userId) { showToast('Registration failed — no user ID returned.', 'error'); setIsSubmitting(false); return; }

      // 2. Insert profile row. NOTE: unlike UniMarket's MUT-email gate,
      // there's no institutional domain to trust here — email confirmation
      // (Supabase auth's built-in flow) is the identity gate at signup time.
      // Real trust (id_verified / face_verified) comes later via Settings,
      // and taskers shouldn't be able to accept paid chores until that's done.
      const { error: insertError } = await supabase.from('profiles').insert({
        profile_id:      userId,
        first_name:      firstName.trim(),
        last_name:       lastName.trim(),
        email:           email.trim(),
        contact_number:  contact.trim(),
        role,
        account_status:  'active',
        id_verified:     false,
        face_verified:   false,
      });

      if (insertError) {
        // Profile row insert failed — sign out the auth user so they're not
        // left with an orphaned account and can re-register cleanly.
        await supabase.auth.signOut();
        showToast(insertError.message, 'error');
        setIsSubmitting(false);
        return;
      }

      showToast('Account created! Please sign in.', 'success');
      setTimeout(() => navigate('/login'), 2200);
    } catch (err) {
      console.error(err);
      showToast('An unexpected error occurred.', 'error');
      setIsSubmitting(false);
    }
  };

  const EyeIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
      <circle cx="12" cy="12" r="3"/>
    </svg>
  );

  return (
    <div className="page-wrap">
      {/* Toast */}
      {toast.show && (
        <div className={`toast show ${toast.type}`}
          style={{ position: 'fixed', top: '20px', right: '20px', zIndex: 1050 }}>
          {toast.msg}
        </div>
      )}

      {/* Logo */}
      <Link to="/welcome" className="logo" style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '10px' }}>
        <img src="/images/kadoo-icon-mark.svg" alt="Kadoo Logo" style={{ height: '42px', width: 'auto' }} />
        <span className="logo-text">Kadoo</span>
      </Link>

      {/* Card */}
      <div className="card" style={{ width: '100%', maxWidth: '640px', padding: '36px' }}>
        <div className="card-header" style={{ marginBottom: '28px' }}>
          <h2 style={{ marginBottom: '8px' }}>Create your account</h2>
          <p className="subtitle">
            Open to anyone in Durban — post a chore, do a chore, or both
          </p>
        </div>

        <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>

          {/* First Name */}
          <div className="form-group">
            <label htmlFor="firstName">First Name</label>
            <input type="text" id="firstName" placeholder="First name"
              value={firstName} onChange={(e) => setFirstName(e.target.value)} />
            {errors.firstName && <span className="field-err" style={{ display: 'block' }}>{errors.firstName}</span>}
          </div>

          {/* Last Name */}
          <div className="form-group">
            <label htmlFor="lastName">Last Name</label>
            <input type="text" id="lastName" placeholder="Last name"
              value={lastName} onChange={(e) => setLastName(e.target.value)} />
            {errors.lastName && <span className="field-err" style={{ display: 'block' }}>{errors.lastName}</span>}
          </div>

          {/* Email */}
          <div className="form-group full-width" style={{ gridColumn: 'span 2' }}>
            <label htmlFor="email">Email Address</label>
            <input type="email" id="email" placeholder="yourname@example.com"
              value={email} onChange={(e) => setEmail(e.target.value)} />
            {errors.email && <span className="field-err" style={{ display: 'block' }}>{errors.email}</span>}
          </div>

          {/* Contact */}
          <div className="form-group full-width" style={{ gridColumn: 'span 2' }}>
            <label htmlFor="contact">Contact Number</label>
            <input type="tel" id="contact" placeholder="0812345678" maxLength="10"
              value={contact} onChange={(e) => setContact(e.target.value)} />
            {errors.contact && <span className="field-err" style={{ display: 'block' }}>{errors.contact}</span>}
          </div>

          {/* Role selection — replaces UniMarket's faculty/qualification fields */}
          <div className="form-group full-width" style={{ gridColumn: 'span 2' }}>
            <label>I want to…</label>
            <div className="role-choice-row" style={{ display: 'flex', gap: '10px', marginTop: '6px' }}>
              {[
                { value: 'poster', label: 'Post chores', desc: 'Get help with tasks' },
                { value: 'tasker', label: 'Do chores', desc: 'Earn money helping others' },
                { value: 'both', label: 'Both', desc: 'Post and earn' },
              ].map((opt) => (
                <button
                  type="button"
                  key={opt.value}
                  onClick={() => setRole(opt.value)}
                  className={`role-choice-card${role === opt.value ? ' selected' : ''}`}
                  style={{
                    flex: 1,
                    padding: '12px',
                    borderRadius: '10px',
                    border: role === opt.value ? '2px solid var(--kadoo-emerald, #1DB954)' : '1px solid #d1d5db',
                    background: role === opt.value ? 'rgba(29,185,84,0.08)' : '#fff',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: '14px' }}>{opt.label}</div>
                  <div style={{ fontSize: '12px', color: '#6b7280' }}>{opt.desc}</div>
                </button>
              ))}
            </div>
            <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '6px' }}>
              You can change this later. To accept paid chores as a tasker, you'll still need
              to complete ID verification in Settings first.
            </p>
          </div>

          {/* Password */}
          <div className="form-group full-width" style={{ gridColumn: 'span 2' }}>
            <label htmlFor="password">Password</label>
            <div className="pw-wrap">
              <input type={showPw ? 'text' : 'password'} id="password" placeholder="Create a password"
                value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" className="eye-btn" onClick={() => setShowPw(!showPw)} aria-label="Toggle password visibility">
                <EyeIcon />
              </button>
            </div>
            <div className="pw-strength">
              <div className={`pw-bar ${pwStrength >= 1 ? 'strength-weak' : ''}`} />
              <div className={`pw-bar ${pwStrength >= 2 ? 'strength-fair' : ''}`} />
              <div className={`pw-bar ${pwStrength >= 3 ? 'strength-good' : ''}`} />
              <div className={`pw-bar ${pwStrength >= 4 ? 'strength-strong' : ''}`} />
            </div>
            {errors.password && <span className="field-err" style={{ display: 'block' }}>{errors.password}</span>}
          </div>

          {/* Confirm Password */}
          <div className="form-group full-width" style={{ gridColumn: 'span 2' }}>
            <label htmlFor="confirmPw">Confirm Password</label>
            <div className="pw-wrap">
              <input type={showConfirmPw ? 'text' : 'password'} id="confirmPw" placeholder="Repeat password"
                value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') submitRegistration(); }} />
              <button type="button" className="eye-btn" onClick={() => setShowConfirmPw(!showConfirmPw)} aria-label="Toggle confirm password visibility">
                <EyeIcon />
              </button>
            </div>
            {errors.confirmPassword && <span className="field-err" style={{ display: 'block' }}>{errors.confirmPassword}</span>}
          </div>
        </div>

        {/* Submit */}
        <button
          type="button"
          className="btn-primary"
          id="btnCreateAccount"
          onClick={submitRegistration}
          disabled={isSubmitting}
          style={{ marginTop: '24px', width: '100%' }}
        >
          {isSubmitting ? 'Creating account…' : 'Create Account'}
        </button>

        <p className="login-link" style={{ marginTop: '20px', textAlign: 'center' }}>
          Already have an account? <Link to="/login">Log in here</Link>
        </p>
      </div>
    </div>
  );
};