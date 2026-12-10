import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, FolderTree } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { EmptyState } from '../components/empty-state';
import { FileManagerPanel } from '../components/file-manager-panel';
import { ServerStatusBadge } from '../components/server-status-badge';
import { serverAgentQuery, serverDetailsQuery } from '../features/servers/server-queries';
import { fileManagerPath, isFileServerId } from '../routes/file-manager-path';
import { selectedFile } from '../routes/docker-path';
import { getApiErrorMessage } from '../services/api';
import { ServerPicker } from '../components/server-picker';
import type { AgentInfo } from '../types/api';

const card = 'rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0d1424]';
const muted = 'text-slate-500 dark:text-slate-400';
const retryStyle = 'font-medium text-blue-700 hover:underline dark:text-blue-400';

function supportLabel(agent: AgentInfo | null | undefined) {
  if (agent === null) return 'Chưa đăng ký Agent';
  if (agent?.fileManagerSupported === false) return 'Cần cập nhật Agent';
  if (agent?.fileManagerSupported === true) return 'Có hỗ trợ';
  return 'Chưa xác định';
}

export default function FileManagerPage() {
  const { serverId } = useParams<{ serverId: string }>();
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const [dirtyFiles, setDirtyFiles] = useState(false);
  const valid = serverId && isFileServerId(serverId);
  const serverQuery = useQuery(serverDetailsQuery(valid ? serverId : ''));
  const server = serverQuery.isSuccess ? serverQuery.data : undefined;
  const agentQuery = useQuery(serverAgentQuery(server?.id ?? ''));
  const agent = agentQuery.isSuccess ? agentQuery.data : undefined;

  return <div className="min-w-0 space-y-3">
    <section aria-label="Thông tin VPS" className={`flex flex-wrap items-center gap-x-5 gap-y-3 p-3 ${card}`}>
      <div className="w-full min-w-0 sm:w-auto">
        <ServerPicker serverId={serverId} server={server} onSelect={id => {
          if (id === serverId || dirtyFiles && !window.confirm('Đổi VPS sẽ đóng các tệp chưa lưu. Bạn có muốn tiếp tục?')) return;
          navigate(fileManagerPath(id));
        }} />
      </div>
      {server && <>
        <ServerStatusBadge status={server.connectionStatus} />
        <dl className="flex flex-wrap gap-3 text-sm sm:gap-0">
          <div className="border-slate-200 px-3 sm:border-l dark:border-slate-800"><dt className={`text-xs ${muted}`}>Agent</dt><dd className="mt-0.5 font-semibold">{agent ? `v${agent.version.replace(/^v/i, '')}` : '—'}</dd></div>
          <div className="border-l border-slate-200 px-3 dark:border-slate-800"><dt className={`text-xs ${muted}`}>File Manager</dt><dd className="mt-0.5 font-semibold">{agentQuery.isPending ? 'Đang kiểm tra…' : supportLabel(agent)}</dd></div>
        </dl>
        <Link to={`/servers/${server.id}`} className={`ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm dark:border-slate-700 dark:bg-[#121e33] ${retryStyle}`}>Chi tiết VPS <ArrowUpRight className="size-3.5" aria-hidden /></Link>
      </>}
    </section>
    {!serverId ? <EmptyState icon={FolderTree} title="Chưa chọn VPS" description="Chọn máy chủ để duyệt tệp và thư mục mà Agent được phép truy cập." />
      : !valid ? <p role="alert" className="text-sm">Mã VPS trong liên kết không hợp lệ. Hãy chọn VPS từ danh sách.</p>
      : serverQuery.isPending ? <p role="status" className={`text-sm ${muted}`}>Đang tải thông tin VPS…</p>
      : serverQuery.isError ? <p role="alert" className="text-sm">
        {getApiErrorMessage(serverQuery.error, 'Không thể tải thông tin VPS.')} <button type="button" className={retryStyle} onClick={() => void serverQuery.refetch()}>Thử lại</button>
      </p>
      : server && <FileManagerPanel key={server.id} server={server} agentQuery={agentQuery} onDirtyChange={setDirtyFiles}
        initial={selectedFile(query)} mode={query.get('mode')} />}
  </div>;
}
