import React, { useState, useEffect } from 'react';
import { NavLink, Link } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { NotificationBell } from './NotificationBell';
import { supabase } from '../utils/supabaseClient';
import {
  IconBook2,
  IconTag,
  IconPackage,
  IconWallet,
  IconSettings,
  IconLogout,
  IconMenu2,
  IconX,
  IconShieldCheckFilled,
  IconStarFilled,
} from '@tabler/icons-react';

export const Navbar = () => {
  const { user, signOut } = useAuth();
  const [isOpen, setIsOpen] = useState(false);

  const toggleMenu = () => setIsOpen(!isOpen);
  const closeMenu  = () => setIsOpen(false);

  const isVerified = !!user?.id_verified;
  const [hasBadge, setHasBadge] = useState(false);
  const canPost = user?.role === 'poster' || user?.role === 'both';
  const canTask = user?.role === 'tasker' || user?.role === 'both';
  // Where the logo should take you — for a poster-only account "/" (Chore
  // Feed, browsing to find work) doesn't apply to them at all.
  const homeHref = canTask ? '/' : '/post';

  // Gold star = paid, rented badge. Deliberately a separate signal from
  // the emerald checkmark above (id_verified/face_verified) — see the
  // Settings.jsx "Verified Badge" section for why these are kept apart:
  // verification is free and is the real safety signal, the badge is a
  // paid visibility perk and never shown as a substitute for it.
  useEffect(() => {
    if (!user) { setHasBadge(false); return; }
    let cancelled = false;
    supabase
      .from('profiles_with_badge_status')
      .select('has_active_badge')
      .eq('profile_id', user.profile_id)
      .single()
      .then(({ data }) => { if (!cancelled) setHasBadge(!!data?.has_active_badge); })
      .catch(() => { if (!cancelled) setHasBadge(false); });
    return () => { cancelled = true; };
  }, [user]);

  const getInitials = () => {
    if (!user) return '?';
    return `${user.first_name?.[0] || ''}${user.last_name?.[0] || ''}`.toUpperCase() || '?';
  };

  return (
    <>
      <nav className="topbar">
        {/* Logo — green circle */}
        <Link className="logo-circle" to={homeHref} aria-label="Kadoo Home">
          <img src="/images/kadoo-icon-mark.svg" alt="Kadoo" />
        </Link>

        {/* Desktop Nav Links — filtered by what a poster/tasker/both
            account can actually do. Signup asks which of these you are,
            so a page that doesn't apply shouldn't show up as a tab. */}
        <div className="nav-links">
          {canTask && (
            <NavLink
              to="/"
              end
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
            >
              <IconBook2 size={16} strokeWidth={2} />
              Chore Feed
            </NavLink>
          )}
          {canPost && (
            <NavLink
              to="/post"
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
            >
              <IconTag size={16} strokeWidth={2} />
              Post a Chore
            </NavLink>
          )}
          <NavLink
            to="/my-chores"
            className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
          >
            <IconPackage size={16} strokeWidth={2} />
            My Chores
          </NavLink>
          {canTask && (
            <NavLink
              to="/wallet"
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
            >
              <IconWallet size={16} strokeWidth={2} />
              Wallet
            </NavLink>
          )}
          <NavLink
            to="/settings"
            className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
          >
            <IconSettings size={16} strokeWidth={2} />
            Settings
          </NavLink>
        </div>

        {/* Right: user area + sign out */}
        <div className="nav-right">
          <NotificationBell />
          <NavLink
            to="/settings"
            className="user-pill"
            style={{ textDecoration: 'none', cursor: 'pointer' }}
            title={isVerified ? 'Verified Account — View Settings' : 'Verify your identity — View Settings'}
          >
            <span className="user-avatar" id="userAvatar" aria-hidden="true"
              style={{ position: 'relative' }}>
              {getInitials()}
              {isVerified && (
                <span style={{
                  position: 'absolute',
                  bottom: -2,
                  right: -2,
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  background: 'var(--kadoo-bg)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                  <IconShieldCheckFilled size={14} color="var(--kadoo-emerald)" />
                </span>
              )}
            </span>
            <span className="user-name" id="username">
              {user ? `${user.first_name} ${user.last_name}` : 'Loading…'}
              {isVerified && (
                <IconShieldCheckFilled
                  size={13}
                  color="var(--kadoo-emerald)"
                  style={{ marginLeft: '5px', verticalAlign: 'middle', flexShrink: 0 }}
                  title="Verified"
                />
              )}
              {hasBadge && (
                <IconStarFilled
                  size={12}
                  color="var(--kadoo-gold)"
                  style={{ marginLeft: '3px', verticalAlign: 'middle', flexShrink: 0 }}
                  title="Verified Badge (paid) — active"
                />
              )}
            </span>
          </NavLink>
          <button className="btn-signout" onClick={signOut} aria-label="Sign out">
            <IconLogout size={14} strokeWidth={2} />
            Sign Out
          </button>
          <button
            className="hamburger"
            id="hamburgerBtn"
            onClick={toggleMenu}
            aria-label={isOpen ? 'Close menu' : 'Open menu'}
          >
            {isOpen ? <IconX size={20} strokeWidth={2} /> : <IconMenu2 size={20} strokeWidth={2} />}
          </button>
        </div>
      </nav>

      {/* Mobile Drawer */}
      <div className={`mobile-drawer${isOpen ? ' open' : ''}`} id="mobileDrawer">
        {canTask && (
          <NavLink
            to="/"
            end
            className={({ isActive }) => `drawer-link${isActive ? ' active' : ''}`}
            onClick={closeMenu}
          >
            <IconBook2 size={18} strokeWidth={2} />
            Chore Feed
          </NavLink>
        )}
        {canPost && (
          <NavLink
            to="/post"
            className={({ isActive }) => `drawer-link${isActive ? ' active' : ''}`}
            onClick={closeMenu}
          >
            <IconTag size={18} strokeWidth={2} />
            Post a Chore
          </NavLink>
        )}
        <NavLink
          to="/my-chores"
          className={({ isActive }) => `drawer-link${isActive ? ' active' : ''}`}
          onClick={closeMenu}
        >
          <IconPackage size={18} strokeWidth={2} />
          My Chores
        </NavLink>
        {canTask && (
          <NavLink
            to="/wallet"
            className={({ isActive }) => `drawer-link${isActive ? ' active' : ''}`}
            onClick={closeMenu}
          >
            <IconWallet size={18} strokeWidth={2} />
            Wallet
          </NavLink>
        )}
        <NavLink
          to="/settings"
          className={({ isActive }) => `drawer-link${isActive ? ' active' : ''}`}
          onClick={closeMenu}
        >
          <IconSettings size={18} strokeWidth={2} />
          Settings
          {isVerified && (
            <IconShieldCheckFilled size={14} color="var(--kadoo-emerald)" style={{ marginLeft: 'auto' }} />
          )}
          {hasBadge && (
            <IconStarFilled size={13} color="var(--kadoo-gold)" style={{ marginLeft: isVerified ? '4px' : 'auto' }} />
          )}
        </NavLink>
        <hr style={{ borderColor: 'var(--kadoo-border)', margin: '8px 0' }} />
        <button
          className="drawer-signout"
          onClick={() => { closeMenu(); signOut(); }}
        >
          <IconLogout size={16} strokeWidth={2} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
          Sign Out
        </button>
      </div>

      {isOpen && (
        <div
          className="drawer-overlay open"
          id="drawerOverlay"
          onClick={closeMenu}
        />
      )}
    </>
  );
};