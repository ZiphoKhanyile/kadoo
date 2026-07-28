import React from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './components/AuthContext';
import { ProtectedRoute } from './components/ProtectedRoute';

// Pages
import { Login } from './pages/Login';
import { Signup } from './pages/Signup';
import { Landing } from './pages/Landing';
import { NotFound } from './pages/NotFound';
import { ChoreFeed } from './pages/ChoreFeed';
import { PostChore } from './pages/PostChore';
import { ChoreDetail } from './pages/ChoreDetail';
import { MyChores } from './pages/MyChores';
import { Wallet } from './pages/Wallet';
import { Admin } from './pages/Admin';
// AdminPayouts folded into Admin.jsx as a section — no longer a route
import { Settings } from './pages/Settings';

// Bootstrap + brand.css are now loaded first, in main.jsx — see the comment
// there. Kept out of this file so there's one place that controls load order.

function App() {
  return (
    <Router>
      <AuthProvider>
        <Routes>
          {/* Public Auth Routes */}
          <Route path="/welcome" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />

          {/* Protected Poster/Tasker Routes */}
          <Route
            path="/"
            element={
              <ProtectedRoute allowRoles={['tasker']} redirectTo="/post">
                <ChoreFeed />
              </ProtectedRoute>
            }
          />
          <Route
            path="/post"
            element={
              <ProtectedRoute allowRoles={['poster']} redirectTo="/">
                <PostChore />
              </ProtectedRoute>
            }
          />
          <Route
            path="/chore/:choreId"
            element={
              <ProtectedRoute>
                <ChoreDetail />
              </ProtectedRoute>
            }
          />
          <Route
            path="/my-chores"
            element={
              <ProtectedRoute>
                <MyChores />
              </ProtectedRoute>
            }
          />
          <Route
            path="/wallet"
            element={
              <ProtectedRoute allowRoles={['tasker']} redirectTo="/my-chores">
                <Wallet />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings"
            element={
              <ProtectedRoute>
                <Settings />
              </ProtectedRoute>
            }
          />

          {/* Protected Admin Routes */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute requireAdmin={true}>
                <Admin />
              </ProtectedRoute>
            }
          />
          {/* Payouts is now a section inside /admin, not its own route */}

          {/* Redirect all unmatched routes to ChoreFeed (resolved dynamically by Auth check) */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </AuthProvider>
    </Router>
  );
}

export default App;