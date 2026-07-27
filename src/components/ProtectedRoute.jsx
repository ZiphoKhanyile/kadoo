import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from './AuthContext';

/**
 * ProtectedRoute — gates a page behind login, and optionally behind role.
 *
 * @param {string[]} allowRoles   - e.g. ['tasker']. If set, only users with
 *                                  role 'both' or a role in this list may
 *                                  view the page. Omit for "everyone
 *                                  logged in can see this" pages (Settings,
 *                                  My Chores, chore detail).
 * @param {string}   redirectTo   - Where to send a signed-in user whose
 *                                  role doesn't match. Defaults to '/'.
 */
export const ProtectedRoute = ({ children, requireAdmin = false, allowRoles = null, redirectTo = '/' }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="d-flex justify-content-center align-items-center vh-100" style={{ background: '#f9fafb' }}>
        <div className="spinner-border text-primary" role="status">
          <span className="visually-hidden">Loading session...</span>
        </div>
      </div>
    );
  }

  if (requireAdmin) {
    const role = sessionStorage.getItem('ch_role');
    const adminId = sessionStorage.getItem('ch_admin_id');
    if (role !== 'admin' || !adminId) {
      return <Navigate to="/login" replace />;
    }
    return children;
  }

  // Regular poster/tasker pages check
  const role = sessionStorage.getItem('ch_role');
  if (role === 'admin') {
    // If an admin tries to view the chore feed, redirect them to admin page
    return <Navigate to="/admin" replace />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  // Signup asks people to choose poster / tasker / both — a page meant
  // for one side shouldn't show up (or be reachable by URL) for someone
  // who picked the other. 'both' always passes.
  if (allowRoles && user.role !== 'both' && !allowRoles.includes(user.role)) {
    return <Navigate to={redirectTo} replace />;
  }

  return children;
};