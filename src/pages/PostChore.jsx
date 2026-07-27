import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../utils/supabaseClient';
import { useAuth } from '../components/AuthContext';
import { Navbar } from '../components/Navbar';
import { LocationPicker } from '../components/LocationPicker';
import { IconCheck } from '@tabler/icons-react';
import '../styles/postchore.css';

const STEPS = [
  { key: 'basics', label: 'Basics' },
  { key: 'details', label: 'Description & Photo' },
  { key: 'when-where', label: 'When & Where' },
  { key: 'review', label: 'Review' },
];

export const PostChore = () => {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [stepIndex, setStepIndex] = useState(0);

  // Categories Dropdown State
  const [categories, setCategories] = useState([]);
  const [loadingCategories, setLoadingCategories] = useState(true);

  // Form Fields State
  const [title, setTitle] = useState('');
  const [budget, setBudget] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [imageFile, setImageFile] = useState(null);

  // When/where windows state — a poster can offer more than one option,
  // a tasker picks whichever slot suits them on acceptance.
  const [windows, setWindows] = useState([
    { id: 1, day: 'Monday', time: '09:00', location: null, buildingName: '', unitNumber: '', accessNote: '' }
  ]);
  const [nextWindowId, setNextWindowId] = useState(2);

  // Submitting States
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Toast State
  const [toast, setToast] = useState({ show: false, msg: '', type: 'info' });

  const showToast = (msg, type = 'info') => {
    setToast({ show: true, msg, type });
    setTimeout(() => setToast({ show: false, msg: '', type: 'info' }), 3000);
  };

  // Load Categories on mount
  useEffect(() => {
    const loadCategories = async () => {
      try {
        const { data, error } = await supabase
          .from('chore_categories')
          .select('category_id, category_name')
          .order('category_name', { ascending: true });

        if (error) throw error;
        setCategories(data || []);
      } catch (err) {
        console.error('Error loading categories:', err);
        showToast('Could not load categories dropdown.', 'error');
      } finally {
        setLoadingCategories(false);
      }
    };
    loadCategories();
  }, []);

  // ── Window (when/where) handlers ─────────────────────────────
  const addWindow = () => {
    setWindows([
      ...windows,
      { id: nextWindowId, day: 'Monday', time: '09:00', location: null, buildingName: '', unitNumber: '', accessNote: '' }
    ]);
    setNextWindowId(nextWindowId + 1);
  };

  const removeWindow = (id) => {
    setWindows(windows.filter(w => w.id !== id));
  };

  const updateWindowField = (id, field, value) => {
    setWindows(windows.map(w => {
      if (w.id === id) {
        return { ...w, [field]: value };
      }
      return w;
    }));
  };

  // ── Per-step validation — gates the Next button rather than only
  // validating at final submit, so mistakes surface where they happen. ──
  const categoryName = categories.find(c => String(c.category_id) === String(category))?.category_name;

  const stepErrors = {
    basics: !title.trim() ? 'A chore title is required.'
      : (!budget.trim() || isNaN(parseFloat(budget)) || parseFloat(budget) <= 0) ? 'Please enter a valid budget.'
      : !category ? 'Please select a category.'
      : null,
    details: !description.trim() ? 'Description is required.' : null,
    'when-where': windows.length === 0 ? 'Please add at least one time window.'
      : windows.some(w => !w.location) ? 'Please pick a real address from the search results for every time window.'
      : null,
    review: null,
  };

  const goNext = () => {
    const err = stepErrors[STEPS[stepIndex].key];
    if (err) { showToast(err, 'error'); return; }
    setStepIndex(i => Math.min(i + 1, STEPS.length - 1));
  };

  const goBack = () => setStepIndex(i => Math.max(i - 1, 0));

  // ── Form Submission ──────────────────────────────────
  const submitChore = async () => {
    // Final guard — re-check every step in case someone jumped around
    for (const step of STEPS) {
      if (stepErrors[step.key]) { showToast(stepErrors[step.key], 'error'); return; }
    }

    if (!user?.id_verified) {
      showToast('Complete identity verification in Settings before posting a chore.', 'error');
      return;
    }

    setIsSubmitting(true);

    try {
      // 1. Insert chore record with 'hidden' status initially — stays
      // hidden until an admin approves it (manual review only, no
      // automated moderation — see Admin.jsx's Chore Approvals section).
      const { data: choreData, error: choreErr } = await supabase
        .from('chores')
        .insert({
          title: title.trim(),
          budget: parseFloat(budget),
          category_id: parseInt(category, 10),
          description: description.trim(),
          poster_id: user.profile_id,
          status: 'open',
          is_hidden: true,
        })
        .select('chore_id')
        .single();

      if (choreErr || !choreData) {
        throw new Error(choreErr?.message || 'Failed to create chore listing.');
      }

      const choreId = choreData.chore_id;

      // 2. Upload photo to Supabase Storage if attached
      let uploadedImageUrl = null;
      if (imageFile) {
        const fileExt = imageFile.name.split('.').pop();
        const rand = Math.random().toString(36).substring(2, 8);
        const storagePath = `chore-images/${choreId}-${rand}.${fileExt}`;

        const { error: uploadErr } = await supabase.storage
          .from('chore-images')
          .upload(storagePath, imageFile, { contentType: imageFile.type, upsert: true });

        if (uploadErr) {
          console.warn('[chore] Image upload failed:', uploadErr.message);
        } else {
          const { data: urlData } = supabase.storage
            .from('chore-images')
            .getPublicUrl(storagePath);
          uploadedImageUrl = urlData?.publicUrl || null;
        }
      }

      // 3. Link image URL to database if uploaded
      if (uploadedImageUrl) {
        const { error: imgLinkErr } = await supabase
          .from('chore_images')
          .insert({
            chore_id: choreId,
            storage_path: uploadedImageUrl,
            is_primary: true,
          });
        if (imgLinkErr) {
          console.warn('[chore] Image linking failed:', imgLinkErr.message);
        }
      }

      // 4. Create time/location windows
      const windowsPayload = windows.map(w => ({
        chore_id: choreId,
        day_of_week: w.day,
        slot_time: `${w.time}:00`,
        suburb: w.location.suburb || null,
        formatted_address: w.location.formattedAddress,
        latitude: w.location.latitude,
        longitude: w.location.longitude,
        building_name: w.buildingName.trim() || null,
        unit_number: w.unitNumber.trim() || null,
        address_note: w.accessNote.trim() || null,
        is_booked: false,
      }));

      const { error: windowsErr } = await supabase
        .from('chore_windows')
        .insert(windowsPayload);

      if (windowsErr) {
        console.warn('[chore] Time window insertion failed:', windowsErr.message);
      }

      showToast('Chore posted! Pending admin approval before it appears on the feed.', 'success');
      setTimeout(() => navigate(`/chore/${choreId}`), 1800);

    } catch (err) {
      console.error(err);
      showToast(err.message || 'Failed to submit chore.', 'error');
      setIsSubmitting(false);
    }
  };

  const currentStep = STEPS[stepIndex].key;

  return (
    <div className="chorefeed-page-wrap pb-5">
      <Navbar />

      {toast.show && (
        <div className={`toast show ${toast.type}`} style={{ position: 'fixed', top: '80px', right: '20px', zIndex: 1050 }}>
          {toast.msg}
        </div>
      )}

      <div className="main-card">
        <h4 className="mb-4">Post a Chore</h4>

        {/* ── Progress bar ── */}
        <div className="wizard-progress">
          {STEPS.map((step, idx) => (
            <div key={step.key} className={`wizard-step${idx === stepIndex ? ' active' : ''}${idx < stepIndex ? ' done' : ''}`}>
              <div className="wizard-step-dot">
                {idx < stepIndex ? <IconCheck size={14} strokeWidth={3} /> : idx + 1}
              </div>
              <span className="wizard-step-label">{step.label}</span>
              {idx < STEPS.length - 1 && <div className="wizard-step-line" />}
            </div>
          ))}
        </div>

        {/* ── Step 1: Basics ── */}
        {currentStep === 'basics' && (
          <div className="step-card">
            <div className="section-title">Chore Basics</div>
            <input
              type="text"
              className="form-control mb-2"
              placeholder="Chore Title (e.g. 'Move couch upstairs')"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <input
              type="text"
              className="form-control mb-2"
              placeholder="Budget (R)"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
            />
            <select
              className="form-select mb-2"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              disabled={loadingCategories}
            >
              <option value="">— Select Category —</option>
              {categories.map((c) => (
                <option key={c.category_id} value={c.category_id}>{c.category_name}</option>
              ))}
            </select>
          </div>
        )}

        {/* ── Step 2: Description & Photo ── */}
        {currentStep === 'details' && (
          <div className="step-card">
            <div className="section-title">Description &amp; Photo</div>
            <textarea
              rows="4"
              className="form-control mb-3"
              placeholder="Describe exactly what needs doing, any tools required, and how long it might take…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            ></textarea>
            <input
              type="file"
              className="form-control"
              accept="image/*"
              onChange={(e) => setImageFile(e.target.files[0])}
            />
          </div>
        )}

        {/* ── Step 3: When & Where ── */}
        {currentStep === 'when-where' && (
          <div className="step-card">
            <div className="section-title">When &amp; Where</div>
            <div id="windowContainer">
              {windows.map((w, idx) => (
                <div
                  key={w.id}
                  className="slot-row-item mb-4"
                  style={{ borderBottom: idx < windows.length - 1 ? '1px solid var(--kadoo-border)' : 'none', paddingBottom: idx < windows.length - 1 ? '20px' : 0 }}
                >
                  <div className="d-flex align-items-center justify-content-between mb-3">
                    <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--kadoo-muted)' }}>Option #{idx + 1}</span>
                    {windows.length > 1 && (
                      <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => removeWindow(w.id)}>
                        ✕ Remove
                      </button>
                    )}
                  </div>

                  <div className="d-flex gap-2 mb-3 flex-wrap">
                    <select
                      className="form-select"
                      style={{ width: '140px' }}
                      value={w.day}
                      onChange={(e) => updateWindowField(w.id, 'day', e.target.value)}
                    >
                      <option value="Monday">Monday</option>
                      <option value="Tuesday">Tuesday</option>
                      <option value="Wednesday">Wednesday</option>
                      <option value="Thursday">Thursday</option>
                      <option value="Friday">Friday</option>
                      <option value="Saturday">Saturday</option>
                      <option value="Sunday">Sunday</option>
                    </select>
                    <input
                      type="time"
                      className="form-control"
                      style={{ width: '130px' }}
                      value={w.time}
                      onChange={(e) => updateWindowField(w.id, 'time', e.target.value)}
                    />
                  </div>

                  <LocationPicker
                    location={w.location}
                    buildingName={w.buildingName}
                    unitNumber={w.unitNumber}
                    accessNote={w.accessNote}
                    onLocationChange={(val) => updateWindowField(w.id, 'location', val)}
                    onBuildingChange={(val) => updateWindowField(w.id, 'buildingName', val)}
                    onUnitChange={(val) => updateWindowField(w.id, 'unitNumber', val)}
                    onAccessNoteChange={(val) => updateWindowField(w.id, 'accessNote', val)}
                  />
                </div>
              ))}
            </div>
            <button className="btn btn-outline-secondary btn-sm mt-3" onClick={addWindow} type="button">+ Add Another Option</button>
          </div>
        )}

        {/* ── Step 4: Review ── */}
        {currentStep === 'review' && (
          <div className="step-card">
            <div className="section-title">Review Before Posting</div>
            <div className="review-row"><span>Title</span><strong>{title}</strong></div>
            <div className="review-row"><span>Budget</span><strong>R{parseFloat(budget || 0).toFixed(2)}</strong></div>
            <div className="review-row"><span>Category</span><strong>{categoryName || '—'}</strong></div>
            <div className="review-row"><span>Description</span><strong style={{ textAlign: 'right', maxWidth: '60%' }}>{description}</strong></div>
            <div className="review-row"><span>Photo</span><strong>{imageFile ? imageFile.name : 'None attached'}</strong></div>
            <div className="review-row" style={{ alignItems: 'flex-start' }}>
              <span>When &amp; Where</span>
              <strong style={{ textAlign: 'right' }}>
                {windows.map(w => (
                  <div key={w.id}>
                    {w.day} @ {w.time} — {w.location?.formattedAddress || 'No address picked'}
                    {w.buildingName ? `, ${w.buildingName}` : ''}
                    {w.unitNumber ? `, ${w.unitNumber}` : ''}
                  </div>
                ))}
              </strong>
            </div>
            <p className="text-muted mt-3" style={{ fontSize: '13px' }}>
              This chore will be reviewed by an admin before it appears on the public feed.
            </p>

            <div className="payment-info-box mt-3">
              <div className="payment-info-title">💳 How payment works</div>
              <ul className="payment-info-list">
                <li>You don't pay anything to post — this is just the listing.</li>
                <li>Once you accept a tasker's offer, you'll pay the agreed amount securely into Kadoo's business account — it's held safely, not sent to the tasker yet.</li>
                <li>When the tasker marks the job done and you confirm it's complete, the money is released straight into their Kadoo wallet.</li>
                <li>If something goes wrong, you can raise a dispute before confirming — an admin steps in before any money moves.</li>
              </ul>
            </div>
          </div>
        )}

        {/* ── Nav buttons ── */}
        <div className="d-flex justify-content-between mt-3">
          <button
            className="btn btn-outline-secondary"
            onClick={goBack}
            disabled={stepIndex === 0}
            style={{ visibility: stepIndex === 0 ? 'hidden' : 'visible' }}
          >
            Back
          </button>

          {currentStep !== 'review' ? (
            <button className="btn btn-success" onClick={goNext}>Next</button>
          ) : (
            <button className="btn btn-success" onClick={submitChore} disabled={isSubmitting}>
              {isSubmitting ? 'Posting chore...' : 'Post Chore'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};