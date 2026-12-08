import { Loader2 } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { VpsHubMark } from '../components/vpshub-logo';
import { useRestoreSession } from '../features/auth/use-restore-session';
import { isFileManagerPath } from './file-manager-path';

export function ProtectedRoute() {
  const session = useRestoreSession();
  const { pathname } = useLocation();

  if (session.isPending) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-slate-50 text-slate-500 dark:bg-[#060911] dark:text-slate-400">
        <VpsHubMark className="h-10 w-10" />
        <div className="flex items-center gap-2 text-xs font-medium">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
          <span>Đang khôi phục phiên đăng nhập...</span>
        </div>
      </div>
    );
  }

  if (!session.data) {
    return <Navigate to="/login" state={isFileManagerPath(pathname) ? { returnTo: pathname } : undefined} replace />;
  }

  return <Outlet />;
}
