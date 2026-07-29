import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { supabase } from '../utils/supabaseClient';
import { useAuth } from '../components/AuthContext';
import { Navbar } from '../components/Navbar';
import { ChatPanel } from '../components/ChatPanel';
import { RatingModal } from '../components/RatingModal';
import { startPaystackPayment } from '../utils/paystack';
import '../styles/chorefeed.css';

const uniqueFileSuffix = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * ChoreDetail — the accept/pay/complete lifecycle hub for a single chore.
 *
 * This page has no UniMarket equivalent — buy-it-now marketplaces don't
 * need an offer/accept/pay/confirm loop. Every state transition here calls
 * one of the SQL RPC functions in SCHEMA.sql (accept_offer, mark_chore_done,
 * confirm_completion, raise_dispute) rather than updating `chores` directly,
 * since those functions are the only things allowed to change status
 * (see the narrowed chores_update_open_by_poster RLS policy).
 */
export const ChoreDetail = () => {
  const { choreId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [chore, setChore] = useState(null);
  const [offers, setOffers] = useState([]);
  const [myOffer, setMyOffer] = useState(null);
  const [payment, setPayment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [offerAmount, setOfferAmount] = useState('');
  const [offerMessage, setOfferMessage] = useState('');
  const [submittingOffer, setSubmittingOffer] = useState(false);

  const [disputeReason, setDisputeReason] = useState('');
  const [showDisputeForm, setShowDisputeForm] = useState(false);

  const [showChat, setShowChat] = useState(false);
  const [showRatingModal, setShowRatingModal] = useState(false);
  const [myRatingDone, setMyRatingDone] = useState(false);

  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState({ show: false, msg: '', type: 'info' });

  /* ─── Completion photo evidence ─── */
  const [completionPhotos, setCompletionPhotos] = useState([]); // existing uploaded rows
  const [newPhotoFiles, setNewPhotoFiles] = useState([]);       // files picked, not yet uploaded
  const [uploadingPhotos, setUploadingPhotos] = useState(false);

  /* ─── Fee transparency + auto-release grace period ─── */
  const [commissionRate, setCommissionRate] = useState(0.15);
  const [autoReleaseHours, setAutoReleaseHours] = useState(72);

  useEffect(() => {
    supabase.from('admin_settings').select('key, value').in('key', ['commission_rate', 'auto_release_hours'])
      .then(({ data }) => {
        if (!data) return;
        const rate = data.find(r => r.key === 'commission_rate');
        const hours = data.find(r => r.key === 'auto_release_hours');
        if (rate) setCommissionRate(parseFloat(rate.value));
        if (hours) setAutoReleaseHours(parseFloat(hours.value));
      });
  }, []);

  const loadCompletionPhotos = useCallback(async () => {
    const { data } = await supabase
      .from('chore_completion_photos')
      .select('photo_id, storage_path')
      .eq('chore_id', choreId)
      .order('created_at', { ascending: true });
    setCompletionPhotos(data || []);
  }, [choreId]);

  useEffect(() => { loadCompletionPhotos(); }, [loadCompletionPhotos]);

  const uploadCompletionPhotos = async () => {
    if (newPhotoFiles.length === 0) return;
    setUploadingPhotos(true);
    try {
      for (const file of newPhotoFiles) {
        const ext = file.name.split('.').pop();
        const path = `${choreId}/${uniqueFileSuffix()}.${ext}`;
        const { error: uploadErr } = await supabase.storage
          .from('completion-photos')
          .upload(path, file, { contentType: file.type });
        if (uploadErr) throw uploadErr;

        const { error: insertErr } = await supabase.from('chore_completion_photos').insert({
          chore_id: choreId,
          storage_path: path,
          uploaded_by: user.profile_id,
        });
        if (insertErr) throw insertErr;
      }
      setNewPhotoFiles([]);
      await loadCompletionPhotos();
      showToast('Photos uploaded.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to upload photos.', 'error');
    } finally {
      setUploadingPhotos(false);
    }
  };

  const publicPhotoUrl = (path) =>
    supabase.storage.from('completion-photos').getPublicUrl(path).data.publicUrl;

  const showToast = (msg, type = 'info') => {
    setToast({ show: true, msg, type });
    setTimeout(() => setToast({ show: false, msg: '', type: 'info' }), 3500);
  };

  const isPoster = chore && user && chore.poster_id === user.profile_id;
  const isTasker = chore && user && chore.tasker_id === user.profile_id;

  // ── Load everything for this chore ──────────────────────
  const loadChore = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data: choreData, error: choreErr } = await supabase
        .from('chores')
        .select(`
          chore_id, title, description, budget, agreed_amount, status, payment_status, is_hidden,
          poster_id, tasker_id, created_at,
          chore_categories ( category_name ),
          poster:poster_id ( profile_id, first_name, last_name, avg_rating ),
          tasker:tasker_id ( profile_id, first_name, last_name, avg_rating ),
          chore_windows ( window_id, day_of_week, slot_time, suburb, address_note, is_booked, formatted_address, building_name, unit_number )
        `)
        .eq('chore_id', choreId)
        .single();

      if (choreErr || !choreData) {
        setError('Chore not found, or you don\'t have access to view it.');
        setLoading(false);
        return;
      }
      setChore(choreData);

      // Offers — only meaningful while still open
      if (choreData.status === 'open') {
        if (choreData.poster_id === user.profile_id) {
          const { data: offerRows } = await supabase
            .from('chore_offers')
            .select('offer_id, offer_amount, message, status, created_at, tasker:tasker_id ( profile_id, first_name, last_name, avg_rating, id_verified )')
            .eq('chore_id', choreId)
            .eq('status', 'pending')
            .order('offer_amount', { ascending: true });
          setOffers(offerRows || []);

          // Viewing this page IS "seeing" the offers — clear the unread
          // flag My Chores shows for this chore.
          supabase
            .from('notifications')
            .update({ is_read: true })
            .eq('chore_id', choreId)
            .eq('profile_id', user.profile_id)
            .eq('type', 'offer')
            .eq('is_read', false)
            .then(() => {});
        } else {
          const { data: mine } = await supabase
            .from('chore_offers')
            .select('offer_id, offer_amount, message, status')
            .eq('chore_id', choreId)
            .eq('tasker_id', user.profile_id)
            .maybeSingle();
          setMyOffer(mine || null);
        }
      }

      // Payment record, once one exists
      if (['offer_accepted', 'in_progress', 'awaiting_confirmation', 'completed', 'disputed'].includes(choreData.status)) {
        const { data: paymentRow } = await supabase
          .from('payments')
          .select('payment_id, status, amount_gross, payout_amount, payout_status')
          .eq('chore_id', choreId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        setPayment(paymentRow || null);
      }

      // Has the current user already rated the other party on this chore?
      if (choreData.status === 'completed') {
        const { data: existingRating } = await supabase
          .from('ratings')
          .select('rating_id')
          .eq('chore_id', choreId)
          .eq('reviewer_id', user.profile_id)
          .maybeSingle();
        setMyRatingDone(!!existingRating);
      }
    } catch (err) {
      console.error(err);
      setError('Something went wrong loading this chore.');
    } finally {
      setLoading(false);
    }
  }, [choreId, user]);

  useEffect(() => { if (user) loadChore(); }, [user, loadChore]);

  // ── Tasker: submit an offer ──────────────────────
  const submitOffer = async () => {
    if (!offerAmount || isNaN(parseFloat(offerAmount)) || parseFloat(offerAmount) <= 0) {
      showToast('Enter a valid offer amount.', 'error'); return;
    }
    if (!user?.id_verified) {
      showToast('Complete identity verification in Settings before making an offer.', 'error');
      return;
    }
    setSubmittingOffer(true);
    try {
      const { error: err } = await supabase.from('chore_offers').insert({
        chore_id: choreId,
        tasker_id: user.profile_id,
        offer_amount: parseFloat(offerAmount),
        message: offerMessage.trim() || null,
      });
      if (err) throw err;
      showToast('Offer submitted!', 'success');
      loadChore();
    } catch (err) {
      showToast(err.message || 'Failed to submit offer.', 'error');
    } finally {
      setSubmittingOffer(false);
    }
  };

  // ── Poster: accept an offer ──────────────────────
  const acceptOffer = async (offerId) => {
    setBusy(true);
    try {
      const { error: err } = await supabase.rpc('accept_offer', { p_offer_id: offerId });
      if (err) throw err;
      showToast('Offer accepted! Next: pay to confirm the chore.', 'success');
      loadChore();
    } catch (err) {
      showToast(err.message || 'Failed to accept offer.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ── Poster: pay via Paystack ──────────────────────
  const payNow = async () => {
    setBusy(true);
    try {
      await startPaystackPayment({
        choreId: chore.chore_id,
        posterEmail: user.email,
      });
      // startPaystackPayment redirects the browser to Paystack — nothing
      // more happens here. On return, chores.status flips to 'in_progress'
      // once the paystack-webhook Edge Function confirms the charge.
    } catch (err) {
      showToast(err.message || 'Failed to start payment.', 'error');
      setBusy(false);
    }
  };

  // ── Tasker: mark done ──────────────────────
  const markDone = async () => {
    if (completionPhotos.length === 0) {
      showToast('Upload at least one photo showing the completed job first.', 'error');
      return;
    }
    setBusy(true);
    try {
      const { error: err } = await supabase.rpc('mark_chore_done', { p_chore_id: choreId });
      if (err) throw err;
      showToast('Marked as done — waiting on the poster to confirm.', 'success');
      loadChore();
    } catch (err) {
      showToast(err.message || 'Failed to update chore.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ── Poster: confirm completion ──────────────────────
  const confirmCompletion = async () => {
    setBusy(true);
    try {
      const { error: err } = await supabase.rpc('confirm_completion', { p_chore_id: choreId });
      if (err) throw err;
      showToast('Chore confirmed complete! Payout recorded for the tasker.', 'success');
      loadChore();
    } catch (err) {
      showToast(err.message || 'Failed to confirm completion.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ── Either party: raise a dispute ──────────────────────
  const submitDispute = async () => {
    if (!disputeReason.trim()) { showToast('Please describe the issue.', 'error'); return; }
    setBusy(true);
    try {
      const { error: err } = await supabase.rpc('raise_dispute', {
        p_chore_id: choreId,
        p_reason: disputeReason.trim(),
      });
      if (err) throw err;
      showToast('Dispute raised. An admin will review it.', 'success');
      setShowDisputeForm(false);
      loadChore();
    } catch (err) {
      showToast(err.message || 'Failed to raise dispute.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="chorefeed-page-wrap">
        <Navbar />
        <div className="main-card"><p>Loading chore…</p></div>
      </div>
    );
  }

  if (error || !chore) {
    return (
      <div className="chorefeed-page-wrap">
        <Navbar />
        <div className="main-card">
          <p className="text-danger">{error}</p>
          <button className="btn btn-outline-secondary btn-sm" onClick={() => navigate('/')}>Back to feed</button>
        </div>
      </div>
    );
  }

  const counterpartId = isPoster ? chore.tasker_id : chore.poster_id;
  const counterpartName = isPoster
    ? (chore.tasker ? `${chore.tasker.first_name} ${chore.tasker.last_name}` : '')
    : (chore.poster ? `${chore.poster.first_name} ${chore.poster.last_name}` : '');

  return (
    <div className="chorefeed-page-wrap pb-5">
      <Navbar />

      {toast.show && (
        <div className={`toast show ${toast.type}`} style={{ position: 'fixed', top: '80px', right: '20px', zIndex: 1050 }}>
          {toast.msg}
        </div>
      )}

      <div className="main-card">
        {/* Pending approval — manual review only, no automated moderation.
            Only the poster sees this; RLS already scopes this whole page
            to poster/tasker anyway. */}
        {chore.is_hidden && isPoster && (
          <div className="alert alert-warning" style={{ fontSize: '14px' }}>
            This chore is pending admin approval and isn't visible on the public feed yet.
          </div>
        )}

        {/* Header */}
        <div className="d-flex justify-content-between align-items-start mb-3">
          <div>
            <h4 className="mb-1">{chore.title}</h4>
            <span className="badge bg-secondary">{chore.chore_categories?.category_name}</span>{' '}
            <span className="badge bg-dark">{chore.status.replace(/_/g, ' ')}</span>
          </div>
          <div className="text-end">
            <div style={{ fontSize: '13px', color: '#9ca3af' }}>
              {chore.agreed_amount ? 'Agreed amount' : 'Asking budget'}
            </div>
            <div style={{ fontSize: '22px', fontWeight: 700 }}>
              R{(chore.agreed_amount || chore.budget).toFixed(2)}
            </div>
          </div>
        </div>

        <p>{chore.description}</p>

        {/* Windows */}
        <div className="mb-4">
          <div className="section-title">When &amp; Where</div>
          {chore.chore_windows.map(w => {
            const revealFull = !['open'].includes(chore.status) && isTasker;
            return (
              <div key={w.window_id} className="d-flex flex-column gap-1 mb-2" style={{ fontSize: '14px' }}>
                <div className="d-flex gap-2">
                  <span>{w.day_of_week} @ {w.slot_time?.slice(0, 5)}</span>
                  <span>—</span>
                  <span>{revealFull ? (w.formatted_address || w.suburb) : w.suburb}</span>
                </div>
                {/* Building/unit/access instructions are intentionally not
                    shown here at all in the general case — only surfaced
                    to the accepted tasker once status has moved past
                    'open', same privacy rule as the address itself. */}
                {revealFull && (w.building_name || w.unit_number) && (
                  <span className="text-muted">
                    {[w.building_name, w.unit_number].filter(Boolean).join(', ')}
                  </span>
                )}
                {revealFull && w.address_note && (
                  <span className="text-muted">({w.address_note})</span>
                )}
              </div>
            );
          })}
        </div>

        {/* ───────────── STATUS: open — offers ───────────── */}
        {chore.status === 'open' && isPoster && (
          <div className="step-card">
            <div className="section-title">Offers ({offers.length})</div>
            {offers.length === 0 && <p className="text-muted">No offers yet.</p>}
            {offers.map(o => (
              <div key={o.offer_id} className="d-flex justify-content-between align-items-center border-bottom py-2">
                <div>
                  <strong>{o.tasker.first_name} {o.tasker.last_name}</strong>
                  {o.tasker.id_verified && <span className="badge bg-success ms-2">ID Verified</span>}
                  {o.tasker.avg_rating && <span className="ms-2 text-muted">★ {o.tasker.avg_rating}</span>}
                  <div style={{ fontSize: '13px', color: '#6b7280' }}>{o.message}</div>
                </div>
                <div className="text-end">
                  <div style={{ fontWeight: 700 }}>R{o.offer_amount.toFixed(2)}</div>
                  <button className="btn btn-success btn-sm mt-1" disabled={busy} onClick={() => acceptOffer(o.offer_id)}>
                    Accept
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {chore.status === 'open' && !isPoster && (
          <div className="step-card">
            <div className="section-title">
              {myOffer ? 'Your Offer' : 'Submit an Offer'}
            </div>
            {myOffer ? (
              <p>You offered <strong>R{myOffer.offer_amount.toFixed(2)}</strong> — status: {myOffer.status}</p>
            ) : (
              <>
                <input type="text" className="form-control mb-2" placeholder="Your price (R)"
                  value={offerAmount} onChange={(e) => setOfferAmount(e.target.value)} />
                <textarea className="form-control mb-2" rows={2} placeholder="Optional message to the poster"
                  value={offerMessage} onChange={(e) => setOfferMessage(e.target.value)} />
                <button className="btn btn-dark btn-sm" disabled={submittingOffer} onClick={submitOffer}>
                  {submittingOffer ? 'Submitting…' : 'Submit Offer'}
                </button>
              </>
            )}
          </div>
        )}

        {/* ───────────── STATUS: offer_accepted — pay ───────────── */}
        {chore.status === 'offer_accepted' && (
          <div className="step-card">
            <div className="section-title">Payment Required</div>
            {isPoster ? (
              <>
                <p>You accepted an offer of <strong>R{chore.agreed_amount.toFixed(2)}</strong> from {counterpartName}.
                   Pay now to confirm the chore and let the tasker start.</p>
                <div className="fee-breakdown-box">
                  <div><span>Job amount</span><span>R{chore.agreed_amount.toFixed(2)}</span></div>
                  <div><span>Kado platform fee ({(commissionRate * 100).toFixed(0)}%)</span><span>−R{(chore.agreed_amount * commissionRate).toFixed(2)}</span></div>
                  <div className="fee-breakdown-total"><span>Tasker receives</span><span>R{(chore.agreed_amount * (1 - commissionRate)).toFixed(2)}</span></div>
                </div>
                <button className="btn btn-success" disabled={busy} onClick={payNow}>
                  {busy ? 'Redirecting to Paystack…' : `Pay R${chore.agreed_amount.toFixed(2)} via Paystack`}
                </button>
              </>
            ) : (
              <p>Waiting on {counterpartName} to complete payment before you can start.</p>
            )}
          </div>
        )}

        {/* ───────────── STATUS: in_progress ───────────── */}
        {chore.status === 'in_progress' && (
          <div className="step-card">
            <div className="section-title">Chore In Progress</div>
            <p>Payment is held. {isTasker ? 'Upload a photo showing the finished job, then mark it done.' : `${counterpartName} is working on this.`}</p>

            {isTasker && (
              <>
                <div className="completion-photo-grid">
                  {completionPhotos.map(p => (
                    <img key={p.photo_id} src={publicPhotoUrl(p.storage_path)} alt="Completed job" className="completion-photo-thumb" />
                  ))}
                </div>

                {completionPhotos.length < 3 && (
                  <div className="d-flex gap-2 align-items-center flex-wrap mt-2 mb-2">
                    <input
                      type="file"
                      accept="image/jpeg,image/png"
                      multiple
                      className="form-control form-control-sm"
                      style={{ maxWidth: '260px' }}
                      onChange={(e) => setNewPhotoFiles(Array.from(e.target.files).slice(0, 3 - completionPhotos.length))}
                    />
                    <button className="btn btn-outline-secondary btn-sm" disabled={newPhotoFiles.length === 0 || uploadingPhotos} onClick={uploadCompletionPhotos}>
                      {uploadingPhotos ? 'Uploading…' : `Upload ${newPhotoFiles.length || ''} Photo${newPhotoFiles.length === 1 ? '' : 's'}`}
                    </button>
                  </div>
                )}

                <button className="btn btn-success btn-sm" disabled={busy || completionPhotos.length === 0} onClick={markDone}>
                  Mark Chore Done
                </button>
                {completionPhotos.length === 0 && (
                  <p className="text-muted mt-1" style={{ fontSize: '12px' }}>Upload at least 1 photo (up to 3) before you can mark this done.</p>
                )}
              </>
            )}
          </div>
        )}

        {/* ───────────── STATUS: awaiting_confirmation ───────────── */}
        {chore.status === 'awaiting_confirmation' && (
          <div className="step-card">
            <div className="section-title">Awaiting Your Confirmation</div>

            {completionPhotos.length > 0 && (
              <div className="completion-photo-grid mb-2">
                {completionPhotos.map(p => (
                  <img key={p.photo_id} src={publicPhotoUrl(p.storage_path)} alt="Completed job" className="completion-photo-thumb" />
                ))}
              </div>
            )}

            {isPoster ? (
              <>
                <p>{counterpartName} marked this chore as done. Confirm to release payment, or raise a dispute if something's wrong.</p>
                <div className="fee-breakdown-box">
                  <div><span>Job amount</span><span>R{chore.agreed_amount.toFixed(2)}</span></div>
                  <div><span>Kado platform fee ({(commissionRate * 100).toFixed(0)}%)</span><span>−R{(chore.agreed_amount * commissionRate).toFixed(2)}</span></div>
                  <div className="fee-breakdown-total"><span>Tasker receives</span><span>R{(chore.agreed_amount * (1 - commissionRate)).toFixed(2)}</span></div>
                </div>
                <p className="text-muted" style={{ fontSize: '12px' }}>
                  If you don't respond within {autoReleaseHours} hours of {counterpartName} marking this done, payment
                  releases to them automatically.
                </p>
                <div className="d-flex gap-2">
                  <button className="btn btn-success btn-sm" disabled={busy} onClick={confirmCompletion}>
                    Confirm &amp; Release Payment
                  </button>
                  <button className="btn btn-outline-danger btn-sm" onClick={() => setShowDisputeForm(!showDisputeForm)}>
                    Something's Wrong
                  </button>
                </div>
                {showDisputeForm && (
                  <div className="mt-3">
                    <textarea className="form-control mb-2" rows={2} placeholder="Describe the issue"
                      value={disputeReason} onChange={(e) => setDisputeReason(e.target.value)} />
                    <button className="btn btn-danger btn-sm" disabled={busy} onClick={submitDispute}>Raise Dispute</button>
                  </div>
                )}
              </>
            ) : (
              <p>
                Waiting on {counterpartName} to confirm the chore is done and release payment.
                If they don't respond within {autoReleaseHours} hours, it releases automatically.
              </p>
            )}
          </div>
        )}

        {/* ───────────── STATUS: completed ───────────── */}
        {chore.status === 'completed' && (
          <div className="step-card">
            <div className="section-title">Completed</div>
            {isTasker && payment && (
              <p>
                Payout credited: <strong>R{payment.payout_amount?.toFixed(2)}</strong> — it's now in your{' '}
                <Link to="/wallet">wallet</Link>, ready to request a withdrawal whenever you like.
              </p>
            )}
            {isPoster && <p>Chore confirmed complete. Payment released.</p>}
            {!myRatingDone && (
              <button className="btn btn-dark btn-sm mt-2" onClick={() => setShowRatingModal(true)}>
                Rate {counterpartName}
              </button>
            )}
          </div>
        )}

        {/* ───────────── STATUS: disputed ───────────── */}
        {chore.status === 'disputed' && (
          <div className="step-card">
            <div className="section-title">Dispute In Progress</div>
            <p>This chore is under review by an admin. Payment stays held until it's resolved.</p>
          </div>
        )}

        {/* Chat — available once a tasker is assigned */}
        {chore.tasker_id && (
          <button className="btn btn-outline-dark btn-sm mt-3" onClick={() => setShowChat(true)}>
            💬 Chat with {counterpartName}
          </button>
        )}
      </div>

      {showChat && (
        <ChatPanel
          choreId={chore.chore_id}
          choreLabel={chore.title}
          counterpartId={counterpartId}
          onClose={() => setShowChat(false)}
        />
      )}

      {showRatingModal && (
        <RatingModal
          choreId={chore.chore_id}
          reviewedUserId={counterpartId}
          reviewedName={counterpartName}
          onClose={() => { setShowRatingModal(false); loadChore(); }}
        />
      )}
    </div>
  );
};