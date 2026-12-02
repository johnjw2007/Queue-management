import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { subscribeSlowBackend } from '../../utils/apiClient';

export function ColdStartBanner() {
  const [isSlow, setIsSlow] = useState(false);

  useEffect(() => {
    return subscribeSlowBackend(setIsSlow);
  }, []);

  if (!isSlow) return null;

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-slate-900/95 text-white border border-blue-500/40 shadow-xl flex items-center gap-2 text-xs font-semibold">
      <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin" />
      <span>Waking up cloud backend (free-tier cold start)...</span>
    </div>
  );
}
