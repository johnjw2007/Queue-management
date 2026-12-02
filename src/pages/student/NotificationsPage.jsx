import React, { useState } from 'react';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { useStudentDB } from '../../context/StudentDBContext';
import { useToast } from '../../context/ToastContext';
import { Bell, Award, AlertTriangle, CheckCheck } from 'lucide-react';

export function NotificationsPage() {
  const [filter, setFilter] = useState('all');
  const { notifications, markNotificationRead, markAllNotificationsRead } = useStudentDB();
  const { addToast } = useToast();

  const handleMarkAllRead = async () => {
    try {
      await markAllNotificationsRead();
      addToast('All notifications marked as read.', 'success', 'Updated');
    } catch (err) {
      addToast(err.message || 'Could not update notifications.', 'danger', 'Error');
    }
  };

  const filtered = (notifications || []).filter((n) => filter === 'all' || n.type === filter);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white">Notifications</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Queue alerts, monthly reward updates & penalties</p>
        </div>
        <Button variant="outline" size="sm" icon={CheckCheck} onClick={handleMarkAllRead}>
          Mark All as Read
        </Button>
      </div>

      {/* Category Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {['all', 'reward', 'alert', 'penalty', 'info'].map((cat) => (
          <button
            key={cat}
            onClick={() => setFilter(cat)}
            className={`px-4 py-2 rounded-xl text-xs font-bold capitalize transition ${
              filter === cat
                ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 border border-slate-100 dark:border-slate-700'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="space-y-4">
        {filtered.length === 0 ? (
          <Card className="py-10 text-center">
            <Bell className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">No notifications in this category yet.</p>
          </Card>
        ) : (
          filtered.map((item) => {
            const isRead = Boolean(item.is_read ?? item.isRead);
            const timeLabel = item.created_at ? new Date(item.created_at).toLocaleString() : item.time || 'Just now';

            return (
              <Card
                key={item.id}
                onClick={() => !isRead && markNotificationRead(item.id).catch(() => {})}
                className={`relative transition cursor-pointer ${!isRead ? 'border-l-4 border-l-blue-600 dark:border-l-blue-500' : ''}`}
              >
                <div className="flex items-start gap-4">
                  <div
                    className={`p-3 rounded-2xl shrink-0 ${
                      item.type === 'reward'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600'
                        : item.type === 'penalty'
                        ? 'bg-red-50 dark:bg-red-950/40 text-red-600'
                        : 'bg-blue-50 dark:bg-blue-950/40 text-blue-600'
                    }`}
                  >
                    {item.type === 'reward' && <Award className="w-5 h-5" />}
                    {item.type === 'penalty' && <AlertTriangle className="w-5 h-5" />}
                    {(item.type === 'alert' || item.type === 'info') && <Bell className="w-5 h-5" />}
                  </div>

                  <div className="flex-1">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-sm text-slate-900 dark:text-white">{item.title}</h3>
                      <span className="text-xs text-slate-400">{timeLabel}</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{item.message}</p>
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
