import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import '../styles/landing.css';

const CATEGORIES = [
  { icon: '🧹', name: 'Cleaning' },
  { icon: '📦', name: 'Moving & Lifting' },
  { icon: '🌿', name: 'Gardening' },
  { icon: '🔧', name: 'Minor Repairs' },
  { icon: '🪑', name: 'Furniture Assembly' },
  { icon: '🚚', name: 'Errands & Deliveries' },
  { icon: '🎨', name: 'Painting' },
  { icon: '🐾', name: 'Pet Care' },
];

const FAQS = [
  {
    q: 'How do I know a tasker is trustworthy?',
    a: 'Every tasker submits ID (front & back), proof of residence, and a live photo before they can accept a single job. An admin manually reviews every submission — nothing is auto-approved.',
  },
  {
    q: 'When does the tasker actually get paid?',
    a: 'Payment is held securely from the moment you accept an offer. It only moves to the tasker\'s wallet once the job is marked done and you confirm you\'re happy with it.',
  },
  {
    q: 'What if something goes wrong?',
    a: 'Either side can raise a dispute before confirming completion. An admin steps in and settles it — payment stays frozen until they do.',
  },
  {
    q: 'Is my address visible to everyone?',
    a: 'No. Only your suburb is shown while a chore is open. The exact address is only revealed to the tasker once they\'ve actually accepted the job.',
  },
  {
    q: 'What does Kado charge?',
    a: 'A small commission is taken from the agreed amount once a job is completed and paid out — posting a chore itself is free.',
  },
];

export const Landing = () => {
  const [openFaq, setOpenFaq] = useState(null);

  return (
    <div className="landing-page">
      {/* ── Public Nav ── */}
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <div className="landing-logo">
            <img src="/images/kadoo-icon-mark.svg" alt="" className="landing-logo-mark" />
            <span>Kado</span>
          </div>
          <div className="landing-nav-links">
            <Link to="/login" className="landing-nav-link">Log In</Link>
            <Link to="/signup" className="landing-btn-primary">Get Started</Link>
          </div>
        </div>
      </header>

      {/* ── Hero ── */}
      <section className="landing-hero">
        <div className="landing-hero-inner">
          <h1>Get chores done by people you can actually trust.</h1>
          <p className="landing-hero-sub">
            Kado connects Durban locals who need a hand — cleaning, moving, gardening,
            repairs — with verified taskers ready to help. Post a job in minutes, or
            find work near you.
          </p>
          <div className="landing-hero-ctas">
            <Link to="/signup" className="landing-btn-primary large">Post a Chore</Link>
            <Link to="/signup" className="landing-btn-secondary large">Find Work as a Tasker</Link>
          </div>
        </div>
      </section>

      {/* ── Trust bar ── */}
      <section className="landing-trust-bar">
        <div className="landing-trust-item">
          <span className="landing-trust-icon">🪪</span>
          <div>
            <strong>ID-Verified Taskers</strong>
            <p>Document + liveness check, reviewed by a real person — not a bot.</p>
          </div>
        </div>
        <div className="landing-trust-item">
          <span className="landing-trust-icon">🔒</span>
          <div>
            <strong>Secure, Held Payments</strong>
            <p>Money only moves once you confirm the job is actually done.</p>
          </div>
        </div>
        <div className="landing-trust-item">
          <span className="landing-trust-icon">✅</span>
          <div>
            <strong>Every Listing Reviewed</strong>
            <p>An admin checks every chore before it goes live on the feed.</p>
          </div>
        </div>
      </section>

      {/* ── How it works ── */}
      <section className="landing-section">
        <h2>How Kado Works</h2>
        <div className="landing-howitworks-grid">
          <div className="landing-howitworks-col">
            <h3>Need something done?</h3>
            <ol>
              <li><strong>Post your chore</strong> — describe the job, set a budget, pick a real address off the map.</li>
              <li><strong>Review offers</strong> — verified taskers nearby send you their price.</li>
              <li><strong>Pay securely, once it's done</strong> — money's held safely until you confirm the job's complete.</li>
            </ol>
          </div>
          <div className="landing-howitworks-col">
            <h3>Looking for work?</h3>
            <ol>
              <li><strong>Get verified</strong> — submit your ID and proof of residence once.</li>
              <li><strong>Browse chores near you</strong> and send an offer on the ones that fit.</li>
              <li><strong>Get paid to your wallet</strong> — withdraw to your bank account any time.</li>
            </ol>
          </div>
        </div>
      </section>

      {/* ── Categories ── */}
      <section className="landing-section landing-section-alt">
        <h2>What kind of chores?</h2>
        <div className="landing-categories-grid">
          {CATEGORIES.map((c) => (
            <div key={c.name} className="landing-category-card">
              <span>{c.icon}</span>
              <p>{c.name}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Safety deep-dive ── */}
      <section className="landing-section landing-safety">
        <h2>Safety comes first</h2>
        <p className="landing-safety-intro">
          A stranger is coming to your home, or you're going to theirs — so we don't
          take verification lightly.
        </p>
        <div className="landing-safety-grid">
          <div>
            <strong>1. Government ID</strong>
            <p>Front and back of a Smart ID or driver's licence.</p>
          </div>
          <div>
            <strong>2. Proof of residence</strong>
            <p>Dated within the last 3 months.</p>
          </div>
          <div>
            <strong>3. Live photo</strong>
            <p>Taken in the moment, not uploaded from a gallery.</p>
          </div>
          <div>
            <strong>4. Manual admin review</strong>
            <p>A real person checks every submission before anyone's approved.</p>
          </div>
        </div>
      </section>

      {/* ── FAQ ── */}
      <section className="landing-section">
        <h2>Common Questions</h2>
        <div className="landing-faq-list">
          {FAQS.map((f, i) => (
            <div key={f.q} className={`landing-faq-item${openFaq === i ? ' open' : ''}`}>
              <button className="landing-faq-question" onClick={() => setOpenFaq(openFaq === i ? null : i)}>
                {f.q}
                <span className="landing-faq-chevron">{openFaq === i ? '−' : '+'}</span>
              </button>
              {openFaq === i && <p className="landing-faq-answer">{f.a}</p>}
            </div>
          ))}
        </div>
      </section>

      {/* ── Final CTA ── */}
      <section className="landing-final-cta">
        <h2>Ready to get started?</h2>
        <p>Join Kado today — it only takes a minute to sign up.</p>
        <Link to="/signup" className="landing-btn-primary large">Create Your Account</Link>
      </section>

      {/* ── Footer ── */}
      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <div className="landing-logo">
            <img src="/images/kadoo-icon-mark.svg" alt="" className="landing-logo-mark" />
            <span>Kado</span>
          </div>
          <p>© {new Date().getFullYear()} Kado. Durban, South Africa.</p>
        </div>
      </footer>
    </div>
  );
};