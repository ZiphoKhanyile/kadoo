import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../utils/supabaseClient';
import { useAuth } from '../components/AuthContext';
import { Navbar } from '../components/Navbar';
import '../styles/chorefeed.css';

const MINIMUM_WITHDRAWAL = 200;

const STATUS_BADGE = {
  pending: 'bg-warning text-dark',
  paid: 'bg-success',
  rejected: 'bg-danger',
};

/**
 * Wallet — tasker-facing balance + withdrawal requests.
 *
 * Earnings land here automatically when a poster confirms a chore
 * (see confirm_completion() in SCHEMA.sql). A tasker draws down their
 * balance by requesting a withdrawal; an admin pays it out via EFT and
 * marks it paid in the Admin payout queue (Payouts section, Admin.jsx).
 */
export const Wallet = () => {
  const { user, refreshUser } = useAuth();

  const [ledger, setLedger] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  const [amount, setAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState({ show: false, msg: '', type: 'info' });

  const showToast = (msg, type = 'info') => {
    setToast({ show: true, msg, type });
    setTimeout(() => setToast({ show: false, msg: '', type: 'info' }), 3500);
  };

  const loadWallet = useCallback(async () => {
    setLoading(true);
    try {
      const [{ data: ledgerRows }, { data: requestRows }] = await Promise.all([
        supabase
          .from('wallet_ledger')
          .select('ledger_id, type, amount, note, created_at')
          .eq('profile_id', user.profile_id)
          .order('created_at', { ascending: false })
          .limit(50),
        supabase
          .from('withdrawal_requests')
          .select('request_id, amount, status, admin_note, requested_at, processed_at')
          .eq('tasker_id', user.profile_id)
          .order('requested_at', { ascending: false }),
      ]);
      setLedger(ledgerRows || []);
      setRequests(requestRows || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => { if (user) loadWallet(); }, [user, loadWallet]);

  const bankDetailsComplete = !!(user?.bank_name && user?.account_holder_name && user?.account_number && user?.branch_code);

  const requestWithdrawal = async () => {
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) { showToast('Enter a valid amount.', 'error'); return; }
    if (amt < MINIMUM_WITHDRAWAL) { showToast(`Minimum withdrawal is R${MINIMUM_WITHDRAWAL}.`, 'error'); return; }
    if (amt > (user.wallet_balance || 0)) { showToast('Amount exceeds your available balance.', 'error'); return; }
    if (!user?.id_verified) { showToast('Complete identity verification in Settings before requesting a withdrawal.', 'error'); return; }
    if (!bankDetailsComplete) { showToast('Add your banking details in Settings before requesting a withdrawal.', 'error'); return; }

    setSubmitting(true);
    try {
      const { error: err } = await supabase.rpc('request_withdrawal', { p_amount: amt });
      if (err) throw err;
      showToast('Withdrawal requested — an admin will process it shortly.', 'success');
      setAmount('');
      await refreshUser();
      loadWallet();
    } catch (err) {
      showToast(err.message || 'Failed to request withdrawal.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelRequest = async (requestId) => {
    try {
      const { error: err } = await supabase.rpc('cancel_withdrawal', { p_request_id: requestId });
      if (err) throw err;
      showToast('Withdrawal request cancelled.', 'success');
      await refreshUser();
      loadWallet();
    } catch (err) {
      showToast(err.message || 'Failed to cancel request.', 'error');
    }
  };

  if (!user) return null;

  return (
    <div className="chorefeed-page-wrap pb-5">
      <Navbar />

      {toast.show && (
        <div className={`toast show ${toast.type}`} style={{ position: 'fixed', top: '80px', right: '20px', zIndex: 1050 }}>
          {toast.msg}
        </div>
      )}

      <div className="main-card">
        <h4 className="mb-4">Wallet</h4>

        {/* Balance */}
        <div className="step-card d-flex justify-content-between align-items-center">
          <div>
            <div style={{ fontSize: '13px', color: '#9ca3af' }}>Available balance</div>
            <div style={{ fontSize: '32px', fontWeight: 700 }}>R{(user.wallet_balance || 0).toFixed(2)}</div>
          </div>
        </div>

        {/* Payout details */}
        <div className="step-card">
          <div className="section-title">Payout Details</div>
          {bankDetailsComplete ? (
            <>
              <p className="text-muted" style={{ fontSize: '13px', marginBottom: '4px' }}>
                {user.bank_name} · {user.account_holder_name} · •••• {user.account_number.slice(-4)}
              </p>
              <p className="text-muted" style={{ fontSize: '12px', marginBottom: '10px' }}>
                {user.bank_verified
                  ? '✓ Verified with your bank statement.'
                  : user.bank_statement_path
                    ? 'Statement uploaded — awaiting admin review.'
                    : 'Upload a bank statement in Settings to get verified.'}
              </p>
            </>
          ) : (
            <p className="text-muted" style={{ fontSize: '13px' }}>
              Add your bank details before requesting a withdrawal.
            </p>
          )}
          <Link to="/settings" className="btn btn-outline-dark btn-sm">
            {bankDetailsComplete ? 'Edit in Settings' : 'Add Bank Details in Settings'}
          </Link>
        </div>

        {/* Request withdrawal */}
        <div className="step-card">
          <div className="section-title">Request a Withdrawal</div>
          <p className="text-muted" style={{ fontSize: '12px' }}>Minimum R{MINIMUM_WITHDRAWAL}.</p>
          <div className="d-flex gap-2">
            <input
              type="text"
              className="form-control"
              style={{ maxWidth: '160px' }}
              placeholder="Amount (R)"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <button className="btn btn-success btn-sm" disabled={submitting} onClick={requestWithdrawal}>
              {submitting ? 'Requesting…' : 'Request Withdrawal'}
            </button>
          </div>
        </div>

        {/* Withdrawal history */}
        <div className="step-card">
          <div className="section-title">Withdrawal Requests</div>
          {loading && <p className="text-muted">Loading…</p>}
          {!loading && requests.length === 0 && <p className="text-muted">No withdrawal requests yet.</p>}
          {requests.map(r => (
            <div key={r.request_id} className="d-flex justify-content-between align-items-center border-bottom py-2">
              <div>
                <span className={`badge ${STATUS_BADGE[r.status]}`}>{r.status}</span>{' '}
                <strong>R{r.amount.toFixed(2)}</strong>
                <div style={{ fontSize: '12px', color: '#9ca3af' }}>
                  Requested {new Date(r.requested_at).toLocaleDateString()}
                  {r.admin_note ? ` — ${r.admin_note}` : ''}
                </div>
              </div>
              {r.status === 'pending' && (
                <button className="btn btn-outline-danger btn-sm" onClick={() => cancelRequest(r.request_id)}>
                  Cancel
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Ledger */}
        <div className="step-card">
          <div className="section-title">Activity</div>
          {ledger.map(l => (
            <div key={l.ledger_id} className="d-flex justify-content-between border-bottom py-1" style={{ fontSize: '13px' }}>
              <span>{l.note}</span>
              <span style={{ fontWeight: 600, color: l.amount >= 0 ? '#16a34a' : '#dc2626' }}>
                {l.amount >= 0 ? '+' : ''}R{l.amount.toFixed(2)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};