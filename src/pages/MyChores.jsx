import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../utils/supabaseClient';
import { useAuth } from '../components/AuthContext';
import { Navbar } from '../components/Navbar';
import '../styles/mychores.css';

const STATUS_CLASS = {
  open: 'available',
  offer_accepted: 'pending',
  in_progress: 'confirmed',
  awaiting_confirmation: 'pending',
  completed: 'completed',
  cancelled: 'cancelled',
  disputed: 'cancelled',
};

const STATUS_LABEL = {
  open: 'Open',
  offer_accepted: 'Awaiting Payment',
  in_progress: 'In Progress',
  awaiting_confirmation: 'Awaiting Confirmation',
  completed: 'Completed',
  cancelled: 'Cancelled',
  disputed: 'Disputed',
};

/**
 * MyChores — replaces UniMarket's Activity.jsx (buyer/seller order history).
 *
 * Two tabs: chores you posted, and chores you're doing as a tasker. Every
 * row links into ChoreDetail.jsx, which is where all the actual lifecycle
 * actions (accept, pay, mark done, confirm, dispute) live — this page is
 * a browse/find surface only, same division of responsibility as ChoreFeed.
 */
export const MyChores = () => {
  const { user } = useAuth();
  const canPost = user?.role === 'poster' || user?.role === 'both';
  const canTask = user?.role === 'tasker' || user?.role === 'both';
  const [tab, setTab] = useState(canPost ? 'posted' : 'accepted'); // 'posted' | 'accepted'
  const [posted, setPosted] = useState([]);
  const [accepted, setAccepted] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    const load = async () => {
      setLoading(true);
      try {
        const [{ data: postedRows }, { data: acceptedRows }] = await Promise.all([
          canPost
            ? supabase
                .from('chores')
                .select(`
                  chore_id, title, budget, agreed_amount, status, created_at, is_hidden,
                  tasker:tasker_id ( first_name, last_name )
                `)
                .eq('poster_id', user.profile_id)
                .order('created_at', { ascending: false })
            : Promise.resolve({ data: [] }),
          canTask
            ? supabase
                .from('chores')
                .select(`
                  chore_id, title, budget, agreed_amount, status, created_at,
                  poster:poster_id ( first_name, last_name )
                `)
                .eq('tasker_id', user.profile_id)
                .order('created_at', { ascending: false })
            : Promise.resolve({ data: [] }),
        ]);
        setPosted(postedRows || []);
        setAccepted(acceptedRows || []);
      } catch (err) {
        console.error('Error loading MyChores:', err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [user, canPost, canTask]);

  // Which posted chores have an offer the poster hasn't looked at yet —
  // backed by the same notifications table the chat bell uses (see
  // kado_offer_notifications.sql), just filtered to type='offer'.
  const [unreadOfferChoreIds, setUnreadOfferChoreIds] = useState(new Set());
  useEffect(() => {
    if (!user || !canPost) return;
    let cancelled = false;
    supabase
      .from('notifications')
      .select('chore_id')
      .eq('profile_id', user.profile_id)
      .eq('type', 'offer')
      .eq('is_read', false)
      .then(({ data }) => {
        if (!cancelled) setUnreadOfferChoreIds(new Set((data || []).map(n => n.chore_id)));
      });
    return () => { cancelled = true; };
  }, [user, canPost, posted]);

  const stats = useMemo(() => {
    const activePosted = posted.filter(c => !['completed', 'cancelled'].includes(c.status)).length;
    const activeAccepted = accepted.filter(c => !['completed', 'cancelled'].includes(c.status)).length;
    const completedCount = posted.filter(c => c.status === 'completed').length
      + accepted.filter(c => c.status === 'completed').length;
    return { activePosted, activeAccepted, completedCount };
  }, [posted, accepted]);

  const rows = tab === 'posted' ? posted : accepted;

  return (
    <div>
      <Navbar />

      {/* Hero */}
      <div className="page-hero">
        <div className="container hero-inner">
          <div>
            <h4>My Chores</h4>
            <p>Everything you've posted or taken on, in one place</p>
          </div>
          <div className="hero-stats">
            {canPost && (
              <div className="stat-pill">
                <span className="stat-num">{stats.activePosted}</span>
                <span className="stat-lbl">Active Posted</span>
              </div>
            )}
            {canTask && (
              <div className="stat-pill">
                <span className="stat-num">{stats.activeAccepted}</span>
                <span className="stat-lbl">Active Accepted</span>
              </div>
            )}
            <div className="stat-pill">
              <span className="stat-num">{stats.completedCount}</span>
              <span className="stat-lbl">Completed</span>
            </div>
          </div>
        </div>
      </div>

      <div className="container">
        {/* Tabs — only shown when the account can do both, otherwise there's
            only one meaningful tab and it's just noise. */}
        {canPost && canTask && (
          <div className="tab-row">
            <button className={`tab-btn${tab === 'posted' ? ' active' : ''}`} onClick={() => setTab('posted')}>
              Posted <span className="badge-count">{posted.length}</span>
            </button>
            <button className={`tab-btn${tab === 'accepted' ? ' active' : ''}`} onClick={() => setTab('accepted')}>
              Accepted <span className="badge-count">{accepted.length}</span>
            </button>
          </div>
        )}

        <div className="card-box">
          <div className="card-header-bar">
            <span>{tab === 'posted' ? 'Chores I Posted' : 'Chores I Accepted'}</span>
            <span className="header-sub">{loading ? 'Loading…' : `${rows.length} chore${rows.length === 1 ? '' : 's'}`}</span>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Status</th>
                  <th>Amount</th>
                  <th>{tab === 'posted' ? 'Tasker' : 'Poster'}</th>
                  <th>Posted</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', color: '#6A6A6A', padding: '32px 16px' }}>
                      {tab === 'posted'
                        ? <>Nothing posted yet. <Link to="/post">Post a chore</Link> to get started.</>
                        : <>No accepted chores yet. <Link to="/">Browse the feed</Link> to find one.</>}
                    </td>
                  </tr>
                )}
                {rows.map((chore) => {
                  const counterpart = tab === 'posted' ? chore.tasker : chore.poster;
                  return (
                    <tr key={chore.chore_id}>
                      <td>
                        <span className="prod-name">{chore.title}</span>
                        {tab === 'posted' && unreadOfferChoreIds.has(chore.chore_id) && (
                          <span className="unread-offer-pill">● New offer</span>
                        )}
                        {tab === 'posted' && chore.is_hidden && chore.status === 'open' && (
                          <span style={{ fontSize: '11px', color: '#F59E0B' }}>Pending approval</span>
                        )}
                      </td>
                      <td>
                        <span className={`badge-status ${STATUS_CLASS[chore.status] || ''}`}>
                          {STATUS_LABEL[chore.status] || chore.status}
                        </span>
                      </td>
                      <td>R{Number(chore.agreed_amount || chore.budget).toFixed(2)}</td>
                      <td>{counterpart ? `${counterpart.first_name} ${counterpart.last_name}` : '—'}</td>
                      <td>{new Date(chore.created_at).toLocaleDateString()}</td>
                      <td>
                        <Link to={`/chore/${chore.chore_id}`} className="btn btn-outline-dark btn-sm">View</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};