import React, { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../utils/supabaseClient';
import { useAuth } from '../components/AuthContext';
import { Navbar } from '../components/Navbar';
import '../styles/settings.css';

const CheckIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
    strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
);

const ShieldCheck = ({ size = 14, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} stroke="none">
    <path d="M12 2L3 7v5c0 5.25 3.75 10.14 9 11.25C17.25 22.14 21 17.25 21 12V7L12 2z"/>
    <polyline points="9 12 11 14 15 10" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

/* ── Settings Component ─────────────────────────────────────── */
export const Settings = () => {
  const { user, refreshUser } = useAuth();

  /* ─── Toast ─── */
  const [toast, setToast] = useState({ show: false, msg: '', type: 'info' });
  const showToast = (msg, type = 'info') => {
    setToast({ show: true, msg, type });
    setTimeout(() => setToast({ show: false, msg: '', type: 'info' }), 3500);
  };

  /* ─── Derived verification state ─── */
  // A single unified status now, sourced from the identity_verifications
  // table (see kado_identity_verification.sql) rather than two separate
  // booleans matched by an automated OCR/face-match pipeline. id_verified
  // on the profile is the master flag an admin sets on approval.
  const isVerified = !!user?.id_verified;

  const [verification, setVerification] = useState(null); // latest identity_verifications row, or null
  const [loadingVerification, setLoadingVerification] = useState(true);

  const loadVerification = useCallback(async () => {
    if (!user) return;
    setLoadingVerification(true);
    try {
      const { data } = await supabase
        .from('identity_verifications')
        .select('verification_id, status, rejection_reason, created_at')
        .eq('profile_id', user.profile_id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      setVerification(data || null);
    } finally {
      setLoadingVerification(false);
    }
  }, [user]);

  useEffect(() => { loadVerification(); }, [loadVerification]);

  /* ─── Document upload state ─── */
  const [idDocType, setIdDocType] = useState('smart_id'); // 'smart_id' | 'drivers_license'
  const [idFrontFile, setIdFrontFile] = useState(null);
  const [idFrontPreview, setIdFrontPreview] = useState(null);
  const [idBackFile, setIdBackFile] = useState(null);
  const [idBackPreview, setIdBackPreview] = useState(null);
  const [porFile, setPorFile] = useState(null);
  const [porPreview, setPorPreview] = useState(null);

  /* ─── Liveness capture state (camera + a still frame, no face
     matching — an admin manually reviews this alongside the documents) ─── */
  const videoRef   = useRef(null);
  const canvasRef  = useRef(null);
  const streamRef  = useRef(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [livenessBlob, setLivenessBlob] = useState(null);
  const [livenessPreview, setLivenessPreview] = useState(null);

  const [submittingVerification, setSubmittingVerification] = useState(false);

  /* ─── Banking Details State ─── */
  const [bankName, setBankName]                 = useState(user?.bank_name || '');
  const [accountHolderName, setAccountHolderName] = useState(user?.account_holder_name || '');
  const [accountNumber, setAccountNumber]       = useState(user?.account_number || '');
  const [branchCode, setBranchCode]             = useState(user?.branch_code || '');
  const [accountType, setAccountType]           = useState(user?.account_type || 'savings');
  const [savingBank, setSavingBank]             = useState(false);

  const [statementFile, setStatementFile]       = useState(null);
  const [uploadingStatement, setUploadingStatement] = useState(false);

  const bankDetailsComplete = !!(user?.bank_name && user?.account_holder_name && user?.account_number && user?.branch_code);

  /* ─── Verified Badge (rental) State ─── */
  const [badgePrice, setBadgePrice] = useState(null);
  const [badgeStatus, setBadgeStatus] = useState(null); // { hasActiveBadge, expiresAt } | null
  const [pendingBadgeRequest, setPendingBadgeRequest] = useState(null);
  const [badgeMonths, setBadgeMonths] = useState(1);
  const [requestingBadge, setRequestingBadge] = useState(false);

  const loadBadgeInfo = useCallback(async () => {
    if (!user) return;
    try {
      const [{ data: priceRow }, { data: statusRow }, { data: pendingRows }] = await Promise.all([
        supabase.from('admin_settings').select('value').eq('key', 'badge_monthly_price').single(),
        supabase.from('profiles_with_badge_status').select('has_active_badge, badge_expires_at').eq('profile_id', user.profile_id).single(),
        supabase.from('badge_subscriptions').select('subscription_id, months, amount, created_at')
          .eq('profile_id', user.profile_id).eq('status', 'pending_payment')
          .order('created_at', { ascending: false }).limit(1),
      ]);
      if (priceRow) setBadgePrice(parseFloat(priceRow.value));
      if (statusRow) setBadgeStatus({ hasActiveBadge: statusRow.has_active_badge, expiresAt: statusRow.badge_expires_at });
      setPendingBadgeRequest(pendingRows?.[0] || null);
    } catch {
      // Badge tables may not exist yet if this migration hasn't been run —
      // fail quietly rather than breaking the rest of Settings.
    }
  }, [user]);

  useEffect(() => { loadBadgeInfo(); }, [loadBadgeInfo]);

  const isDocVerified = !!user?.id_verified;

  const requestBadge = async () => {
    setRequestingBadge(true);
    try {
      const { error } = await supabase.rpc('request_verified_badge', { p_months: badgeMonths });
      if (error) throw error;
      showToast('Badge request submitted — an admin will confirm payment shortly.', 'success');
      loadBadgeInfo();
    } catch (err) {
      showToast(err.message || 'Failed to request the badge.', 'error');
    } finally {
      setRequestingBadge(false);
    }
  };

  const saveBankDetails = async () => {
    if (!bankName.trim() || !accountHolderName.trim() || !accountNumber.trim() || !branchCode.trim()) {
      showToast('Fill in all four banking fields before saving.', 'error');
      return;
    }
    setSavingBank(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({
          bank_name: bankName.trim(),
          account_holder_name: accountHolderName.trim(),
          account_number: accountNumber.trim(),
          branch_code: branchCode.trim(),
          account_type: accountType,
        })
        .eq('profile_id', user.profile_id);
      if (error) throw error;
      showToast('Banking details saved.', 'success');
      await refreshUser();
    } catch (err) {
      showToast(err.message || 'Failed to save banking details.', 'error');
    } finally {
      setSavingBank(false);
    }
  };

  const uploadBankStatement = async () => {
    if (!statementFile) return;
    if (!bankDetailsComplete) {
      showToast('Save your banking details above before uploading a statement.', 'error');
      return;
    }
    setUploadingStatement(true);
    try {
      const fileExt = statementFile.name.split('.').pop();
      const storagePath = `${user.profile_id}/statement-${Date.now()}.${fileExt}`;

      // bank-statements is a PRIVATE bucket — unlike chore photos, nobody
      // but the account owner and admins can read these (see RLS in
      // kado_admin_visibility_and_banking.sql).
      const { error: uploadErr } = await supabase.storage
        .from('bank-statements')
        .upload(storagePath, statementFile, { contentType: statementFile.type, upsert: true });
      if (uploadErr) throw uploadErr;

      const { error: linkErr } = await supabase
        .from('profiles')
        .update({ bank_statement_path: storagePath })
        .eq('profile_id', user.profile_id);
      if (linkErr) throw linkErr;

      showToast('Statement uploaded — an admin will review it shortly.', 'success');
      setStatementFile(null);
      await refreshUser();
    } catch (err) {
      showToast(err.message || 'Failed to upload statement.', 'error');
    } finally {
      setUploadingStatement(false);
    }
  };

  /* ── Document selection ── */
  const handleIdFrontSelect = (file) => {
    if (!file) return;
    setIdFrontFile(file);
    setIdFrontPreview(URL.createObjectURL(file));
  };
  const handleIdBackSelect = (file) => {
    if (!file) return;
    setIdBackFile(file);
    setIdBackPreview(URL.createObjectURL(file));
  };
  const handlePorSelect = (file) => {
    if (!file) return;
    setPorFile(file);
    setPorPreview(URL.createObjectURL(file));
  };

  /* ── Liveness camera (simple capture — no automated face matching;
     an admin reviews this screenshot alongside the ID documents) ── */
  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await new Promise((res) => { videoRef.current.onloadedmetadata = res; });
        videoRef.current.play();
      }
      setCameraActive(true);
    } catch (err) {
      showToast('Camera access denied. Please allow camera permissions.', 'error');
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => { if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop()); };
  }, []);

  const captureLiveness = () => {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    // Mirror the capture to match what the user saw in the preview.
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      setLivenessBlob(blob);
      setLivenessPreview(URL.createObjectURL(blob));
      stopCamera();
    }, 'image/jpeg', 0.9);
  };

  const retakeLiveness = () => {
    setLivenessBlob(null);
    setLivenessPreview(null);
    startCamera();
  };

  const canSubmitVerification = !!(idFrontFile && idBackFile && porFile && livenessBlob);

  /* ── Submit everything for manual admin review ── */
  const submitVerification = async () => {
    if (!canSubmitVerification) {
      showToast('Upload both sides of your ID, proof of residence, and a liveness capture first.', 'error');
      return;
    }
    setSubmittingVerification(true);
    try {
      const ts = Date.now();
      const uploadOne = async (file, label) => {
        const ext = file.name ? file.name.split('.').pop() : 'jpg';
        const path = `${user.profile_id}/${label}-${ts}.${ext}`;
        const { error } = await supabase.storage
          .from('identity-documents')
          .upload(path, file, { contentType: file.type, upsert: true });
        if (error) throw error;
        return path;
      };

      const [idFrontPath, idBackPath, porPath, livenessPath] = await Promise.all([
        uploadOne(idFrontFile, 'id-front'),
        uploadOne(idBackFile, 'id-back'),
        uploadOne(porFile, 'proof-of-residence'),
        uploadOne(livenessBlob, 'liveness'),
      ]);

      const { error: insertErr } = await supabase.from('identity_verifications').insert({
        profile_id: user.profile_id,
        id_document_type: idDocType,
        id_front_path: idFrontPath,
        id_back_path: idBackPath,
        proof_of_residence_path: porPath,
        liveness_screenshot_path: livenessPath,
        status: 'pending',
      });
      if (insertErr) throw insertErr;

      showToast('Submitted for review — you\'ll be notified once an admin checks it.', 'success');
      setIdFrontFile(null); setIdFrontPreview(null);
      setIdBackFile(null); setIdBackPreview(null);
      setPorFile(null); setPorPreview(null);
      setLivenessBlob(null); setLivenessPreview(null);
      loadVerification();
    } catch (err) {
      showToast(err.message || 'Failed to submit for review.', 'error');
    } finally {
      setSubmittingVerification(false);
    }
  };
  const getInitials = () =>
    `${user?.first_name?.[0] || ''}${user?.last_name?.[0] || ''}`.toUpperCase() || '?';

  const getRoleLabel = () => {
    if (user?.role === 'both') return 'Poster & Tasker';
    if (user?.role === 'poster') return 'Poster';
    if (user?.role === 'tasker') return 'Tasker';
    return '—';
  };

  const getMemberSince = () => {
    if (!user?.created_at) return '—';
    return new Date(user.created_at).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });
  };

  // Sidebar's own lightweight badge check — same source Navbar and the
  // Verified Badge settings section use (profiles_with_badge_status).
  const [sidebarHasBadge, setSidebarHasBadge] = useState(false);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    supabase
      .from('profiles_with_badge_status')
      .select('has_active_badge')
      .eq('profile_id', user.profile_id)
      .single()
      .then(({ data }) => { if (!cancelled) setSidebarHasBadge(!!data?.has_active_badge); })
      .catch(() => { if (!cancelled) setSidebarHasBadge(false); });
    return () => { cancelled = true; };
  }, [user]);

  return (
    <div className="settings-page">
      <Navbar />

      {toast.show && (
        <div className={`toast show ${toast.type}`}
          style={{ position: 'fixed', top: '20px', right: '20px', zIndex: 1050 }}>
          {toast.msg}
        </div>
      )}

      <div className="settings-container">

        {/* ── LEFT: Profile Card ── */}
        <aside className="profile-card">
          <div className="profile-card-banner" />
          <div className="profile-card-body">
            <div className="profile-avatar">{getInitials()}</div>
            <p className="profile-name">{user?.first_name} {user?.last_name}</p>
            <p className="profile-email">{user?.email}</p>

            <div className="profile-badge-row">
              {isVerified ? (
                <span className="verified-badge-pill">
                  <ShieldCheck size={13} color="var(--kadoo-emerald)" /> Verified
                </span>
              ) : (
                <span className="unverified-badge-pill">
                  ⚠ Not Verified
                </span>
              )}
              {sidebarHasBadge && (
                <span className="verified-badge-pill" style={{ background: 'rgba(201,169,97,0.14)', color: 'var(--kadoo-gold)' }}>
                  ⭐ Badge
                </span>
              )}
            </div>

            <ul className="profile-info-list">
              <li className="profile-info-item">
                <span className="profile-info-label">Account Type</span>
                <span className="profile-info-value">{getRoleLabel()}</span>
              </li>
              <li className="profile-info-item">
                <span className="profile-info-label">Rating</span>
                <span className="profile-info-value">
                  {user?.avg_rating ? `★ ${Number(user.avg_rating).toFixed(1)}` : 'No ratings yet'}
                </span>
              </li>
              <li className="profile-info-item">
                <span className="profile-info-label">Member Since</span>
                <span className="profile-info-value">{getMemberSince()}</span>
              </li>
              <li className="profile-info-item">
                <span className="profile-info-label">Contact</span>
                <span className="profile-info-value">{user?.contact_number || '—'}</span>
              </li>
            </ul>
          </div>
        </aside>

        {/* ── RIGHT: Verification Section ── */}
        <main className="settings-right">
          <section className="settings-section">
            <div className="settings-section-header">
              <span className="settings-section-title">
                <ShieldCheck size={18} color={isVerified ? 'var(--kadoo-emerald)' : 'var(--kadoo-muted)'} />
                Identity Verification
              </span>
              {!isVerified && verification?.status === 'pending' && (
                <span className="bank-status-pill bank-status-pending">Under review</span>
              )}
              {!isVerified && verification?.status === 'rejected' && (
                <span className="bank-status-pill" style={{ background: 'rgba(192,57,43,0.12)', color: 'var(--kadoo-error)' }}>
                  Rejected
                </span>
              )}
            </div>

            <div className="settings-section-body">
              {isVerified ? (
                <div className="verified-state">
                  <div className="verified-icon-ring">
                    <ShieldCheck size={36} color="var(--kadoo-emerald)" />
                  </div>
                  <h3>Identity Verified</h3>
                  <p>
                    An admin has confirmed your documents. You can post chores, accept jobs,
                    and make withdrawals.
                  </p>
                </div>
              ) : loadingVerification ? (
                <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)' }}>Loading…</p>
              ) : verification?.status === 'pending' ? (
                <div className="ocr-badge success">
                  <span>⏳</span>
                  <span>
                    Submitted {new Date(verification.created_at).toLocaleDateString()} — an admin
                    will review it shortly. You'll be notified either way.
                  </span>
                </div>
              ) : (
                <>
                  {verification?.status === 'rejected' && (
                    <div className="ocr-badge error" style={{ marginBottom: '20px' }}>
                      <span>✕</span>
                      <span>
                        <strong>Rejected:</strong> {verification.rejection_reason || 'No reason given.'}
                        {' '}Please fix the issue and resubmit below.
                      </span>
                    </div>
                  )}

                  <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)', marginBottom: '18px' }}>
                    You'll need to post chores, accept jobs, or make withdrawals — this is the
                    safety check that confirms you're really you. Everything below is reviewed
                    manually by an admin, not automatically.
                  </p>

                  {/* ID document */}
                  <div className="verify-sub" style={{ marginBottom: '20px' }}>
                    <div className="verify-sub-header">
                      <span className="verify-sub-num">1</span>
                      <span className="verify-sub-title">ID Document</span>
                    </div>
                    <div className="verify-sub-body">
                      <div className="d-flex gap-3 mb-3">
                        <label className="d-flex align-items-center gap-1" style={{ fontSize: '13px', cursor: 'pointer' }}>
                          <input type="radio" name="idDocType" checked={idDocType === 'smart_id'} onChange={() => setIdDocType('smart_id')} />
                          Smart ID
                        </label>
                        <label className="d-flex align-items-center gap-1" style={{ fontSize: '13px', cursor: 'pointer' }}>
                          <input type="radio" name="idDocType" checked={idDocType === 'drivers_license'} onChange={() => setIdDocType('drivers_license')} />
                          Driver's Licence
                        </label>
                      </div>

                      <div className="d-flex gap-3 flex-wrap">
                        <div style={{ flex: '1 1 200px' }}>
                          <p style={{ fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>Front</p>
                          {!idFrontPreview ? (
                            <label style={{ display: 'block', cursor: 'pointer' }}>
                              <div className="upload-zone">
                                <span className="upload-icon">🪪</span>
                                <h3>Upload front</h3>
                                <p>JPG, PNG · Max 5 MB</p>
                              </div>
                              <input type="file" accept="image/jpeg,image/png" style={{ display: 'none' }}
                                onChange={(e) => e.target.files[0] && handleIdFrontSelect(e.target.files[0])} />
                            </label>
                          ) : (
                            <div className="card-preview">
                              <img src={idFrontPreview} alt="ID front" style={{ width: '100%', borderRadius: '10px', display: 'block' }} />
                              <button className="remove-btn" onClick={() => { setIdFrontFile(null); setIdFrontPreview(null); }} title="Remove">✕</button>
                            </div>
                          )}
                        </div>

                        <div style={{ flex: '1 1 200px' }}>
                          <p style={{ fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>Back</p>
                          {!idBackPreview ? (
                            <label style={{ display: 'block', cursor: 'pointer' }}>
                              <div className="upload-zone">
                                <span className="upload-icon">🪪</span>
                                <h3>Upload back</h3>
                                <p>JPG, PNG · Max 5 MB</p>
                              </div>
                              <input type="file" accept="image/jpeg,image/png" style={{ display: 'none' }}
                                onChange={(e) => e.target.files[0] && handleIdBackSelect(e.target.files[0])} />
                            </label>
                          ) : (
                            <div className="card-preview">
                              <img src={idBackPreview} alt="ID back" style={{ width: '100%', borderRadius: '10px', display: 'block' }} />
                              <button className="remove-btn" onClick={() => { setIdBackFile(null); setIdBackPreview(null); }} title="Remove">✕</button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Proof of residence */}
                  <div className="verify-sub" style={{ marginBottom: '20px' }}>
                    <div className="verify-sub-header">
                      <span className="verify-sub-num">2</span>
                      <span className="verify-sub-title">Proof of Residence</span>
                    </div>
                    <div className="verify-sub-body">
                      <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)', marginBottom: '14px' }}>
                        A utility bill, bank statement, or lease dated within the last 3 months.
                      </p>
                      {!porPreview ? (
                        <label style={{ display: 'block', cursor: 'pointer' }}>
                          <div className="upload-zone">
                            <span className="upload-icon">🏠</span>
                            <h3>Tap to upload or drag & drop</h3>
                            <p>JPG, PNG, PDF · Max 5 MB</p>
                          </div>
                          <input type="file" accept="image/jpeg,image/png,application/pdf" style={{ display: 'none' }}
                            onChange={(e) => e.target.files[0] && handlePorSelect(e.target.files[0])} />
                        </label>
                      ) : (
                        <div className="card-preview">
                          {porFile?.type === 'application/pdf' ? (
                            <div style={{ padding: '20px', fontSize: '13px' }}>📄 {porFile.name}</div>
                          ) : (
                            <img src={porPreview} alt="Proof of residence" style={{ width: '100%', borderRadius: '10px', display: 'block' }} />
                          )}
                          <button className="remove-btn" onClick={() => { setPorFile(null); setPorPreview(null); }} title="Remove">✕</button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Liveness capture */}
                  <div className="verify-sub">
                    <div className="verify-sub-header">
                      <span className="verify-sub-num">3</span>
                      <span className="verify-sub-title">Liveness Check</span>
                    </div>
                    <div className="verify-sub-body">
                      <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)', marginBottom: '16px' }}>
                        Look at your camera and take a photo — this confirms you're a real person
                        submitting this, live. An admin compares it to your ID manually; nothing
                        here is auto-matched.
                      </p>

                      {!livenessPreview ? (
                        <>
                          <div className="camera-wrap" style={{ display: cameraActive ? 'block' : 'none' }}>
                            <video ref={videoRef} autoPlay playsInline muted style={{ transform: 'scaleX(-1)' }} />
                            <div className="scan-line" />
                            <div className="camera-label">Look directly at the camera</div>
                          </div>

                          <div style={{ display: 'flex', gap: '10px', marginTop: cameraActive ? '12px' : 0 }}>
                            {!cameraActive ? (
                              <button className="btn-primary" onClick={startCamera} style={{ flex: 1 }}>
                                📷 Start Camera
                              </button>
                            ) : (
                              <>
                                <button className="btn-primary" onClick={captureLiveness} style={{ flex: 2 }}>
                                  ✓ Capture
                                </button>
                                <button className="btn-outline" onClick={stopCamera} style={{ flex: 1 }}>
                                  Cancel
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="card-preview" style={{ maxWidth: '320px' }}>
                          <img src={livenessPreview} alt="Liveness capture" style={{ width: '100%', borderRadius: '10px', display: 'block' }} />
                          <button className="remove-btn" onClick={retakeLiveness} title="Retake">↻</button>
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    className="btn-primary mt-3"
                    style={{ width: '100%' }}
                    disabled={!canSubmitVerification || submittingVerification}
                    onClick={submitVerification}
                  >
                    {submittingVerification ? 'Submitting…' : 'Submit for Review'}
                  </button>
                </>
              )}
            </div>
          </section>

          {/* ── Banking Details ── */}
          <section className="settings-section">
            <div className="settings-section-header">
              <span className="settings-section-title">
                <span style={{ fontSize: '18px', lineHeight: 1 }}>🏦</span>
                Banking Details
              </span>
              {user?.bank_verified ? (
                <span className="bank-status-pill bank-status-verified">✓ Verified</span>
              ) : user?.bank_statement_path ? (
                <span className="bank-status-pill bank-status-pending">Pending review</span>
              ) : (
                <span className="bank-status-pill bank-status-none">Not submitted</span>
              )}
            </div>

            <div className="settings-section-body">
              <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)', marginBottom: '18px' }}>
                This is where withdrawals get paid out to — the same details you use in
                the Wallet page. Fill these in, then upload a recent bank statement so an
                admin can confirm the account is really yours before your first payout.
              </p>

              <div className="bank-field-grid">
                <label className="bank-field">
                  <span>Bank Name</span>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Capitec, FNB, Standard Bank"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                  />
                </label>

                <label className="bank-field">
                  <span>Account Holder Name</span>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Exactly as it appears on your statement"
                    value={accountHolderName}
                    onChange={(e) => setAccountHolderName(e.target.value)}
                  />
                </label>

                <label className="bank-field">
                  <span>Account Number</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    className="form-control"
                    placeholder="Account number"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value.replace(/[^0-9]/g, ''))}
                  />
                </label>

                <label className="bank-field">
                  <span>Branch Code</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    className="form-control"
                    placeholder="Branch code"
                    value={branchCode}
                    onChange={(e) => setBranchCode(e.target.value.replace(/[^0-9]/g, ''))}
                  />
                </label>

                <label className="bank-field">
                  <span>Account Type</span>
                  <select
                    className="form-select"
                    value={accountType}
                    onChange={(e) => setAccountType(e.target.value)}
                  >
                    <option value="savings">Savings</option>
                    <option value="cheque">Cheque / Current</option>
                  </select>
                </label>
              </div>

              <button className="btn-primary" style={{ marginTop: '6px' }} disabled={savingBank} onClick={saveBankDetails}>
                {savingBank ? 'Saving…' : 'Save Banking Details'}
              </button>

              <div className="bank-statement-block">
                <div className="bank-statement-title">Verify with a bank statement</div>
                <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)', marginBottom: '12px' }}>
                  Upload a recent statement (PDF or photo) showing your name and account
                  number. An admin checks it matches what you entered above, then marks
                  your bank details verified.
                </p>

                {user?.bank_statement_path && (
                  <div className="ocr-badge success" style={{ marginBottom: '12px' }}>
                    <span>✓</span>
                    <span>A statement is on file{user?.bank_verified ? ' and verified.' : ' — awaiting admin review.'}</span>
                  </div>
                )}

                <div className="d-flex gap-2 align-items-center flex-wrap">
                  <input
                    id="statementInput"
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    style={{ maxWidth: '260px' }}
                    className="form-control form-control-sm"
                    onChange={(e) => setStatementFile(e.target.files[0] || null)}
                  />
                  <button
                    className="btn-outline"
                    disabled={!statementFile || uploadingStatement}
                    onClick={uploadBankStatement}
                  >
                    {uploadingStatement ? 'Uploading…' : 'Upload Statement'}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* ── Verified Badge (paid rental — separate from document verification) ── */}
          <section className="settings-section">
            <div className="settings-section-header">
              <span className="settings-section-title">
                <span style={{ fontSize: '18px', lineHeight: 1 }}>⭐</span>
                Verified Badge
              </span>
              {badgeStatus?.hasActiveBadge && (
                <span className="bank-status-pill bank-status-verified">Active</span>
              )}
            </div>

            <div className="settings-section-body">
              {!isDocVerified ? (
                <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)' }}>
                  Complete Identity Verification above first — the badge is only available
                  to accounts that have already passed document verification.
                </p>
              ) : badgeStatus?.hasActiveBadge ? (
                <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)' }}>
                  Your badge is active until{' '}
                  <strong>{new Date(badgeStatus.expiresAt).toLocaleDateString()}</strong>.
                  Renew any time — extra months are added on top of your current period.
                </p>
              ) : (
                <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)', marginBottom: '14px' }}>
                  Being verified (above) is free and is what actually confirms you're who you
                  say you are. The badge is a separate, paid add-on that makes your listings
                  stand out — it doesn't change your verification status either way.
                </p>
              )}

              {isDocVerified && !badgeStatus?.hasActiveBadge && (
                pendingBadgeRequest ? (
                  <div className="ocr-badge success">
                    <span>✓</span>
                    <span>
                      Request submitted for {pendingBadgeRequest.months} month{pendingBadgeRequest.months === 1 ? '' : 's'}
                      {' '}(R{Number(pendingBadgeRequest.amount).toFixed(2)}) — awaiting admin confirmation of payment.
                    </span>
                  </div>
                ) : (
                  <div className="d-flex gap-2 align-items-end flex-wrap">
                    <label className="bank-field" style={{ maxWidth: '140px' }}>
                      <span>Months</span>
                      <select className="form-select" value={badgeMonths} onChange={(e) => setBadgeMonths(parseInt(e.target.value, 10))}>
                        <option value={1}>1 month</option>
                        <option value={3}>3 months</option>
                        <option value={6}>6 months</option>
                        <option value={12}>12 months</option>
                      </select>
                    </label>
                    <button className="btn-primary" disabled={requestingBadge || badgePrice === null} onClick={requestBadge}>
                      {requestingBadge
                        ? 'Submitting…'
                        : badgePrice !== null
                          ? `Rent for R${(badgePrice * badgeMonths).toFixed(2)}`
                          : 'Loading price…'}
                    </button>
                  </div>
                )
              )}
            </div>
          </section>
        </main>
      </div>

      {/* Hidden canvas for OCR */}
      <canvas ref={canvasRef} style={{ display: 'none' }} />
    </div>
  );
};