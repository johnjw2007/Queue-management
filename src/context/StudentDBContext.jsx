import React, { useState, useEffect, useCallback } from 'react';
import { supabase, isCloudConfigured } from '../utils/supabaseClient';
import { apiRequest, resolveMediaUrl } from '../utils/apiClient';
import { useAuth } from '../hooks/useAuth';
import { StudentDBContext } from './contexts';

const DEFAULT_ZONE_CONFIG = {
  zoneX: 15,
  zoneY: 40,
  zoneWidth: 70,
  zoneHeight: 55,
  penaltyPoints: 15,
  penaltyTime: 5,
};

function createDeptMap(departments) {
  const map = new Map();
  departments.forEach((d) => map.set(d.id, d));
  return map;
}

function mapStudentRow(s, deptMap, faceMap) {
  const face = faceMap?.get(s.id);
  return {
    id: s.id,
    username: s.username || s.register_number,
    name: s.name,
    registerNumber: s.register_number,
    departmentId: s.department_id,
    department: deptMap.get(s.department_id)?.name || s.departments?.name || s.department_id,
    email: s.email,
    phone: s.phone,
    avatar: resolveMediaUrl(s.avatar_url),
    facePhoto: resolveMediaUrl(face?.photo_path || s.avatar_url) || null,
    faceDescriptor: face?.descriptor?.length ? face.descriptor : null,
    queueScore: Number(s.queue_score ?? 80),
    monthlyRewardPoints: Number(s.monthly_reward_points ?? 0),
    maxMonthlyReward: Number(s.max_monthly_reward ?? 50),
    weeklyDeduction: Number(s.weekly_deduction ?? 0),
    isEligibleForReward: Boolean(s.is_eligible_for_reward ?? Number(s.queue_score ?? 80) >= 90),
    currentQueueStatus: s.current_queue_status || 'Proper Queue',
    joinDate: s.join_date,
  };
}

function mapCameraRow(c) {
  return {
    id: c.id,
    name: c.name,
    location: c.location,
    streamType: c.stream_type || 'webcam',
    streamUrl: c.stream_url || null,
    isOnline: c.is_active ?? true,
    fps: c.fps || 30,
    confidence: Number(c.confidence) || 98.5,
    status: 'Normal',
    queueStatus: 'Proper Queue',
    peopleCount: 0,
    virtualLineActive: true,
    lastIncident: 'None today',
    zoneX: c.zone_x ?? DEFAULT_ZONE_CONFIG.zoneX,
    zoneY: c.zone_y ?? DEFAULT_ZONE_CONFIG.zoneY,
    zoneWidth: c.zone_width ?? DEFAULT_ZONE_CONFIG.zoneWidth,
    zoneHeight: c.zone_height ?? DEFAULT_ZONE_CONFIG.zoneHeight,
    penaltyPoints: c.penalty_points ?? DEFAULT_ZONE_CONFIG.penaltyPoints,
    penaltyTime: c.penalty_time ?? DEFAULT_ZONE_CONFIG.penaltyTime,
  };
}

export function StudentDBProvider({ children }) {
  const { user, updateStudentPoints } = useAuth();

  const [departments, setDepartments] = useState([]);
  const [students, setStudents] = useState([]);
  const [violations, setViolations] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [adminsList, setAdminsList] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [displayTokens, setDisplayTokens] = useState([]);
  const [rewardCycles, setRewardCycles] = useState([]);
  const [settings, setSettings] = useState({
    maxMonthlyReward: 50,
    weeklyDeduction: 15,
    minScoreForReward: 90,
    violationCooldownSec: 12,
  });
  const [perks, setPerks] = useState([]);
  const [redemptions, setRedemptions] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [cloudConnected, setCloudConnected] = useState(false);
  const [loading, setLoading] = useState(false);

  const fetchCloudData = useCallback(async () => {
    if (!user) {
      setStudents([]);
      setViolations([]);
      setCameras([]);
      setAdminsList([]);
      setAppeals([]);
      setDisplayTokens([]);
      setRewardCycles([]);
      setNotifications([]);
      setRedemptions([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      if (user.role === 'admin') {
        const data = await apiRequest('/api/admin/overview');
        const depts = data.departments || [];
        const deptMap = createDeptMap(depts);
        const faceMap = new Map((data.faceData || []).map((f) => [f.student_id, f]));

        setDepartments(depts);
        setCameras((data.cameras || []).map(mapCameraRow));
        setStudents((data.students || []).map((s) => mapStudentRow(s, deptMap, faceMap)));
        setViolations(data.violations || []);
        setAdminsList((data.admins || []).map((a) => ({ ...a, avatar_url: resolveMediaUrl(a.avatar_url) })));
        setAppeals(data.appeals || []);
        setDisplayTokens(data.displayTokens || []);
        setRewardCycles(data.rewardCycles || []);
        setPerks(data.perks || []);
        if (data.settings) {
          setSettings({
            maxMonthlyReward: data.settings.max_monthly_reward ?? 50,
            weeklyDeduction: data.settings.weekly_deduction ?? 15,
            minScoreForReward: data.settings.min_score_for_reward ?? 90,
            violationCooldownSec: data.settings.violation_cooldown_sec ?? 12,
          });
        }
        setCloudConnected(true);
      } else if (user.role === 'student') {
        const data = await apiRequest('/api/student/dashboard');
        const deptMap = new Map();
        if (data.student?.department_id) {
          deptMap.set(data.student.department_id, {
            id: data.student.department_id,
            name: data.student.departments?.name || data.student.department_id,
          });
        }
        setStudents(data.student ? [mapStudentRow(data.student, deptMap)] : []);
        setViolations(data.violations || []);
        setNotifications(data.notifications || []);
        setPerks(data.perks || []);
        setRedemptions(data.redemptions || []);
        setAppeals(data.appeals || []);
        setCloudConnected(true);
      }
    } catch (err) {
      console.warn('[QueueSense API] Sync failed:', err.message);
      setCloudConnected(false);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchCloudData();
  }, [fetchCloudData]);

  useEffect(() => {
    if (!isCloudConfigured || !user) return;

    let refreshTimer = null;
    const scheduleRefresh = () => {
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        fetchCloudData();
      }, 2500);
    };

    const channel = supabase
      .channel(`queuesense-live-${user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'violations' }, (payload) => {
        if (payload?.new) {
          setViolations((prev) => [payload.new, ...prev.filter((v) => v.id !== payload.new.id)]);
        } else {
          scheduleRefresh();
        }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'students' }, (payload) => {
        if (payload?.new?.id) {
          setStudents((prev) =>
            prev.map((s) =>
              s.id === payload.new.id
                ? {
                    ...s,
                    queueScore: Number(payload.new.queue_score ?? s.queueScore),
                    weeklyDeduction: Number(payload.new.weekly_deduction ?? s.weeklyDeduction),
                    monthlyRewardPoints: Number(payload.new.monthly_reward_points ?? s.monthlyRewardPoints),
                    currentQueueStatus: payload.new.current_queue_status ?? s.currentQueueStatus,
                    isEligibleForReward: Number(payload.new.queue_score ?? s.queueScore) >= 90,
                  }
                : s
            )
          );
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
        if (user.role === 'student') scheduleRefresh();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'violation_appeals' }, () => {
        scheduleRefresh();
      })
      .subscribe();

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      supabase.removeChannel(channel);
    };
  }, [user, fetchCloudData]);

  // ─── Admin Operations ──────────────────────────────────────────────────────
  const addStudent = async (studentData) => {
    const res = await apiRequest('/api/admin/students', {
      method: 'POST',
      body: JSON.stringify(studentData),
    });
    await fetchCloudData();
    return res.student;
  };

  const updateStudent = async (id, updates) => {
    const res = await apiRequest(`/api/admin/students/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
    await fetchCloudData();
    return res.student;
  };

  const resetStudentPassword = async (id, newPassword) => {
    await apiRequest(`/api/admin/students/${id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    });
  };

  const deleteStudent = async (id) => {
    await apiRequest(`/api/admin/students/${id}`, { method: 'DELETE' });
    setStudents((prev) => prev.filter((s) => s.id !== id));
  };

  const saveFaceDescriptor = async (id, descriptor) => {
    await apiRequest(`/api/admin/students/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ faceDescriptor: descriptor }),
    });
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, faceDescriptor: descriptor } : s)));
  };

  const updateCamera = async (cameraId, updates) => {
    setCameras((prev) => prev.map((c) => (c.id === cameraId ? { ...c, ...updates } : c)));
    await apiRequest(`/api/admin/cameras/${cameraId}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  };

  const getCameraZoneConfig = useCallback(
    (cameraId = 'CAM-01') => {
      const cam = cameras.find((c) => c.id === cameraId);
      if (!cam) return DEFAULT_ZONE_CONFIG;
      return {
        zoneX: cam.zoneX ?? DEFAULT_ZONE_CONFIG.zoneX,
        zoneY: cam.zoneY ?? DEFAULT_ZONE_CONFIG.zoneY,
        zoneWidth: cam.zoneWidth ?? DEFAULT_ZONE_CONFIG.zoneWidth,
        zoneHeight: cam.zoneHeight ?? DEFAULT_ZONE_CONFIG.zoneHeight,
        penaltyPoints: cam.penaltyPoints ?? DEFAULT_ZONE_CONFIG.penaltyPoints,
        penaltyTime: cam.penaltyTime ?? DEFAULT_ZONE_CONFIG.penaltyTime,
      };
    },
    [cameras]
  );

  const updateZoneConfig = useCallback(async (newConfig, cameraId = 'CAM-01') => {
    setCameras((prev) => prev.map((c) => (c.id === cameraId ? { ...c, ...newConfig } : c)));
    try {
      await apiRequest(`/api/admin/cameras/${cameraId}`, {
        method: 'PUT',
        body: JSON.stringify(newConfig),
      });
    } catch (err) {
      console.warn('[QueueSense] Zone sync failed:', err.message);
    }
  }, []);

  const saveSettings = async (newSettings) => {
    const res = await apiRequest('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(newSettings),
    });
    if (res.settings) {
      setSettings({
        maxMonthlyReward: res.settings.max_monthly_reward,
        weeklyDeduction: res.settings.weekly_deduction,
        minScoreForReward: res.settings.min_score_for_reward,
        violationCooldownSec: res.settings.violation_cooldown_sec,
      });
    }
    return res.settings;
  };

  const addAdmin = async (newAdminData) => {
    const res = await apiRequest('/api/admin/admins', {
      method: 'POST',
      body: JSON.stringify({
        loginId: newAdminData.id || newAdminData.loginId,
        name: newAdminData.name,
        email: newAdminData.email,
        department: newAdminData.department,
        password: newAdminData.password,
      }),
    });
    await fetchCloudData();
    return res.admin;
  };

  const deleteAdmin = async (adminId) => {
    await apiRequest(`/api/admin/admins/${adminId}`, { method: 'DELETE' });
    setAdminsList((prev) => prev.filter((a) => a.id !== adminId));
    return true;
  };

  const recordViolation = async ({ studentId, cameraId, reason, evidence = {} }) => {
    const res = await apiRequest('/api/violations', {
      method: 'POST',
      body: JSON.stringify({
        studentId,
        cameraId: cameraId || 'CAM-01',
        reason: reason || 'Queue Cut-In / Line Cross',
        evidence,
      }),
    });
    await fetchCloudData();
    return res.violation;
  };

  const createDisplayToken = async ({ label, cameraId, expiresInHours = 24 }) => {
    const res = await apiRequest('/api/admin/display-tokens', {
      method: 'POST',
      body: JSON.stringify({ label, cameraId, expiresInHours }),
    });
    await fetchCloudData();
    return res;
  };

  const revokeDisplayToken = async (tokenId) => {
    await apiRequest(`/api/admin/display-tokens/${tokenId}`, { method: 'DELETE' });
    await fetchCloudData();
  };

  const resolveAppeal = async (appealId, decision, reviewNote = '') => {
    const res = await apiRequest(`/api/admin/appeals/${appealId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision, reviewNote }),
    });
    await fetchCloudData();
    return res;
  };

  const distributeMonthlyRewards = async (cycleMonth) => {
    const res = await apiRequest('/api/admin/rewards/distribute', {
      method: 'POST',
      body: JSON.stringify(cycleMonth ? { cycleMonth } : {}),
    });
    await fetchCloudData();
    return res.cycle;
  };

  // ─── Student Operations ────────────────────────────────────────────────────
  const redeemPerk = async (perkId) => {
    const res = await apiRequest('/api/student/perks/redeem', {
      method: 'POST',
      body: JSON.stringify({ perkId }),
    });
    if (user?.id) {
      updateStudentPoints(user.id, res.newBalance);
    }
    await fetchCloudData();
    return res;
  };

  const submitAppeal = async (violationId, reason) => {
    const res = await apiRequest('/api/student/appeals', {
      method: 'POST',
      body: JSON.stringify({ violationId, reason }),
    });
    await fetchCloudData();
    return res.appeal;
  };

  const markNotificationRead = async (notifId) => {
    await apiRequest(`/api/student/notifications/${notifId}/read`, { method: 'PATCH' });
    setNotifications((prev) => prev.map((n) => (n.id === notifId ? { ...n, is_read: true } : n)));
  };

  const markAllNotificationsRead = async () => {
    await apiRequest('/api/student/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
  };

  const getDepartmentStats = useCallback(() => {
    const deptMap = createDeptMap(departments);
    const counts = new Map();

    students.forEach((s) => {
      const dId = s.departmentId || 'DEPT_UNKNOWN';
      if (!counts.has(dId)) {
        counts.set(dId, {
          departmentId: dId,
          departmentName: deptMap.get(dId)?.name || s.department || 'Other',
          departmentCode: deptMap.get(dId)?.code || 'GEN',
          uniqueStudentIds: new Set(),
          totalScore: 0,
          totalDeductions: 0,
          eligibleCount: 0,
        });
      }
      const entry = counts.get(dId);
      entry.uniqueStudentIds.add(s.id);
      entry.totalScore += s.queueScore || 0;
      entry.totalDeductions += s.weeklyDeduction || 0;
      if ((s.queueScore || 0) >= 90) entry.eligibleCount += 1;
    });

    departments.forEach((d) => {
      if (!counts.has(d.id)) {
        counts.set(d.id, {
          departmentId: d.id,
          departmentName: d.name,
          departmentCode: d.code,
          uniqueStudentIds: new Set(),
          totalScore: 0,
          totalDeductions: 0,
          eligibleCount: 0,
        });
      }
    });

    const result = Array.from(counts.values()).map((entry) => {
      const studentCount = entry.uniqueStudentIds.size;
      return {
        departmentId: entry.departmentId,
        name: entry.departmentName,
        code: entry.departmentCode,
        totalStudents: studentCount,
        avgScore: studentCount > 0 ? Number((entry.totalScore / studentCount).toFixed(1)) : 0,
        totalDeductions: entry.totalDeductions,
        eligibleCount: entry.eligibleCount,
      };
    });

    result.sort((a, b) => b.totalStudents - a.totalStudents || b.avgScore - a.avgScore);
    return {
      departmentList: result,
      topDepartment: result.length > 0 ? result[0] : null,
    };
  }, [departments, students]);

  return (
    <StudentDBContext.Provider
      value={{
        students,
        departments,
        violations,
        cameras,
        adminsList,
        appeals,
        displayTokens,
        rewardCycles,
        settings,
        perks,
        redemptions,
        notifications,
        cloudConnected,
        loading,
        addStudent,
        updateStudent,
        resetStudentPassword,
        deleteStudent,
        saveFaceDescriptor,
        updateCamera,
        getCameraZoneConfig,
        updateZoneConfig,
        saveSettings,
        addAdmin,
        deleteAdmin,
        recordViolation,
        createDisplayToken,
        revokeDisplayToken,
        resolveAppeal,
        distributeMonthlyRewards,
        redeemPerk,
        submitAppeal,
        markNotificationRead,
        markAllNotificationsRead,
        getDepartmentStats,
        fetchCloudData,
      }}
    >
      {children}
    </StudentDBContext.Provider>
  );
}
