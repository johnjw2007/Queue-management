import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';

import { StudentLayout } from '../layouts/StudentLayout';
import { AdminLayout } from '../layouts/AdminLayout';
import { AuthLayout } from '../layouts/AuthLayout';
import { useAuth } from '../context/AuthContext';
import { getStoredDisplayToken, setStoredDisplayToken } from '../utils/apiClient';

const LoginPage = lazy(() => import('../pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const StudentDashboard = lazy(() => import('../pages/student/StudentDashboard').then((m) => ({ default: m.StudentDashboard })));
const QueueHistoryPage = lazy(() => import('../pages/student/QueueHistoryPage').then((m) => ({ default: m.QueueHistoryPage })));
const NotificationsPage = lazy(() => import('../pages/student/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const StudentProfilePage = lazy(() => import('../pages/student/StudentProfilePage').then((m) => ({ default: m.StudentProfilePage })));
const PerksStorePage = lazy(() => import('../pages/student/PerksStorePage').then((m) => ({ default: m.PerksStorePage })));

const AdminDashboard = lazy(() => import('../pages/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const LiveMonitoringPage = lazy(() => import('../pages/admin/LiveMonitoringPage').then((m) => ({ default: m.LiveMonitoringPage })));
const StudentDatabasePage = lazy(() => import('../pages/admin/StudentDatabasePage').then((m) => ({ default: m.StudentDatabasePage })));
const AnalyticsPage = lazy(() => import('../pages/admin/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const ReportsPage = lazy(() => import('../pages/admin/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('../pages/admin/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const CctvDisplayPage = lazy(() => import('../pages/display/CctvDisplayPage').then((m) => ({ default: m.CctvDisplayPage })));
const NotFoundPage = lazy(() => import('../pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })));

function PageLoader() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center text-sm font-semibold">
      Loading QueueSense AI...
    </div>
  );
}

function RequireAdminOrKioskDisplay({ children }) {
  const { user, authLoading } = useAuth();
  const [hasKioskToken, setHasKioskToken] = useState(() => Boolean(getStoredDisplayToken()));

  useEffect(() => {
    const hash = window.location.hash || '';
    if (hash.startsWith('#kiosk=')) {
      const rawToken = decodeURIComponent(hash.slice('#kiosk='.length)).trim();
      if (rawToken) {
        setStoredDisplayToken(rawToken);
        setHasKioskToken(true);
      }
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center text-sm font-semibold">
        Verifying display authorization...
      </div>
    );
  }

  if (user?.role === 'admin' || hasKioskToken) {
    return children;
  }

  return <Navigate to="/login" replace />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/" element={<Navigate to="/login" replace />} />

        <Route element={<AuthLayout />}>
          <Route path="/login" element={<LoginPage />} />
        </Route>

        <Route
          path="/display/cctv"
          element={
            <RequireAdminOrKioskDisplay>
              <CctvDisplayPage />
            </RequireAdminOrKioskDisplay>
          }
        />
        <Route
          path="/display/cctv/:cameraId"
          element={
            <RequireAdminOrKioskDisplay>
              <CctvDisplayPage />
            </RequireAdminOrKioskDisplay>
          }
        />

        <Route element={<StudentLayout />}>
          <Route path="/student" element={<StudentDashboard />} />
          <Route path="/student/history" element={<QueueHistoryPage />} />
          <Route path="/student/notifications" element={<NotificationsPage />} />
          <Route path="/student/perks" element={<PerksStorePage />} />
          <Route path="/student/profile" element={<StudentProfilePage />} />
        </Route>

        <Route element={<AdminLayout />}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/live" element={<LiveMonitoringPage />} />
          <Route path="/admin/database" element={<StudentDatabasePage />} />
          <Route path="/admin/analytics" element={<AnalyticsPage />} />
          <Route path="/admin/reports" element={<ReportsPage />} />
          <Route path="/admin/settings" element={<SettingsPage />} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
