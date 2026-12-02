import React, { useState, useEffect, useCallback } from 'react';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Modal } from '../../components/common/Modal';
import { useToast } from '../../context/ToastContext';
import { useStudentDB } from '../../context/StudentDBContext';
import { apiRequest } from '../../utils/apiClient';
import reportsData from '../../data/reports.json';
import {
  Download,
  Eye,
  Calendar,
  HardDrive,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Database,
  RefreshCw,
  Shield,
} from 'lucide-react';

export function ReportsPage() {
  const { addToast } = useToast();
  const { students, violations, appeals, resolveAppeal, getDepartmentStats } = useStudentDB();
  const [selectedReport, setSelectedReport] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  // Appeals review state
  const [reviewNoteMap, setReviewNoteMap] = useState({});
  const [resolvingId, setResolvingId] = useState(null);

  // Unified Registry & Audit Logs state
  const [registryEntries, setRegistryEntries] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loadingRegistry, setLoadingRegistry] = useState(false);
  const [unifiedInspect, setUnifiedInspect] = useState(null);

  const penalizedStudents = students.filter((s) => s.weeklyDeduction > 0 || s.queueScore < 90);
  const { topDepartment } = getDepartmentStats();

  const loadRegistryAndAudits = useCallback(async () => {
    setLoadingRegistry(true);
    try {
      const [regRes, auditRes] = await Promise.all([
        apiRequest('/api/admin/registry?limit=25'),
        apiRequest('/api/admin/audit-logs?limit=25'),
      ]);
      setRegistryEntries(regRes.entries || []);
      setAuditLogs(auditRes.logs || []);
    } catch {
      // ignore initial offline load
    } finally {
      setLoadingRegistry(false);
    }
  }, []);

  useEffect(() => {
    loadRegistryAndAudits();
  }, [loadRegistryAndAudits]);

  const handleInspectUnified = async (entry) => {
    try {
      const data = await apiRequest(`/api/admin/unified/${entry.entity_type}/${entry.entity_id}`);
      setUnifiedInspect(data);
    } catch (err) {
      addToast(err.message || 'Could not inspect unified record.', 'danger', 'Error');
    }
  };

  const handleResolveAppeal = async (appealId, decision) => {
    setResolvingId(appealId);
    try {
      const res = await resolveAppeal(appealId, decision, reviewNoteMap[appealId] || '');
      addToast(
        decision === 'approved'
          ? `Appeal approved! +${res.refundedPoints} score points restored.`
          : 'Appeal rejected and student notified.',
        decision === 'approved' ? 'success' : 'info',
        'Appeal Resolved'
      );
      loadRegistryAndAudits();
    } catch (err) {
      addToast(err.message || 'Could not resolve appeal.', 'danger', 'Error');
    } finally {
      setResolvingId(null);
    }
  };

  const handleDownload = (title) => {
    addToast(`Generating and downloading compliance report: "${title}"...`, 'info', 'Generating Report');

    try {
      let csvContent = 'data:text/csv;charset=utf-8,';
      csvContent += '=====================================================\r\n';
      csvContent += 'QUEUESENSE AI - CAMPUS COMPLIANCE & PENALTY AUDIT REPORT\r\n';
      csvContent += `Report Title: ${title}\r\n`;
      csvContent += `Generated On: ${new Date().toLocaleString()}\r\n`;
      csvContent += `Total Students Evaluated: ${students.length}\r\n`;
      csvContent += `Total Penalized Students: ${penalizedStudents.length}\r\n`;
      csvContent += '=====================================================\r\n\r\n';

      csvContent += 'STUDENTS WITH POINT DEDUCTIONS & LINE INFRACTIONS:\r\n';
      csvContent += 'Student ID,Student Name,Register Number,Department,Queue Score,Weekly Deduction (Pts),Monthly Reward Pts,Status\r\n';

      penalizedStudents.forEach((stu) => {
        csvContent += `"${stu.id}","${stu.name}","${stu.registerNumber}","${stu.department}",${stu.queueScore},"-${stu.weeklyDeduction || 15} Pts",${stu.monthlyRewardPoints},"${stu.currentQueueStatus}"\r\n`;
      });

      if (penalizedStudents.length === 0) {
        csvContent += 'No active student point deductions recorded.\r\n';
      }

      csvContent += '\r\n\r\nRECENT CCTV LINE VIOLATIONS LOG:\r\n';
      csvContent += 'Violation ID,Student Name,Register Number,Camera Node,Points Deducted,Timestamp,Infraction Reason\r\n';

      violations.slice(0, 50).forEach((v) => {
        csvContent += `"${v.id}","${v.student_name}","${v.register_number || 'N/A'}","${v.camera_name || 'CAM-01'}","-${v.penalty_points || 15} Pts","${new Date(v.occurred_at || v.timestamp).toLocaleString()}","${v.reason}"\r\n`;
      });

      const encodedUri = encodeURI(csvContent);
      const link = document.createElement('a');
      link.setAttribute('href', encodedUri);
      link.setAttribute('download', `QueueSense_Discipline_Report_${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setTimeout(() => {
        addToast(`Report downloaded with ${penalizedStudents.length} penalized student records!`, 'success', 'Download Complete');
      }, 400);
    } catch {
      addToast('Failed to generate report download.', 'danger', 'Error');
    }
  };

  const handlePreview = (report) => {
    setSelectedReport(report);
    setPreviewOpen(true);
  };

  const pendingAppeals = (appeals || []).filter((a) => a.status === 'pending');

  return (
    <div className="space-y-6 pb-12">
      <div>
        <h1 className="text-2xl font-black text-slate-900 dark:text-white">Audit, Appeals & Cross-DB Reports</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Compliance exports, student violation appeal review, and unified Supabase + MongoDB Atlas registry
        </p>
      </div>

      {/* Penalized Students Live Banner */}
      <Card className="border-amber-200 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center font-bold">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                {penalizedStudents.length} Student{penalizedStudents.length !== 1 ? 's' : ''} Flagged with Deductions
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                All downloaded reports dynamically compile students with active point deductions.
              </p>
            </div>
          </div>
          <Button variant="primary" size="sm" icon={Download} onClick={() => handleDownload('Campus_Full_Penalty_Audit')}>
            Export Penalty Roster (CSV)
          </Button>
        </div>
      </Card>

      {/* Report Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {reportsData.map((rep) => (
          <Card key={rep.id} className="flex flex-col justify-between relative">
            <div>
              <div className="flex items-center justify-between mb-4">
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800">
                  {rep.period} Report
                </span>
                <span className="text-xs text-slate-400 font-mono flex items-center gap-1">
                  <HardDrive className="w-3 h-3" /> {rep.fileSize}
                </span>
              </div>

              <h3 className="font-extrabold text-base text-slate-900 dark:text-white mb-2">{rep.title}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mb-6">
                <Calendar className="w-3.5 h-3.5" /> {rep.date}
              </p>

              <div className="space-y-2.5 p-3 rounded-2xl bg-slate-50 dark:bg-slate-700/40 text-xs mb-6">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Students Tracked:</span>
                  <span className="font-bold text-slate-900 dark:text-white">{students.length} Enrolled</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Penalized Students:</span>
                  <span className="font-bold text-red-600 dark:text-red-400">{penalizedStudents.length} Students</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Top Department:</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    {topDepartment?.name || 'Computer Science'} ({topDepartment?.totalStudents || 0})
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="flex-1" icon={Eye} onClick={() => handlePreview(rep)}>
                Preview
              </Button>
              <Button variant="primary" size="sm" className="flex-1" icon={Download} onClick={() => handleDownload(rep.title)}>
                Download Report
              </Button>
            </div>
          </Card>
        ))}
      </div>

      {/* Violation Appeals Review Queue */}
      <Card>
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100 dark:border-slate-700">
          <div>
            <h2 className="font-bold text-base text-slate-900 dark:text-white">Student Violation Appeals ({pendingAppeals.length} Pending)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Approving an appeal atomically refunds deducted points in Supabase and logs resolution in MongoDB Atlas
            </p>
          </div>
        </div>

        {(appeals || []).length === 0 ? (
          <p className="text-xs text-slate-400 py-4">No student violation appeals submitted yet.</p>
        ) : (
          <div className="space-y-3">
            {appeals.map((a) => {
              const studentObj = students.find((s) => s.id === a.student_id);
              return (
                <div key={a.id} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-white">
                        {studentObj?.name || a.student_id}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        a.status === 'approved'
                          ? 'bg-emerald-50 text-emerald-700'
                          : a.status === 'rejected'
                          ? 'bg-red-50 text-red-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}>
                        {a.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{a.reason}</p>
                    <p className="text-[11px] text-slate-400 font-mono mt-1">
                      Violation: {a.violation_id} • {new Date(a.created_at).toLocaleString()}
                    </p>
                  </div>

                  {a.status === 'pending' && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        placeholder="Optional review note..."
                        value={reviewNoteMap[a.id] || ''}
                        onChange={(e) => setReviewNoteMap((m) => ({ ...m, [a.id]: e.target.value }))}
                        className="px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      />
                      <Button
                        size="sm"
                        variant="primary"
                        icon={CheckCircle2}
                        disabled={resolvingId === a.id}
                        onClick={() => handleResolveAppeal(a.id, 'approved')}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        icon={XCircle}
                        disabled={resolvingId === a.id}
                        onClick={() => handleResolveAppeal(a.id, 'rejected')}
                      >
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Unified Cross-DB Storage Registry & Audit Explorer */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100 dark:border-slate-700">
            <div className="flex items-center gap-2">
              <Database className="w-5 h-5 text-blue-600" />
              <div>
                <h2 className="font-bold text-sm text-slate-900 dark:text-white">Unified Storage Registry</h2>
                <p className="text-[11px] text-slate-400">Central metadata index mapping records across Supabase & MongoDB</p>
              </div>
            </div>
            <Button variant="outline" size="sm" icon={RefreshCw} onClick={loadRegistryAndAudits} disabled={loadingRegistry}>
              Refresh
            </Button>
          </div>

          {registryEntries.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">No cross-database records indexed yet.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {registryEntries.map((entry) => (
                <div key={entry.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-white truncate">
                      {entry.entity_type} • <span className="font-mono text-blue-600">{entry.entity_id.slice(0, 12)}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      Store: <strong>{entry.primary_store}</strong> ({entry.payload_bytes} B)
                      {entry.mongo_collection ? ` • Mongo: ${entry.mongo_collection}` : ''}
                    </div>
                  </div>
                  <Button variant="outline" size="sm" icon={Eye} onClick={() => handleInspectUnified(entry)}>
                    Inspect
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <div className="flex items-center gap-2 mb-4 pb-3 border-b border-slate-100 dark:border-slate-700">
            <Shield className="w-5 h-5 text-emerald-600" />
            <div>
              <h2 className="font-bold text-sm text-slate-900 dark:text-white">PostgreSQL Audit Trail</h2>
              <p className="text-[11px] text-slate-400">Immutable row-level mutations captured by private.audit_row()</p>
            </div>
          </div>

          {auditLogs.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">No audit entries available.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between text-xs font-mono">
                  <span className="text-slate-700 dark:text-slate-200">
                    <strong>{log.op}</strong> {log.table_name} ({log.row_id || '—'})
                  </span>
                  <span className="text-[10px] text-slate-400">{new Date(log.at).toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Report Preview Modal */}
      {selectedReport && (
        <Modal
          isOpen={previewOpen}
          onClose={() => setPreviewOpen(false)}
          title={`Report Preview: ${selectedReport.title}`}
          maxWidth="max-w-2xl"
        >
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-slate-900 text-white font-mono text-xs space-y-2 overflow-x-auto">
              <div className="text-emerald-400 font-bold">===================================================</div>
              <div className="text-white font-bold">QUEUESENSE AI AUDIT REPORT - {selectedReport.period.toUpperCase()}</div>
              <div>Date Range: {selectedReport.date}</div>
              <div>Total Enrolled Students: {students.length}</div>
              <div>Students with Deductions: {penalizedStudents.length}</div>
              <div className="text-emerald-400 font-bold">===================================================</div>
              <br />
              <div className="text-amber-400 font-bold">PENALIZED STUDENTS ROSTER:</div>
              {penalizedStudents.map((s, idx) => (
                <div key={s.id} className="text-slate-300">
                  {idx + 1}. {s.name} ({s.registerNumber}) • {s.department} • Score: {s.queueScore}/100 • Deducted: -{s.weeklyDeduction || 15} Pts
                </div>
              ))}
              {penalizedStudents.length === 0 && <div className="text-slate-400">No active deductions.</div>}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-700">
              <Button variant="ghost" onClick={() => setPreviewOpen(false)}>Close</Button>
              <Button variant="primary" icon={Download} onClick={() => handleDownload(selectedReport.title)}>
                Download Full CSV Report
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Unified Record Inspector Modal */}
      <Modal
        isOpen={Boolean(unifiedInspect)}
        onClose={() => setUnifiedInspect(null)}
        title="Unified Cross-Database Record Inspector"
        maxWidth="max-w-3xl"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <h4 className="font-bold text-blue-600 mb-1">Supabase Structured Row</h4>
            <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 overflow-auto max-h-72">
              {JSON.stringify(unifiedInspect?.supabaseData, null, 2)}
            </pre>
          </div>
          <div>
            <h4 className="font-bold text-emerald-600 mb-1">MongoDB Atlas Document</h4>
            <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 overflow-auto max-h-72">
              {JSON.stringify(unifiedInspect?.mongoData, null, 2)}
            </pre>
          </div>
        </div>
      </Modal>
    </div>
  );
}
