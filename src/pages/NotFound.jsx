import React from 'react';
import { Link } from 'react-router-dom';
import '../styles/notfound.css';

export const NotFound = () => {
  return (
    <div className="notfound-page">
      <div className="notfound-card">
        <div className="notfound-logo">
          <img src="/images/kadoo-icon-mark.svg" alt="" className="notfound-logo-mark" />
          <span>Kado</span>
        </div>

        <h1>404</h1>
        <h2>This chore's gone missing.</h2>
        <p>
          The page you're looking for doesn't exist — it may have moved,
          been removed, or the link might just be off.
        </p>

        <div className="notfound-ctas">
          <Link to="/" className="notfound-btn-primary">Back to Kado</Link>
          <Link to="/welcome" className="notfound-btn-secondary">Learn about Kado</Link>
        </div>
      </div>
    </div>
  );
};