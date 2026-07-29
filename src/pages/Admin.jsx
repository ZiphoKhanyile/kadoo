import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../utils/supabaseClient';
import {
  IconClipboardCheck,
  IconAlertTriangle,
  IconShieldCheck,
  IconWallet,
  IconUsers,
  IconArrowLeft,
  IconSearch,
  IconStar,
  IconReportMoney,
} from '@tabler/icons-react';
import '../styles/admin.css';

/**
 * Admin — sidebar-only console.
 *
 * Previously this rendered <Navbar /> (the site's top bar) ABOVE the
 * sidebar — two navigation systems stacked on top of each other. Fixed:
 * the sidebar is now the only navigation on any admin page, including
 * Payouts, which used to be a separate route with its own <Navbar />
 * and no sidebar at all (folded in from AdminPayouts.jsx so the sidebar
 * persists everywhere).
 *
 * Sections:
 *   - Chore Approvals: the manual-review gate every posted chore sits
 *     behind (is_hidden = true until approved) — see admin_approve_chore /
 *     admin_reject_chore RPCs in SCHEMA.sql.
 *   - Disputes: raise_dispute() writes here; admin_resolve_dispute()
 *     settles it either in the tasker's favor (credits their wallet) or
 *     the poster's (cancels the chore — no real PayFast refund yet,
 *     that's still a manual step, flagged in the SQL comments).
 *   - Users: full account control — ban/suspend/reactivate, promote or
 *     demote admins. Direct .update() calls here are allowed through by
 *     the guard_profile_protected_columns trigger specifically because
 *     they're run by an authenticated admin.
 *   - Tasker Verification: a manual stopgap. Real ID/document
 *     verification is still MUT-card-specific in Settings.jsx — flagged
 *     as the next real trust-and-safety piece.
 *   - Payouts: was its own page/route; now a section here.
 */
export const Admin = () => {
  const [section, setSection] = useState('chores');

  const [pendingChores, setPendingChores] = useState([]);
  const [openDisputes, setOpenDisputes] = useState([]);
  const [pendingVerifications, setPendingVerifications] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [pendingPayouts, setPendingPayouts] = useState([]);
  const [payoutHistory, setPayoutHistory] = useState([]);
  const [pendingBadges, setPendingBadges] = useState([]);
  const [badgePrice, setBadgePrice] = useState('');
  const [savingPrice, setSavingPrice] = useState(false);
  const [loading, setLoading] = useState(true);

  const [allTransactions, setAllTransactions] = useState([]);
  const [revenueSummary, setRevenueSummary] = useState(null);
  const [financialSummaries, setFinancialSummaries] = useState([]);
  const [commissionRate, setCommissionRate] = useState('');
  const [savingCommission, setSavingCommission] = useState(false);
  const [autoReleaseHours, setAutoReleaseHours] = useState('');
  const [savingGracePeriod, setSavingGracePeriod] = useState(false);
  const [processingAutoRelease, setProcessingAutoRelease] = useState(false);
  const [transactionSearch, setTransactionSearch] = useState('');

  const [userSearch, setUserSearch] = useState('');

  const [busyId, setBusyId] = useState(null);
  const [resolvingId, setResolvingId] = useState(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [rejectingPayoutId, setRejectingPayoutId] = useState(null);
  const [rejectNote, setRejectNote] = useState('');

  const [toast, setToast] = useState({ show: false, msg: '', type: 'info' });
  const showToast = (msg, type = 'info') => {
    setToast({ show: true, msg, type });
    setTimeout(() => setToast({ show: false, msg: '', type: 'info' }), 3500);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        { data: chores },
        { data: disputes },
        { data: verifications },
        { data: users },
        { data: pendingRows },
        { data: historyRows },
        { data: badgeRows },
        { data: priceRow },
        { data: transactionRows },
        { data: revenueRows },
        { data: financialRows },
        { data: settingsRows },
      ] = await Promise.all([
        supabase
          .from('chores')
          .select('chore_id, title, description, budget, created_at, poster:poster_id ( first_name, last_name, email )')
          .eq('status', 'open')
          .eq('is_hidden', true)
          .order('created_at', { ascending: true }),
        supabase
          .from('disputes')
          .select(`
            dispute_id, chore_id, reason, created_at,
            raised_by:raised_by ( first_name, last_name ),
            chore:chore_id ( title, agreed_amount, poster:poster_id ( first_name, last_name ), tasker:tasker_id ( first_name, last_name ) )
          `)
          .eq('status', 'open')
          .order('created_at', { ascending: true }),
        supabase
          .from('identity_verifications')
          .select(`
            verification_id, id_document_type, id_front_path, id_back_path,
            proof_of_residence_path, liveness_screenshot_path, created_at,
            profile:profile_id ( profile_id, first_name, last_name, email, role )
          `)
          .eq('status', 'pending')
          .order('created_at', { ascending: true }),
        supabase
          .from('profiles')
          .select('profile_id, first_name, last_name, email, role, account_status, id_verified, created_at, bank_statement_path, bank_verified')
          .order('created_at', { ascending: false })
          .limit(500),
        supabase
          .from('withdrawal_requests')
          .select('request_id, amount, requested_at, tasker:tasker_id ( profile_id, first_name, last_name, email, bank_name, account_holder_name, account_number, branch_code, account_type, bank_verified )')
          .eq('status', 'pending')
          .order('requested_at', { ascending: true }),
        supabase
          .from('withdrawal_requests')
          .select('request_id, amount, status, admin_note, processed_at, tasker:tasker_id ( first_name, last_name )')
          .neq('status', 'pending')
          .order('processed_at', { ascending: false })
          .limit(30),
        supabase
          .from('badge_subscriptions')
          .select('subscription_id, months, amount, created_at, profile:profile_id ( first_name, last_name, email )')
          .eq('status', 'pending_payment')
          .order('created_at', { ascending: true }),
        supabase
          .from('admin_settings')
          .select('value')
          .eq('key', 'badge_monthly_price')
          .single(),
        supabase
          .from('payments')
          .select(`
            payment_id, chore_id, amount_gross, commission_amt, payout_amount, status, gateway, created_at,
            chore:chore_id ( title, poster:poster_id ( first_name, last_name ), tasker:tasker_id ( first_name, last_name ) )
          `)
          .order('created_at', { ascending: false })
          .limit(200),
        supabase.rpc('admin_get_revenue_summary'),
        supabase.rpc('admin_get_profile_financial_summary'),
        supabase
          .from('admin_settings')
          .select('key, value')
          .in('key', ['commission_rate', 'auto_release_hours']),
      ]);
      setPendingChores(chores || []);
      setOpenDisputes(disputes || []);
      setPendingVerifications(verifications || []);
      setAllUsers(users || []);
      setPendingPayouts(pendingRows || []);
      setPayoutHistory(historyRows || []);
      setPendingBadges(badgeRows || []);
      if (priceRow) setBadgePrice(priceRow.value);
      setAllTransactions(transactionRows || []);
      setRevenueSummary(revenueRows?.[0] || null);
      setFinancialSummaries(financialRows || []);
      if (settingsRows) {
        const commission = settingsRows.find(r => r.key === 'commission_rate');
        const grace = settingsRows.find(r => r.key === 'auto_release_hours');
        if (commission) setCommissionRate(commission.value);
        if (grace) setAutoReleaseHours(grace.value);
      }
    } catch (err) {
      console.error('Error loading admin data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const approveChore = async (choreId) => {
    setBusyId(choreId);
    try {
      const { error } = await supabase.rpc('admin_approve_chore', { p_chore_id: choreId });
      if (error) throw error;
      showToast('Chore approved — now live on the feed.', 'success');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to approve.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const rejectChore = async (choreId) => {
    setBusyId(choreId);
    try {
      const { error } = await supabase.rpc('admin_reject_chore', { p_chore_id: choreId });
      if (error) throw error;
      showToast('Chore rejected.', 'success');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to reject.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const resolveDispute = async (disputeId, resolution) => {
    if (!resolutionNote.trim()) { showToast('Add a short resolution note first.', 'error'); return; }
    setBusyId(disputeId);
    try {
      const { error } = await supabase.rpc('admin_resolve_dispute', {
        p_dispute_id: disputeId,
        p_resolution: resolution,
        p_note: resolutionNote.trim(),
      });
      if (error) throw error;
      showToast(resolution === 'release' ? 'Resolved — tasker paid.' : 'Resolved — chore cancelled.', 'success');
      setResolvingId(null);
      setResolutionNote('');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to resolve.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const REJECTION_REASONS = [
    'ID document photo is blurry or unreadable — please retake and resubmit.',
    'ID document appears to be expired.',
    'Front and back of the ID do not match / mismatched document type.',
    'Proof of residence is older than 3 months — please upload a recent one.',
    'Proof of residence does not clearly show your name and address.',
    'Liveness photo is unclear — please retry in better lighting, facing the camera directly.',
    'Details on your documents do not match your account name.',
  ];

  const [rejectingVerificationId, setRejectingVerificationId] = useState(null);
  const [selectedReason, setSelectedReason] = useState(REJECTION_REASONS[0]);
  const [customReason, setCustomReason] = useState('');

  // identity-documents is a private bucket — signed URLs only, same
  // pattern as bank-statements.
  const viewIdentityDoc = async (path) => {
    try {
      const { data, error } = await supabase.storage.from('identity-documents').createSignedUrl(path, 60);
      if (error) throw error;
      window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast(err.message || 'Failed to open document.', 'error');
    }
  };

  const approveIdentity = async (verificationId) => {
    setBusyId(verificationId);
    try {
      const { error } = await supabase.rpc('admin_approve_identity', { p_verification_id: verificationId });
      if (error) throw error;
      showToast('Identity approved.', 'success');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to approve.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const rejectIdentity = async (verificationId) => {
    const reason = selectedReason === 'Other' ? customReason.trim() : selectedReason;
    if (!reason) { showToast('Choose a reason (or write one for "Other").', 'error'); return; }
    setBusyId(verificationId);
    try {
      const { error } = await supabase.rpc('admin_reject_identity', { p_verification_id: verificationId, p_reason: reason });
      if (error) throw error;
      showToast('Identity rejected.', 'success');
      setRejectingVerificationId(null);
      setCustomReason('');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to reject.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  // bank-statements is a private bucket — a signed URL is the only way to
  // view someone else's file, and it expires quickly (60s) since it's a
  // financial document.
  const viewBankStatement = async (path) => {
    try {
      const { data, error } = await supabase.storage.from('bank-statements').createSignedUrl(path, 60);
      if (error) throw error;
      window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast(err.message || 'Failed to open statement.', 'error');
    }
  };

  const verifyBankDetails = async (profileId) => {
    setBusyId(profileId);
    try {
      const { error } = await supabase.from('profiles').update({ bank_verified: true }).eq('profile_id', profileId);
      if (error) throw error;
      showToast('Bank details verified.', 'success');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to verify.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  // ── Users: ban / suspend / reactivate / promote ──────────────
  // These are direct .update() calls against profiles.account_status and
  // profiles.role. Both columns are normally protected by the
  // guard_profile_protected_columns trigger (see SCHEMA.sql) — it lets
  // the write through specifically because the caller's own profile has
  // role = 'admin', which is the case for anyone who can reach this page
  // (ProtectedRoute requireAdmin).
  const setAccountStatus = async (profileId, status) => {
    setBusyId(profileId);
    try {
      const { error } = await supabase.from('profiles').update({ account_status: status }).eq('profile_id', profileId);
      if (error) throw error;
      showToast(
        status === 'banned' ? 'User banned.' : status === 'suspended' ? 'User suspended.' : 'User reactivated.',
        'success'
      );
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to update user.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleAdmin = async (u) => {
    setBusyId(u.profile_id);
    try {
      const nextRole = u.role === 'admin' ? 'both' : 'admin';
      const { error } = await supabase.from('profiles').update({ role: nextRole }).eq('profile_id', u.profile_id);
      if (error) throw error;
      showToast(nextRole === 'admin' ? 'Promoted to admin.' : 'Admin access removed.', 'success');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to update role.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return allUsers;
    return allUsers.filter(u =>
      `${u.first_name} ${u.last_name} ${u.email}`.toLowerCase().includes(q)
    );
  }, [allUsers, userSearch]);

  // ── Payouts (folded in from the old /admin/payouts route) ────
  const markPayoutPaid = async (requestId) => {
    setBusyId(requestId);
    try {
      const { error } = await supabase.rpc('admin_mark_withdrawal_paid', { p_request_id: requestId });
      if (error) throw error;
      showToast('Marked as paid.', 'success');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to update.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const rejectPayout = async (requestId) => {
    if (!rejectNote.trim()) { showToast('Add a short note explaining the rejection.', 'error'); return; }
    setBusyId(requestId);
    try {
      const { error } = await supabase.rpc('admin_reject_withdrawal', {
        p_request_id: requestId,
        p_note: rejectNote.trim(),
      });
      if (error) throw error;
      showToast('Rejected — balance returned to tasker.', 'success');
      setRejectingPayoutId(null);
      setRejectNote('');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to update.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const activateBadge = async (subscriptionId) => {
    setBusyId(subscriptionId);
    try {
      const { error } = await supabase.rpc('admin_activate_badge', { p_subscription_id: subscriptionId });
      if (error) throw error;
      showToast('Badge activated.', 'success');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to activate badge.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const saveBadgePrice = async () => {
    if (!badgePrice || isNaN(parseFloat(badgePrice)) || parseFloat(badgePrice) <= 0) {
      showToast('Enter a valid price.', 'error');
      return;
    }
    setSavingPrice(true);
    try {
      const { error } = await supabase
        .from('admin_settings')
        .update({ value: parseFloat(badgePrice).toFixed(2) })
        .eq('key', 'badge_monthly_price');
      if (error) throw error;
      showToast('Badge price updated.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update price.', 'error');
    } finally {
      setSavingPrice(false);
    }
  };

  const saveCommissionRate = async () => {
    const rate = parseFloat(commissionRate);
    if (isNaN(rate) || rate < 0 || rate > 1) {
      showToast('Enter a rate between 0 and 1 (e.g. 0.15 for 15%).', 'error');
      return;
    }
    setSavingCommission(true);
    try {
      const { error } = await supabase.from('admin_settings').update({ value: rate.toString() }).eq('key', 'commission_rate');
      if (error) throw error;
      showToast('Commission rate updated.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update rate.', 'error');
    } finally {
      setSavingCommission(false);
    }
  };

  const saveGracePeriod = async () => {
    const hours = parseFloat(autoReleaseHours);
    if (isNaN(hours) || hours <= 0) {
      showToast('Enter a valid number of hours.', 'error');
      return;
    }
    setSavingGracePeriod(true);
    try {
      const { error } = await supabase.from('admin_settings').update({ value: hours.toString() }).eq('key', 'auto_release_hours');
      if (error) throw error;
      showToast('Auto-release grace period updated.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update grace period.', 'error');
    } finally {
      setSavingGracePeriod(false);
    }
  };

  // Manual fallback — the SQL migration attempts to schedule this hourly
  // via pg_cron, but that extension isn't available on every Supabase
  // plan. This button lets an admin run it on demand either way.
  const processAutoReleaseNow = async () => {
    setProcessingAutoRelease(true);
    try {
      const { data, error } = await supabase.rpc('auto_release_stale_confirmations');
      if (error) throw error;
      showToast(`Processed — ${data ?? 0} chore(s) auto-released.`, 'success');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Failed to process auto-releases.', 'error');
    } finally {
      setProcessingAutoRelease(false);
    }
  };

  const totalPending = pendingPayouts.reduce((sum, r) => sum + Number(r.amount), 0);

  const filteredTransactions = useMemo(() => {
    const q = transactionSearch.trim().toLowerCase();
    if (!q) return allTransactions;
    return allTransactions.filter(t =>
      `${t.chore?.title} ${t.chore?.poster?.first_name} ${t.chore?.poster?.last_name} ${t.chore?.tasker?.first_name} ${t.chore?.tasker?.last_name}`
        .toLowerCase().includes(q)
    );
  }, [allTransactions, transactionSearch]);

  const NAV_ITEMS = [
    { key: 'chores', label: 'Chore Approvals', icon: IconClipboardCheck, count: pendingChores.length },
    { key: 'disputes', label: 'Disputes', icon: IconAlertTriangle, count: openDisputes.length },
    { key: 'users', label: 'Users', icon: IconUsers, count: null },
    { key: 'verification', label: 'Identity Verification', icon: IconShieldCheck, count: pendingVerifications.length },
    { key: 'payouts', label: 'Payouts', icon: IconWallet, count: pendingPayouts.length },
    { key: 'badges', label: 'Badge Requests', icon: IconStar, count: pendingBadges.length },
    { key: 'transactions', label: 'Transactions', icon: IconReportMoney, count: null },
  ];

  return (
    <div className="admin-shell">
      {toast.show && (
        <div className={`toast show ${toast.type}`} style={{ position: 'fixed', top: '20px', right: '20px', zIndex: 1050 }}>
          {toast.msg}
        </div>
      )}

      <aside className="admin-sidebar">
        <div className="admin-sidebar-brand">
          <img src="/images/kadoo-icon-mark.svg" alt="" className="admin-sidebar-logo" />
          <span>Kadoo Admin</span>
        </div>

        {NAV_ITEMS.map(item => (
          <button
            key={item.key}
            className={`admin-nav-item${section === item.key ? ' active' : ''}`}
            onClick={() => setSection(item.key)}
          >
            <span className="nav-icon-label">
              <item.icon size={17} strokeWidth={2} />
              {item.label}
            </span>
            {item.count !== null && item.count > 0 && (
              <span className="admin-nav-badge">{item.count}</span>
            )}
          </button>
        ))}

        <Link to="/" className="admin-back-link">
          <IconArrowLeft size={16} strokeWidth={2} />
          Back to site
        </Link>
      </aside>

      <main className="admin-content">
        {/* ───────── Chore Approvals ───────── */}
        {section === 'chores' && (
          <>
            <h4>Chore Approvals</h4>
            <p className="subtitle">
              {loading ? 'Loading…' : `${pendingChores.length} chore${pendingChores.length === 1 ? '' : 's'} waiting for review`}
            </p>
            {!loading && pendingChores.length === 0 && (
              <div className="admin-empty">Nothing pending right now.</div>
            )}
            {pendingChores.map(chore => (
              <div key={chore.chore_id} className="admin-card">
                <div className="d-flex justify-content-between align-items-start">
                  <div>
                    <h3 style={{ marginBottom: '4px' }}>{chore.title}</h3>
                    <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)', marginBottom: '4px' }}>
                      Posted by {chore.poster?.first_name} {chore.poster?.last_name} ({chore.poster?.email})
                    </p>
                    <p style={{ fontSize: '14px' }}>{chore.description}</p>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '18px' }}>R{Number(chore.budget).toFixed(2)}</div>
                </div>
                <div className="d-flex gap-2 mt-2">
                  <button className="btn btn-success btn-sm" disabled={busyId === chore.chore_id} onClick={() => approveChore(chore.chore_id)}>
                    Approve
                  </button>
                  <button className="btn btn-outline-danger btn-sm" disabled={busyId === chore.chore_id} onClick={() => rejectChore(chore.chore_id)}>
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </>
        )}

        {/* ───────── Disputes ───────── */}
        {section === 'disputes' && (
          <>
            <h4>Disputes</h4>
            <p className="subtitle">
              {loading ? 'Loading…' : `${openDisputes.length} open dispute${openDisputes.length === 1 ? '' : 's'}`}
            </p>
            {!loading && openDisputes.length === 0 && (
              <div className="admin-empty">No open disputes.</div>
            )}
            {openDisputes.map(d => (
              <div key={d.dispute_id} className="admin-card">
                <h3 style={{ marginBottom: '4px' }}>{d.chore?.title}</h3>
                <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)' }}>
                  Poster: {d.chore?.poster?.first_name} {d.chore?.poster?.last_name} · Tasker: {d.chore?.tasker?.first_name} {d.chore?.tasker?.last_name} · Amount: R{Number(d.chore?.agreed_amount || 0).toFixed(2)}
                </p>
                <p style={{ fontSize: '13px', color: 'var(--kadoo-muted)' }}>
                  Raised by {d.raised_by?.first_name} {d.raised_by?.last_name}
                </p>
                <p style={{ fontSize: '14px' }}>{d.reason}</p>

                <button className="btn btn-outline-secondary btn-sm mt-1" onClick={() => setResolvingId(resolvingId === d.dispute_id ? null : d.dispute_id)}>
                  Resolve
                </button>

                {resolvingId === d.dispute_id && (
                  <div className="mt-2">
                    <textarea
                      className="form-control mb-2"
                      rows={2}
                      placeholder="Resolution note (shown to both parties)"
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                    />
                    <div className="d-flex gap-2">
                      <button className="btn btn-success btn-sm" disabled={busyId === d.dispute_id} onClick={() => resolveDispute(d.dispute_id, 'release')}>
                        Side with Tasker (pay out)
                      </button>
                      <button className="btn btn-outline-danger btn-sm" disabled={busyId === d.dispute_id} onClick={() => resolveDispute(d.dispute_id, 'refund')}>
                        Side with Poster (cancel)
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {/* ───────── Users ───────── */}
        {section === 'users' && (
          <>
            <h4>Users</h4>
            <p className="subtitle">
              {loading ? 'Loading…' : `${allUsers.length} account${allUsers.length === 1 ? '' : 's'}`}
            </p>

            <div className="admin-search-box">
              <IconSearch size={16} strokeWidth={2} />
              <input
                type="text"
                placeholder="Search by name or email…"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
              />
            </div>

            {!loading && filteredUsers.length === 0 && (
              <div className="admin-empty">No matching users.</div>
            )}

            {filteredUsers.map(u => (
              <div key={u.profile_id} className="admin-card admin-user-row">
                <div>
                  <strong>{u.first_name} {u.last_name}</strong>
                  {u.role === 'admin' && <span className="admin-tag-pill">Admin</span>}
                  {u.id_verified && <span className="admin-tag-pill admin-tag-verified">ID Verified</span>}
                  {u.bank_verified && <span className="admin-tag-pill admin-tag-verified">Bank Verified</span>}
                  {!u.bank_verified && u.bank_statement_path && <span className="admin-tag-pill admin-tag-pending">Bank: Pending</span>}
                  <div style={{ fontSize: '13px', color: 'var(--kadoo-muted)' }}>
                    {u.email} · {u.role} · <span className={`admin-status-label status-${u.account_status}`}>{u.account_status}</span>
                  </div>
                  {(() => {
                    const fin = financialSummaries.find(f => f.profile_id === u.profile_id);
                    if (!fin || (Number(fin.total_paid_as_poster) === 0 && Number(fin.total_earned_as_tasker) === 0)) return null;
                    return (
                      <div style={{ fontSize: '12px', color: 'var(--kadoo-muted)', marginTop: '2px' }}>
                        {Number(fin.total_paid_as_poster) > 0 && <>Paid: R{Number(fin.total_paid_as_poster).toFixed(2)} </>}
                        {Number(fin.total_earned_as_tasker) > 0 && <>· Earned: R{Number(fin.total_earned_as_tasker).toFixed(2)}</>}
                      </div>
                    );
                  })()}
                </div>
                <div className="d-flex gap-2 flex-wrap">
                  {u.bank_statement_path && (
                    <button className="btn btn-outline-secondary btn-sm" onClick={() => viewBankStatement(u.bank_statement_path)}>
                      View Statement
                    </button>
                  )}
                  {u.bank_statement_path && !u.bank_verified && (
                    <button className="btn btn-success btn-sm" disabled={busyId === u.profile_id} onClick={() => verifyBankDetails(u.profile_id)}>
                      Verify Bank
                    </button>
                  )}
                  {u.account_status !== 'active' && (
                    <button className="btn btn-outline-secondary btn-sm" disabled={busyId === u.profile_id} onClick={() => setAccountStatus(u.profile_id, 'active')}>
                      Reactivate
                    </button>
                  )}
                  {u.account_status !== 'suspended' && (
                    <button className="btn btn-outline-secondary btn-sm" disabled={busyId === u.profile_id} onClick={() => setAccountStatus(u.profile_id, 'suspended')}>
                      Suspend
                    </button>
                  )}
                  {u.account_status !== 'banned' && (
                    <button className="btn btn-outline-danger btn-sm" disabled={busyId === u.profile_id} onClick={() => setAccountStatus(u.profile_id, 'banned')}>
                      Ban
                    </button>
                  )}
                  <button className="btn btn-outline-secondary btn-sm" disabled={busyId === u.profile_id} onClick={() => toggleAdmin(u)}>
                    {u.role === 'admin' ? 'Remove Admin' : 'Make Admin'}
                  </button>
                </div>
              </div>
            ))}
          </>
        )}

        {/* ───────── Tasker Verification ───────── */}
        {section === 'verification' && (
          <>
            <h4>Identity Verification</h4>
            <p className="subtitle">
              {loading ? 'Loading…' : `${pendingVerifications.length} pending submission${pendingVerifications.length === 1 ? '' : 's'}`}
              {' '}— everything here is a manual check, nothing is auto-matched.
            </p>
            {!loading && pendingVerifications.length === 0 && (
              <div className="admin-empty">Nothing pending right now.</div>
            )}
            {pendingVerifications.map(v => (
              <div key={v.verification_id} className="admin-card">
                <div className="d-flex justify-content-between align-items-start">
                  <div>
                    <strong>{v.profile?.first_name} {v.profile?.last_name}</strong>
                    <div style={{ fontSize: '13px', color: 'var(--kadoo-muted)' }}>
                      {v.profile?.email} · {v.profile?.role} · {v.id_document_type === 'smart_id' ? 'Smart ID' : "Driver's Licence"}
                    </div>
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--kadoo-muted)' }}>
                    {new Date(v.created_at).toLocaleDateString()}
                  </div>
                </div>

                <div className="d-flex gap-2 flex-wrap mt-2">
                  <button className="btn btn-outline-secondary btn-sm" onClick={() => viewIdentityDoc(v.id_front_path)}>ID Front</button>
                  <button className="btn btn-outline-secondary btn-sm" onClick={() => viewIdentityDoc(v.id_back_path)}>ID Back</button>
                  <button className="btn btn-outline-secondary btn-sm" onClick={() => viewIdentityDoc(v.proof_of_residence_path)}>Proof of Residence</button>
                  <button className="btn btn-outline-secondary btn-sm" onClick={() => viewIdentityDoc(v.liveness_screenshot_path)}>Liveness Photo</button>
                </div>

                <div className="d-flex gap-2 mt-3">
                  <button className="btn btn-success btn-sm" disabled={busyId === v.verification_id} onClick={() => approveIdentity(v.verification_id)}>
                    Approve
                  </button>
                  <button
                    className="btn btn-outline-danger btn-sm"
                    onClick={() => setRejectingVerificationId(rejectingVerificationId === v.verification_id ? null : v.verification_id)}
                  >
                    Reject
                  </button>
                </div>

                {rejectingVerificationId === v.verification_id && (
                  <div className="mt-2">
                    <select
                      className="form-select mb-2"
                      value={selectedReason}
                      onChange={(e) => setSelectedReason(e.target.value)}
                    >
                      {REJECTION_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
                      <option value="Other">Other (write below)</option>
                    </select>
                    {selectedReason === 'Other' && (
                      <textarea
                        className="form-control mb-2"
                        rows={2}
                        placeholder="Reason shown to the user"
                        value={customReason}
                        onChange={(e) => setCustomReason(e.target.value)}
                      />
                    )}
                    <button className="btn btn-danger btn-sm" disabled={busyId === v.verification_id} onClick={() => rejectIdentity(v.verification_id)}>
                      Confirm Rejection
                    </button>
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {/* ───────── Payouts ───────── */}
        {section === 'payouts' && (
          <>
            <h4>Payout Queue</h4>
            <p className="subtitle">
              {pendingPayouts.length} pending request{pendingPayouts.length === 1 ? '' : 's'} — R{totalPending.toFixed(2)} owed in total.
              Pay each out via EFT to the bank details shown, then mark it paid here.
            </p>

            {loading && <p className="subtitle">Loading…</p>}
            {!loading && pendingPayouts.length === 0 && (
              <div className="admin-empty">Nothing pending right now.</div>
            )}

            {pendingPayouts.map(r => (
              <div key={r.request_id} className="admin-card">
                <div className="d-flex justify-content-between align-items-start">
                  <div>
                    <strong>{r.tasker.first_name} {r.tasker.last_name}</strong>
                    <div style={{ fontSize: '12px', color: 'var(--kadoo-muted)' }}>{r.tasker.email}</div>
                    <div style={{ fontSize: '13px', marginTop: '6px' }}>
                      {r.tasker.bank_name && r.tasker.account_number ? (
                        <>
                          {r.tasker.bank_name} · {r.tasker.account_holder_name} · {r.tasker.account_number} · Branch {r.tasker.branch_code} · {r.tasker.account_type}
                          {!r.tasker.bank_verified && (
                            <div className="text-danger" style={{ marginTop: '4px' }}>
                              ⚠ Bank details not yet verified — check the statement in Users before paying.
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-danger">No bank details on file — contact the tasker before paying.</span>
                      )}
                    </div>
                  </div>
                  <div className="text-end">
                    <div style={{ fontWeight: 700, fontSize: '18px' }}>R{Number(r.amount).toFixed(2)}</div>
                    <div style={{ fontSize: '12px', color: 'var(--kadoo-muted)' }}>{new Date(r.requested_at).toLocaleDateString()}</div>
                  </div>
                </div>

                <div className="d-flex gap-2 mt-3">
                  <button className="btn btn-success btn-sm" disabled={busyId === r.request_id} onClick={() => markPayoutPaid(r.request_id)}>
                    Mark Paid
                  </button>
                  <button className="btn btn-outline-danger btn-sm" onClick={() => setRejectingPayoutId(rejectingPayoutId === r.request_id ? null : r.request_id)}>
                    Reject
                  </button>
                </div>

                {rejectingPayoutId === r.request_id && (
                  <div className="mt-2">
                    <textarea
                      className="form-control mb-2"
                      rows={2}
                      placeholder="Reason for rejecting (shown to the tasker)"
                      value={rejectNote}
                      onChange={(e) => setRejectNote(e.target.value)}
                    />
                    <button className="btn btn-danger btn-sm" disabled={busyId === r.request_id} onClick={() => rejectPayout(r.request_id)}>
                      Confirm Rejection
                    </button>
                  </div>
                )}
              </div>
            ))}

            <div className="admin-card mt-4">
              <div className="section-title mb-2">Recent History</div>
              {payoutHistory.length === 0 && <p className="subtitle">Nothing processed yet.</p>}
              {payoutHistory.map(r => (
                <div key={r.request_id} className="d-flex justify-content-between border-bottom py-2" style={{ fontSize: '13px' }}>
                  <span>
                    {r.tasker.first_name} {r.tasker.last_name} — R{Number(r.amount).toFixed(2)}
                    {r.admin_note ? ` (${r.admin_note})` : ''}
                  </span>
                  <span className={`badge ${r.status === 'paid' ? 'bg-success' : 'bg-danger'}`}>{r.status}</span>
                </div>
              ))}
            </div>
          </>
        )}

        {/* ───────── Badge Requests ───────── */}
        {section === 'badges' && (
          <>
            <h4>Badge Requests</h4>
            <p className="subtitle">
              The verified badge is a paid, time-limited perk — separate from ID/document
              verification, which stays free. Only already-verified taskers can request it.
            </p>

            <div className="admin-card mb-4">
              <div className="section-title mb-2">Monthly Price</div>
              <div className="d-flex gap-2 align-items-center">
                <span>R</span>
                <input
                  type="text"
                  className="form-control"
                  style={{ maxWidth: '120px' }}
                  value={badgePrice}
                  onChange={(e) => setBadgePrice(e.target.value)}
                />
                <button className="btn btn-outline-secondary btn-sm" disabled={savingPrice} onClick={saveBadgePrice}>
                  {savingPrice ? 'Saving…' : 'Save'}
                </button>
                <span style={{ fontSize: '12px', color: 'var(--kadoo-muted)' }}>per month, charged in whole-month multiples</span>
              </div>
            </div>

            {pendingBadges.length === 0 && (
              <div className="admin-empty">No pending badge requests.</div>
            )}
            {pendingBadges.map(b => (
              <div key={b.subscription_id} className="admin-card d-flex justify-content-between align-items-center">
                <div>
                  <strong>{b.profile?.first_name} {b.profile?.last_name}</strong>
                  <div style={{ fontSize: '13px', color: 'var(--kadoo-muted)' }}>
                    {b.profile?.email} · {b.months} month{b.months === 1 ? '' : 's'} · R{Number(b.amount).toFixed(2)}
                  </div>
                </div>
                <button className="btn btn-success btn-sm" disabled={busyId === b.subscription_id} onClick={() => activateBadge(b.subscription_id)}>
                  Confirm Payment &amp; Activate
                </button>
              </div>
            ))}
          </>
        )}

        {/* ───────────── Transactions ───────────── */}
        {section === 'transactions' && (
          <>
            <h4>Transactions</h4>
            <p className="subtitle">Every payment on the platform — no blind spots.</p>

            {revenueSummary && (
              <div className="admin-revenue-cards mb-4">
                <div className="admin-revenue-card">
                  <span className="admin-revenue-label">Total Volume</span>
                  <span className="admin-revenue-value">R{Number(revenueSummary.total_volume).toFixed(2)}</span>
                </div>
                <div className="admin-revenue-card">
                  <span className="admin-revenue-label">Platform Revenue</span>
                  <span className="admin-revenue-value">R{Number(revenueSummary.total_commission_earned).toFixed(2)}</span>
                </div>
                <div className="admin-revenue-card">
                  <span className="admin-revenue-label">Paid to Taskers</span>
                  <span className="admin-revenue-value">R{Number(revenueSummary.total_paid_to_taskers).toFixed(2)}</span>
                </div>
                <div className="admin-revenue-card">
                  <span className="admin-revenue-label">Completed Transactions</span>
                  <span className="admin-revenue-value">{revenueSummary.completed_transaction_count}</span>
                </div>
              </div>
            )}

            <div className="admin-card mb-3">
              <div className="section-title mb-2">Platform Settings</div>
              <div className="d-flex gap-4 flex-wrap">
                <div className="d-flex gap-2 align-items-center">
                  <span style={{ fontSize: '13px' }}>Commission rate</span>
                  <input type="text" className="form-control" style={{ maxWidth: '90px' }}
                    value={commissionRate} onChange={(e) => setCommissionRate(e.target.value)} />
                  <button className="btn btn-outline-secondary btn-sm" disabled={savingCommission} onClick={saveCommissionRate}>
                    {savingCommission ? 'Saving…' : 'Save'}
                  </button>
                  <span style={{ fontSize: '11px', color: 'var(--kadoo-muted)' }}>e.g. 0.15 = 15%</span>
                </div>
                <div className="d-flex gap-2 align-items-center">
                  <span style={{ fontSize: '13px' }}>Auto-release after</span>
                  <input type="text" className="form-control" style={{ maxWidth: '80px' }}
                    value={autoReleaseHours} onChange={(e) => setAutoReleaseHours(e.target.value)} />
                  <span style={{ fontSize: '13px' }}>hours</span>
                  <button className="btn btn-outline-secondary btn-sm" disabled={savingGracePeriod} onClick={saveGracePeriod}>
                    {savingGracePeriod ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>
              <div className="mt-3">
                <button className="btn btn-outline-secondary btn-sm" disabled={processingAutoRelease} onClick={processAutoReleaseNow}>
                  {processingAutoRelease ? 'Processing…' : 'Process Overdue Auto-Releases Now'}
                </button>
                <span style={{ fontSize: '11px', color: 'var(--kadoo-muted)', marginLeft: '8px' }}>
                  Runs automatically hourly if pg_cron is enabled on this project — use this if it isn't, or to check right now.
                </span>
              </div>
            </div>

            <div className="admin-search-box">
              <IconSearch size={16} strokeWidth={2} />
              <input
                type="text"
                placeholder="Search by chore, poster, or tasker…"
                value={transactionSearch}
                onChange={(e) => setTransactionSearch(e.target.value)}
              />
            </div>

            {filteredTransactions.length === 0 && (
              <div className="admin-empty">No transactions yet.</div>
            )}
            {filteredTransactions.map(t => (
              <div key={t.payment_id} className="admin-card">
                <div className="d-flex justify-content-between align-items-start">
                  <div>
                    <strong>{t.chore?.title || 'Untitled chore'}</strong>
                    <div style={{ fontSize: '12px', color: 'var(--kadoo-muted)' }}>
                      {t.chore?.poster?.first_name} {t.chore?.poster?.last_name} → {t.chore?.tasker?.first_name} {t.chore?.tasker?.last_name}
                      {' '}· {t.gateway} · {new Date(t.created_at).toLocaleString()}
                    </div>
                  </div>
                  <span className={`badge ${t.status === 'complete' ? 'bg-success' : t.status === 'failed' ? 'bg-danger' : 'bg-secondary'}`}>
                    {t.status}
                  </span>
                </div>
                <div className="fee-breakdown-box mt-2">
                  <div><span>Job amount</span><span>R{Number(t.amount_gross).toFixed(2)}</span></div>
                  <div><span>Platform fee</span><span>R{t.commission_amt != null ? Number(t.commission_amt).toFixed(2) : '—'}</span></div>
                  <div className="fee-breakdown-total"><span>Tasker payout</span><span>{t.payout_amount != null ? `R${Number(t.payout_amount).toFixed(2)}` : '—'}</span></div>
                </div>
              </div>
            ))}
          </>
        )}
      </main>
    </div>
  );
};