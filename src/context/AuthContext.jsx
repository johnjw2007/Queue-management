import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../utils/supabaseClient';
import { apiRequest, getStoredTokens, setStoredTokens, resolveMediaUrl } from '../utils/apiClient';
import { AuthContext } from './contexts';

function mapUserState(profile, student = null) {
  if (!profile) return null;
  if (profile.role === 'student' && student) {
    return {
      id: profile.id,
      role: 'student',
      name: student.name || profile.full_name,
      email: student.email || profile.email,
      avatar: resolveMediaUrl(student.avatar_url || profile.avatar_url),
      registerNumber: student.register_number,
      username: student.username,
      departmentId: student.department_id,
      department: student.departments?.name || profile.department || student.department_id,
      phone: student.phone,
      queueScore: Number(student.queue_score ?? 80),
      monthlyRewardPoints: Number(student.monthly_reward_points ?? 0),
      maxMonthlyReward: Number(student.max_monthly_reward ?? 50),
      weeklyDeduction: Number(student.weekly_deduction ?? 0),
      isEligibleForReward: Boolean(student.is_eligible_for_reward ?? Number(student.queue_score ?? 80) >= 90),
      currentQueueStatus: student.current_queue_status || 'Proper Queue',
      joinDate: student.join_date,
      mustChangePassword: Boolean(profile.must_change_password),
      institution: profile.institution || 'Saveetha Engineering College',
    };
  }

  return {
    id: profile.id,
    loginId: profile.login_id,
    role: profile.role,
    name: profile.full_name,
    email: profile.email,
    avatar: resolveMediaUrl(profile.avatar_url),
    department: profile.department || 'Campus Security & Discipline',
    institution: profile.institution || 'Saveetha Engineering College',
    mustChangePassword: Boolean(profile.must_change_password),
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  const restoreSession = useCallback(async () => {
    const tokens = getStoredTokens();
    if (!tokens?.accessToken) {
      setUser(null);
      setAuthLoading(false);
      return;
    }

    try {
      if (tokens.refreshToken) {
        await supabase.auth.setSession({
          access_token: tokens.accessToken,
          refresh_token: tokens.refreshToken,
        }).catch(() => {});
      }
      const data = await apiRequest('/api/auth/me');
      setUser(mapUserState(data.profile, data.student));
    } catch {
      setStoredTokens(null);
      await supabase.auth.signOut().catch(() => {});
      setUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    restoreSession();
  }, [restoreSession]);

  const login = async (role, identifier, password, remember = false) => {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ role, identifier, password }),
    });

    setStoredTokens(data.session, remember);

    if (data.session?.accessToken && data.session?.refreshToken) {
      await supabase.auth.setSession({
        access_token: data.session.accessToken,
        refresh_token: data.session.refreshToken,
      }).catch(() => {});
    }

    const mapped = mapUserState(data.profile, data.student);
    setUser(mapped);
    return mapped;
  };

  const logout = async () => {
    const tokens = getStoredTokens();
    if (tokens?.accessToken) {
      await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    }
    setStoredTokens(null);
    setUser(null);
    await supabase.auth.signOut().catch(() => {});
  };

  const changePassword = async (newPassword) => {
    await apiRequest('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    });
    setUser((prev) => (prev ? { ...prev, mustChangePassword: false } : prev));
  };

  const updateAdminProfile = async (updates) => {
    if (!user?.id) return null;
    const payload = {
      loginId: updates.loginId || updates.id,
      name: updates.name,
      email: updates.email,
      department: updates.department,
      avatarUrl: updates.avatar,
      ...(updates.password ? { password: updates.password } : {}),
    };
    const data = await apiRequest(`/api/admin/admins/${user.id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (data?.admin) {
      setUser((prev) => ({
        ...prev,
        loginId: data.admin.login_id,
        name: data.admin.full_name,
        email: data.admin.email,
        department: data.admin.department,
        avatar: data.admin.avatar_url,
      }));
    }
    return data?.admin;
  };

  const updateStudentPoints = (studentId, newPoints, newScore) => {
    if (user && user.id === studentId) {
      setUser((prev) => ({
        ...prev,
        monthlyRewardPoints: newPoints ?? prev.monthlyRewardPoints,
        queueScore: newScore ?? prev.queueScore,
        isEligibleForReward: (newScore ?? prev.queueScore) >= 90,
      }));
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        authLoading,
        login,
        logout,
        changePassword,
        updateAdminProfile,
        updateStudentPoints,
        restoreSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
