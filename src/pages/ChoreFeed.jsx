import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../utils/supabaseClient';
import { useAuth } from '../components/AuthContext';
import { Navbar } from '../components/Navbar';
import { IconUser, IconMapPin, IconPhoto } from '@tabler/icons-react';
import '../styles/chorefeed.css';

/**
 * ChoreFeed — browse open chores.
 *
 * This replaces UniMarket's Catalog.jsx (buy-it-now product browsing) with
 * a much simpler job: show open chores, let people filter/search, and send
 * them to ChoreDetail.jsx (`/chore/:choreId`) for everything else — offers,
 * accepting, paying, chatting, completing. This page does none of that
 * itself; it's a browse + link-out surface only.
 */
export const ChoreFeed = () => {
  const { user } = useAuth();

  const [chores, setChores] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [suburbFilter, setSuburbFilter] = useState('');

  useEffect(() => {
    const loadCategories = async () => {
      const { data } = await supabase
        .from('chore_categories')
        .select('category_id, category_name')
        .order('category_name', { ascending: true });
      setCategories(data || []);
    };
    loadCategories();
  }, []);

  useEffect(() => {
    const loadChores = async () => {
      setLoading(true);
      try {
        let query = supabase
          .from('chores')
          .select(`
            chore_id, title, description, budget, created_at, category_id, poster_id,
            chore_categories ( category_name ),
            poster:poster_id ( first_name, last_name, avg_rating ),
            chore_images ( storage_path, is_primary ),
            chore_windows ( suburb )
          `)
          .eq('status', 'open')
          .eq('is_hidden', false)
          .order('created_at', { ascending: false });

        if (categoryFilter) query = query.eq('category_id', categoryFilter);

        const { data, error } = await query;
        if (error) throw error;
        setChores(data || []);
      } catch (err) {
        console.error('Error loading chores:', err);
      } finally {
        setLoading(false);
      }
    };
    loadChores();
  }, [categoryFilter]);

  // All distinct suburbs currently on offer, for the suburb filter dropdown.
  const suburbOptions = useMemo(() => {
    const set = new Set();
    chores.forEach(c => (c.chore_windows || []).forEach(w => w.suburb && set.add(w.suburb)));
    return Array.from(set).sort();
  }, [chores]);

  const filteredChores = useMemo(() => {
    return chores.filter(c => {
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matches = c.title.toLowerCase().includes(q) || c.description.toLowerCase().includes(q);
        if (!matches) return false;
      }
      if (suburbFilter) {
        const hasSuburb = (c.chore_windows || []).some(w => w.suburb === suburbFilter);
        if (!hasSuburb) return false;
      }
      return true;
    });
  }, [chores, searchQuery, suburbFilter]);

  return (
    <div className="catalog-page-wrap">
      <Navbar />

      <div className="catalog-content">
        <div className="catalog-header">
          <div>
            <h1 className="catalog-title">Chore Feed</h1>
            <p className="catalog-subtitle">
              {loading ? 'Loading…' : `${filteredChores.length} open chore${filteredChores.length === 1 ? '' : 's'}`}
            </p>
          </div>

          <div className="d-flex gap-2 flex-wrap">
            <input
              type="text"
              className="catalog-search"
              placeholder="Search chores…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <select
              className="form-select"
              style={{ width: '160px' }}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="">All Categories</option>
              {categories.map(c => (
                <option key={c.category_id} value={c.category_id}>{c.category_name}</option>
              ))}
            </select>
            <select
              className="form-select"
              style={{ width: '160px' }}
              value={suburbFilter}
              onChange={(e) => setSuburbFilter(e.target.value)}
            >
              <option value="">All Suburbs</option>
              {suburbOptions.map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Loading skeleton */}
        {loading && (
          <div className="catalog-loading">
            <div className="loading-grid">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="skeleton-card">
                  <div className="skeleton-img" />
                  <div className="skeleton-body">
                    <div className="skeleton-line" style={{ width: '70%' }} />
                    <div className="skeleton-line" style={{ width: '40%' }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Empty state */}
        {!loading && filteredChores.length === 0 && (
          <div className="catalog-empty">
            <p>No open chores match your filters right now.</p>
            <Link to="/post" className="btn-buy" style={{ textDecoration: 'none', display: 'inline-flex' }}>
              Post a Chore
            </Link>
          </div>
        )}

        {/* Grid */}
        {!loading && filteredChores.length > 0 && (
          <div className="product-grid">
            {filteredChores.map((chore) => {
              const primaryImage = chore.chore_images?.find(i => i.is_primary) || chore.chore_images?.[0];
              const suburbs = [...new Set((chore.chore_windows || []).map(w => w.suburb))];
              const isOwn = chore.poster_id === user?.profile_id;

              return (
                <Link
                  key={chore.chore_id}
                  to={`/chore/${chore.chore_id}`}
                  className="product-card"
                  style={{ textDecoration: 'none', color: 'inherit' }}
                >
                  <div className="product-card-image-wrap">
                    {primaryImage ? (
                      <img src={primaryImage.storage_path} alt={chore.title} />
                    ) : (
                      <div className="img-placeholder">
                        <IconPhoto size={32} strokeWidth={1.5} />
                      </div>
                    )}
                  </div>

                  <div className="product-card-body">
                    <div className="card-title-row">
                      <p className="product-title">{chore.title}</p>
                      <span className="product-price-badge">R{Number(chore.budget).toFixed(0)}</span>
                    </div>

                    <p className="product-desc">{chore.description}</p>

                    {suburbs.length > 0 && (
                      <div style={{ fontSize: '12px', color: '#B3B3B3', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <IconMapPin size={13} strokeWidth={2} />
                        {suburbs.slice(0, 2).join(', ')}{suburbs.length > 2 ? ` +${suburbs.length - 2}` : ''}
                      </div>
                    )}

                    <div className="product-seller-row">
                      <span className="seller-info">
                        <span className="seller-avatar-icon"><IconUser size={11} /></span>
                        {chore.poster?.first_name} {chore.poster?.last_name}
                        {chore.poster?.avg_rating ? ` · ★ ${chore.poster.avg_rating}` : ''}
                      </span>
                      {isOwn ? (
                        <span className="your-listing-badge">Yours</span>
                      ) : (
                        <span className="btn-buy">View</span>
                      )}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
