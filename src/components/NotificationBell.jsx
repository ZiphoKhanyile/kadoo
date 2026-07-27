import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../utils/supabaseClient';
import { useAuth } from './AuthContext';
import { IconBell } from '@tabler/icons-react';

const TYPE_ICON = {
  chat_message: '💬',
  offer: '🤝',
  chore_approved: '✅',
  chore_rejected: '⛔',
  dispute: '⚠️',
  payout: '💸',
};

function timeAgo(ts) {
  const seconds = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * NotificationBell — lives in the navbar. Backed by the `notifications`
 * table (see kado_notifications.sql), which a database trigger writes to
 * whenever a chat message arrives for you — so this works even if you're
 * nowhere near that chore's chat panel when the message comes in.
 */
export const NotificationBell = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  const unreadCount = items.filter(n => !n.is_read).length;

  const load = useCallback(async () => {
    if (!user) return;
    const { data, error } = await supabase
      .from('notifications')
      .select('notification_id, chore_id, type, title, body, is_read, created_at')
      .eq('profile_id', user.profile_id)
      .order('created_at', { ascending: false })
      .limit(20);
    if (!error) setItems(data || []);
  }, [user]);

  useEffect(() => { load(); }, [load]);

  // Realtime: new notifications land the moment they're inserted, not
  // just on next page load/refresh.
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`notifications:${user.profile_id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `profile_id=eq.${user.profile_id}` },
        (payload) => setItems((prev) => [payload.new, ...prev].slice(0, 20))
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user]);

  // Close on outside click
  useEffect(() => {
    const handler = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const markRead = async (ids) => {
    if (ids.length === 0) return;
    setItems((prev) => prev.map(n => ids.includes(n.notification_id) ? { ...n, is_read: true } : n));
    await supabase.from('notifications').update({ is_read: true }).in('notification_id', ids);
  };

  const handleClickItem = async (n) => {
    if (!n.is_read) markRead([n.notification_id]);
    setOpen(false);
    if (n.chore_id) navigate(`/chore/${n.chore_id}`);
  };

  const markAllRead = () => {
    const unreadIds = items.filter(n => !n.is_read).map(n => n.notification_id);
    markRead(unreadIds);
  };

  if (!user) return null;

  return (
    <div className="notif-bell-wrap" ref={wrapRef}>
      <button
        className="notif-bell-btn"
        onClick={() => setOpen((o) => !o)}
        aria-label={unreadCount > 0 ? `${unreadCount} unread notifications` : 'Notifications'}
      >
        <IconBell size={19} strokeWidth={2} />
        {unreadCount > 0 && (
          <span className="notif-bell-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>
        )}
      </button>

      {open && (
        <div className="notif-dropdown">
          <div className="notif-dropdown-header">
            <span>Notifications</span>
            {unreadCount > 0 && (
              <button className="notif-mark-all" onClick={markAllRead}>Mark all read</button>
            )}
          </div>

          <div className="notif-dropdown-list">
            {items.length === 0 ? (
              <div className="notif-empty">No notifications yet.</div>
            ) : (
              items.map((n) => (
                <button
                  key={n.notification_id}
                  className={`notif-item${n.is_read ? '' : ' unread'}`}
                  onClick={() => handleClickItem(n)}
                >
                  <span className="notif-item-icon">{TYPE_ICON[n.type] || '🔔'}</span>
                  <span className="notif-item-body">
                    <span className="notif-item-title">{n.title}</span>
                    {n.body && <span className="notif-item-sub">{n.body}</span>}
                    <span className="notif-item-time">{timeAgo(n.created_at)}</span>
                  </span>
                  {!n.is_read && <span className="notif-item-dot" aria-hidden="true" />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};