import React, { useState, useEffect, useCallback } from 'react';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Modal } from '../../components/common/Modal';
import { useAuth } from '../../hooks/useAuth';
import { useStudentDB } from '../../hooks/useStudentDB';
import { useToast } from '../../hooks/useToast';
import { apiRequest } from '../../utils/apiClient';
import { compressImageFile } from '../../utils/imageCompression';
import {
  Award,
  UserCheck,
  Save,
  UserPlus,
  Trash2,
  ShieldCheck,
  Camera,
  Database,
  RefreshCw,
  Download,
  Activity,
  Key,
  Copy,
  Gift,
  Tv,
} from 'lucide-react';

export function SettingsPage() {
  const { user, updateAdminProfile } = useAuth();
  const {
    adminsList,
    addAdmin,
    deleteAdmin,
    settings,
    saveSettings,
    cameras,
    displayTokens,
    createDisplayToken,
    revokeDisplayToken,
    rewardCycles,
    distributeMonthlyRewards,
  } = useStudentDB();
  const { addToast } = useToast();

  // Scoring Rules State
  const [maxReward, setMaxReward] = useState(settings?.maxMonthlyReward ?? 50);
  const [weeklyDeduction, setWeeklyDeduction] = useState(settings?.weeklyDeduction ?? 15);
  const [minScore, setMinScore] = useState(settings?.minScoreForReward ?? 90);

  useEffect(() => {
    if (settings) {
      setMaxReward(settings.maxMonthlyReward ?? 50);
      setWeeklyDeduction(settings.weeklyDeduction ?? 15);
      setMinScore(settings.minScoreForReward ?? 90);
    }
  }, [settings]);

  // Admin Profile Edit State (never prefill or display plaintext passwords)
  const [profileForm, setProfileForm] = useState({
    loginId: user?.loginId || '212224040141',
    name: user?.name || '',
    email: user?.email || '',
    department: user?.department || '',
    password: '',
    avatar: user?.avatar || '',
  });
  const [avatarPreview, setAvatarPreview] = useState(user?.avatar || null);

  useEffect(() => {
    if (user) {
      setProfileForm({
        loginId: user.loginId || '212224040141',
        name: user.name || '',
        email: user.email || '',
        department: user.department || '',
        password: '',
        avatar: user.avatar || '',
      });
      setAvatarPreview(user.avatar || null);
    }
  }, [user]);

  // Add New Admin Modal State
  const [newAdminModal, setNewAdminModal] = useState(false);
  const [newAdminForm, setNewAdminForm] = useState({
    id: '',
    name: '',
    email: '',
    department: 'Campus Security & Discipline',
    password: '',
  });

  // Dual-DB Health & Quota State
  const [dbHealth, setDbHealth] = useState(null);
  const [healthLoading, setHealthLoading] = useState(false);

  // Kiosk Display Token State
  const [tokenLabel, setTokenLabel] = useState('');
  const [tokenCamId, setTokenCamId] = useState('CAM-01');
  const [tokenHours, setTokenHours] = useState(24);
  const [generatedTokenInfo, setGeneratedTokenInfo] = useState(null);
  const [distributingRewards, setDistributingRewards] = useState(false);

  const handleCreateDisplayToken = async (e) => {
    e.preventDefault();
    if (!tokenLabel.trim()) return;
    try {
      const res = await createDisplayToken({
        label: tokenLabel.trim(),
        cameraId: tokenCamId,
        expiresInHours: tokenHours,
      });
      setGeneratedTokenInfo(res);
      setTokenLabel('');
      addToast('Scoped Kiosk Display Token created! Copy it now — it is shown once.', 'success', 'Kiosk Token Issued');
    } catch (err) {
      addToast(err.message || 'Could not issue display token.', 'danger', 'Error');
    }
  };

  const handleDistributeRewards = async () => {
    setDistributingRewards(true);
    try {
      const cycle = await distributeMonthlyRewards();
      addToast(
        `Distributed +${cycle.points_per_student} pts to ${cycle.awarded_count} eligible student(s) for ${cycle.cycle_month}!`,
        'success',
        'Rewards Distributed'
      );
    } catch (err) {
      addToast(err.message || 'Distribution skipped.', 'warning', 'Monthly Rewards');
    } finally {
      setDistributingRewards(false);
    }
  };

  const fetchDbHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const data = await apiRequest('/api/admin/db-health?persist=false');
      setDbHealth(data);
    } catch (err) {
      addToast(err.message || 'Could not fetch DB health telemetry.', 'warning', 'Health Check');
    } finally {
      setHealthLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    fetchDbHealth();
  }, [fetchDbHealth]);

  const handleRecoverMongo = async () => {
    setHealthLoading(true);
    try {
      const res = await apiRequest('/api/admin/db-health/recover', { method: 'POST' });
      setDbHealth(res.health);
      addToast(
        res.recovered ? 'MongoDB Atlas connection recovered.' : 'MongoDB Atlas is still unreachable.',
        res.recovered ? 'success' : 'warning',
        'Connection Recovery'
      );
    } catch (err) {
      addToast(err.message || 'Recovery failed.', 'danger', 'Error');
    } finally {
      setHealthLoading(false);
    }
  };

  const handleExportBackup = async () => {
    try {
      const bundle = await apiRequest('/api/admin/backup/export');
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `queuesense-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      addToast('Unified Supabase + MongoDB backup downloaded.', 'success', 'Backup Exported');
    } catch (err) {
      addToast(err.message || 'Backup export failed.', 'danger', 'Error');
    }
  };

  const handleSaveRules = async (e) => {
    e.preventDefault();
    try {
      await saveSettings({
        maxMonthlyReward: maxReward,
        weeklyDeduction,
        minScoreForReward: minScore,
      });
      addToast('Reward system configuration saved to Supabase!', 'success', 'Settings Saved');
    } catch (err) {
      addToast(err.message || 'Failed to save settings.', 'danger', 'Error');
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!profileForm.name.trim()) {
      addToast('Name cannot be empty.', 'danger', 'Validation Error');
      return;
    }
    try {
      await updateAdminProfile(profileForm);
      setProfileForm((p) => ({ ...p, password: '' }));
      addToast('Your Administrator profile was updated successfully!', 'success', 'Profile Updated');
    } catch (err) {
      addToast(err.message || 'Failed to update profile.', 'danger', 'Error');
    }
  };

  const handleAvatarUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, { maxDimension: 256, quality: 0.78 });
      setAvatarPreview(compressed);
      setProfileForm((prev) => ({ ...prev, avatar: compressed }));
    } catch {
      addToast('Could not process selected image.', 'danger', 'Image Error');
    }
  };

  const handleCreateAdmin = async (e) => {
    e.preventDefault();
    if (!newAdminForm.id.trim() || !newAdminForm.password || !newAdminForm.name.trim()) {
      addToast('Please provide Admin ID, Name, and Password.', 'danger', 'Missing Info');
      return;
    }
    try {
      await addAdmin(newAdminForm);
      addToast(`New Administrator "${newAdminForm.name}" created with ID: ${newAdminForm.id}!`, 'success', 'Admin Added');
      setNewAdminForm({ id: '', name: '', email: '', department: 'Campus Security & Discipline', password: '' });
      setNewAdminModal(false);
    } catch (err) {
      addToast(err.message || 'Could not create admin.', 'danger', 'Error');
    }
  };

  const handleDeleteAdmin = async (adminId, loginId, adminName) => {
    if (loginId === '212224040141') {
      addToast('The Primary Root Admin cannot be deleted.', 'warning', 'Protected Account');
      return;
    }
    try {
      await deleteAdmin(adminId);
      addToast(`Admin "${adminName}" removed successfully.`, 'info', 'Admin Removed');
    } catch (err) {
      addToast(err.message || 'Could not remove admin.', 'danger', 'Error');
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      <div>
        <h1 className="text-2xl font-black text-slate-900 dark:text-white">Admin System & Account Settings</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Saveetha Engineering College • Manage profile details, administrator accounts, scoring rules & database health
        </p>
      </div>

      {/* 1. Edit Admin Profile Card */}
      <Card>
        <div className="flex items-center gap-3 mb-6 pb-4 border-b border-slate-100 dark:border-slate-700">
          <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
            <UserCheck className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-bold text-base text-slate-900 dark:text-white">Edit Your Admin Profile</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Update your name, email, department, password & avatar</p>
          </div>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-5">
          <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6 pb-4">
            <div className="relative group">
              <img
                src={avatarPreview || user?.avatar || 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&q=80&w=300'}
                alt={user?.name}
                className="w-24 h-24 rounded-2xl object-cover ring-4 ring-blue-500/30 bg-slate-800 shadow-md"
              />
              <label className="absolute inset-0 bg-black/60 text-white rounded-2xl flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer text-[10px] font-bold">
                <Camera className="w-5 h-5 mb-1" /> Change
                <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
              </label>
            </div>

            <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Admin ID (Login Username)</label>
                <input
                  type="text"
                  required
                  value={profileForm.loginId}
                  onChange={(e) => setProfileForm((p) => ({ ...p, loginId: e.target.value }))}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={profileForm.name}
                  onChange={(e) => setProfileForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={profileForm.email}
                  onChange={(e) => setProfileForm((p) => ({ ...p, email: e.target.value }))}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">New Password (Optional)</label>
                <input
                  type="password"
                  value={profileForm.password}
                  placeholder="Leave blank to keep current"
                  onChange={(e) => setProfileForm((p) => ({ ...p, password: e.target.value }))}
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-100 dark:border-slate-700">
            <Button type="submit" variant="primary" icon={Save}>
              Save Profile Changes
            </Button>
          </div>
        </form>
      </Card>

      {/* 2. Administrator Access & Management Card */}
      <Card>
        <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-100 dark:border-slate-700">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h2 className="font-bold text-base text-slate-900 dark:text-white">Admin Accounts Roster</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Manage staff members with Administrator privileges</p>
            </div>
          </div>

          <Button variant="primary" size="sm" icon={UserPlus} onClick={() => setNewAdminModal(true)}>
            Add New Admin
          </Button>
        </div>

        <div className="space-y-3">
          {(adminsList || []).map((adm) => {
            const loginId = adm.login_id || adm.id;
            const name = adm.full_name || adm.name;
            const isRoot = loginId === '212224040141';

            return (
              <div
                key={adm.id}
                className="flex items-center justify-between p-4 rounded-2xl bg-slate-50 dark:bg-slate-700/40 border border-slate-150 dark:border-slate-700 hover:border-blue-400 transition"
              >
                <div className="flex items-center gap-3">
                  <img
                    src={adm.avatar_url || 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&q=80&w=300'}
                    alt={name}
                    className="w-10 h-10 rounded-xl object-cover ring-2 ring-blue-500/30"
                  />
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">{name}</h3>
                      {isRoot && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-950/50 text-amber-600 border border-amber-300 dark:border-amber-800">
                          Root Admin
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      ID: <span className="text-blue-600 dark:text-blue-400 font-bold">{loginId}</span> • {adm.email}
                    </p>
                  </div>
                </div>

                {!isRoot && (
                  <Button
                    variant="danger"
                    size="sm"
                    icon={Trash2}
                    onClick={() => handleDeleteAdmin(adm.id, loginId, name)}
                  >
                    Remove
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* 3. Reward & Penalty Scoring Rules Card */}
      <Card>
        <div className="flex items-center gap-3 mb-6 pb-4 border-b border-slate-100 dark:border-slate-700">
          <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
            <Award className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-bold text-base text-slate-900 dark:text-white">Reward & Penalty Thresholds</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Persisted parameters governing monthly student reward points</p>
          </div>
        </div>

        <form onSubmit={handleSaveRules} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
                Maximum Monthly Reward
              </label>
              <div className="relative">
                <input
                  type="number"
                  value={maxReward}
                  onChange={(e) => setMaxReward(Number(e.target.value))}
                  className="w-full pl-4 pr-16 py-2.5 text-sm font-bold bg-slate-50 dark:bg-slate-700/60 rounded-xl border border-slate-200 dark:border-slate-600 focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-white"
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">Points</span>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
                Weekly Queue Violation Penalty
              </label>
              <div className="relative">
                <input
                  type="number"
                  value={weeklyDeduction}
                  onChange={(e) => setWeeklyDeduction(Number(e.target.value))}
                  className="w-full pl-4 pr-16 py-2.5 text-sm font-bold bg-slate-50 dark:bg-slate-700/60 rounded-xl border border-slate-200 dark:border-slate-600 focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-white"
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">Points</span>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
                Minimum Queue Score for Reward
              </label>
              <div className="relative">
                <input
                  type="number"
                  value={minScore}
                  onChange={(e) => setMinScore(Number(e.target.value))}
                  className="w-full pl-4 pr-16 py-2.5 text-sm font-bold bg-slate-50 dark:bg-slate-700/60 rounded-xl border border-slate-200 dark:border-slate-600 focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-white"
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">/ 100</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-100 dark:border-slate-700">
            <Button
              type="button"
              variant="outline"
              icon={Gift}
              disabled={distributingRewards}
              onClick={handleDistributeRewards}
            >
              {distributingRewards ? 'Distributing...' : `Run Monthly Reward Cycle (${new Date().toISOString().slice(0, 7)})`}
            </Button>
            <Button type="submit" variant="primary" icon={Save}>
              Save Scoring Rules
            </Button>
          </div>
          {rewardCycles?.length > 0 && (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Latest cycle: <strong>{rewardCycles[0].cycle_month}</strong> — awarded {rewardCycles[0].points_per_student} pts to {rewardCycles[0].awarded_count} student(s).
            </div>
          )}
        </form>
      </Card>

      {/* 3b. Kiosk Display Node Tokens Card */}
      <Card>
        <div className="flex items-center gap-3 mb-6 pb-4 border-b border-slate-100 dark:border-slate-700">
          <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">
            <Tv className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-bold text-base text-slate-900 dark:text-white">HDMI / Kiosk Display Node Tokens</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Issue revocable, camera-scoped tokens for unattended Monitor 2 displays without exposing Admin logins
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateDisplayToken} className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-4">
          <input
            type="text"
            required
            placeholder="Monitor label (e.g. Lobby Display)"
            value={tokenLabel}
            onChange={(e) => setTokenLabel(e.target.value)}
            className="sm:col-span-2 px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
          />
          <select
            value={tokenCamId}
            onChange={(e) => setTokenCamId(e.target.value)}
            className="px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
          >
            {(cameras.length ? cameras : [{ id: 'CAM-01', name: 'CAM-01' }]).map((c) => (
              <option key={c.id} value={c.id}>{c.id}</option>
            ))}
          </select>
          <div className="flex gap-2">
            <input
              type="number"
              min={1}
              max={720}
              value={tokenHours}
              onChange={(e) => setTokenHours(Number(e.target.value))}
              className="w-20 px-2 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              title="Expiry hours"
            />
            <Button type="submit" variant="primary" size="sm" icon={Key} className="flex-1">
              Issue
            </Button>
          </div>
        </form>

        {generatedTokenInfo?.rawToken && (
          <div className="mb-4 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs space-y-2">
            <div className="font-bold text-emerald-800 dark:text-emerald-300">
              One-Time Kiosk URL (copy now — token hash only is stored on server):
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 p-2 rounded bg-white dark:bg-slate-900 font-mono text-[11px] truncate">
                {`${window.location.origin}/display/cctv/${generatedTokenInfo.tokenRecord.camera_id}#kiosk=${generatedTokenInfo.rawToken}`}
              </code>
              <Button
                type="button"
                size="sm"
                variant="outline"
                icon={Copy}
                onClick={() => {
                  navigator.clipboard.writeText(
                    `${window.location.origin}/display/cctv/${generatedTokenInfo.tokenRecord.camera_id}#kiosk=${generatedTokenInfo.rawToken}`
                  );
                  addToast('Kiosk display URL copied to clipboard.', 'success', 'Copied');
                }}
              >
                Copy URL
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          {(displayTokens || []).map((t) => (
            <div key={t.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs">
              <div>
                <span className="font-bold text-slate-900 dark:text-white">{t.label}</span>
                <span className="ml-2 font-mono text-blue-600">{t.camera_id}</span>
                <span className="ml-2 text-slate-400">
                  {t.revoked_at ? 'Revoked' : `Expires ${new Date(t.expires_at).toLocaleString()}`}
                </span>
              </div>
              {!t.revoked_at && (
                <Button size="sm" variant="danger" icon={Trash2} onClick={() => revokeDisplayToken(t.id)}>
                  Revoke
                </Button>
              )}
            </div>
          ))}
        </div>
      </Card>

      {/* 4. Multi-Database Health, Independent Quotas & Backup */}
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-100 dark:border-slate-700">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
              <Database className="w-6 h-6" />
            </div>
            <div>
              <h2 className="font-bold text-base text-slate-900 dark:text-white">Multi-Database Health & Quotas</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Independent free-tier monitoring (Supabase 500 MB + MongoDB Atlas M0 512 MB)
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" icon={RefreshCw} onClick={fetchDbHealth} disabled={healthLoading}>
              Refresh Health
            </Button>
            <Button variant="outline" size="sm" icon={Activity} onClick={handleRecoverMongo} disabled={healthLoading}>
              Recover MongoDB
            </Button>
            <Button variant="primary" size="sm" icon={Download} onClick={handleExportBackup}>
              Export Backup
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold text-sm text-slate-900 dark:text-white">Supabase PostgreSQL (Primary)</span>
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                dbHealth?.supabase?.status === 'healthy'
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400'
                  : 'bg-amber-50 text-amber-700'
              }`}>
                {dbHealth?.supabase?.status || 'checking'} {dbHealth?.supabase?.latencyMs ? `• ${dbHealth.supabase.latencyMs}ms` : ''}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Storage: {dbHealth?.supabase?.quota ? `${dbHealth.supabase.quota.usedMb} / ${dbHealth.supabase.quota.limitMb} MB (${dbHealth.supabase.quota.utilizationPct}%)` : '—'}
            </p>
            {dbHealth?.supabase?.egress && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Est. Egress ({dbHealth.supabase.egress.month}): {dbHealth.supabase.egress.estimatedMb} / 5632 MB ({dbHealth.supabase.egress.utilizationPct}%) • Cache Hits: {dbHealth.supabase.egress.cacheHits}
              </p>
            )}
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold text-sm text-slate-900 dark:text-white">MongoDB Atlas M0 (Documents)</span>
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                dbHealth?.mongodb?.status === 'healthy'
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400'
                  : 'bg-amber-50 text-amber-700'
              }`}>
                {dbHealth?.mongodb?.status || 'checking'} {dbHealth?.mongodb?.latencyMs ? `• ${dbHealth.mongodb.latencyMs}ms` : ''}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Storage: {dbHealth?.mongodb?.quota ? `${dbHealth.mongodb.quota.usedMb} / ${dbHealth.mongodb.quota.limitMb} MB (${dbHealth.mongodb.quota.utilizationPct}%)` : dbHealth?.mongodb?.error || '—'}
            </p>
          </div>
        </div>
      </Card>

      {/* Add Admin Modal */}
      <Modal
        isOpen={newAdminModal}
        onClose={() => setNewAdminModal(false)}
        title="Add New Administrator Account"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateAdmin} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Admin Login ID *</label>
            <input
              type="text"
              required
              value={newAdminForm.id}
              onChange={(e) => setNewAdminForm((p) => ({ ...p, id: e.target.value }))}
              placeholder="e.g. 212224040150 or admin_dean"
              className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Administrator Name *</label>
            <input
              type="text"
              required
              value={newAdminForm.name}
              onChange={(e) => setNewAdminForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Prof. Anand Kumar"
              className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Email Address</label>
            <input
              type="email"
              value={newAdminForm.email}
              onChange={(e) => setNewAdminForm((p) => ({ ...p, email: e.target.value }))}
              placeholder="e.g. anand.discipline@saveetha.ac.in"
              className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Login Password *</label>
            <input
              type="password"
              required
              minLength={6}
              value={newAdminForm.password}
              onChange={(e) => setNewAdminForm((p) => ({ ...p, password: e.target.value }))}
              placeholder="Minimum 6 characters"
              className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700">
            <Button variant="ghost" type="button" onClick={() => setNewAdminModal(false)}>Cancel</Button>
            <Button variant="primary" type="submit" icon={UserPlus}>Create Admin</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
