import type { UseQueryResult } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { allowCollection } from '../lib/monitoring';
import { getApiErrorMessage } from '../services/api';
import type { AgentInfo, ServerItem } from '../types/api';
import { AgentInstructionDialog } from './agent-version';
import { AgentPermissionDialog } from './agent-permissions';
import type { FileLocation } from '../routes/docker-path';

const FileManager = lazy(() => import('./file-manager'));

export function FileManagerPanel({ server, agentQuery, onDirtyChange, initial, mode }: {
  server: ServerItem;
  agentQuery: UseQueryResult<AgentInfo | null>;
  onDirtyChange?: (dirty: boolean) => void;
  initial?: FileLocation;
  mode?: string | null;
}) {
  const [showUpdate, setShowUpdate] = useState(false);
  const [showPermissions, setShowPermissions] = useState(false);
  const agent = agentQuery.data;
  const connection = server.connectionStatus;
  const text = 'text-sm text-slate-600 dark:text-slate-300';

  if (agentQuery.isPending) return <p role="status" className={text}>Đang tải thông tin Agent…</p>;
  if (agentQuery.isError) return <p role="alert" className={text}>
    {getApiErrorMessage(agentQuery.error, 'Không thể tải thông tin Agent.')} <button type="button" className="underline" onClick={() => void agentQuery.refetch()}>Thử lại</button>
  </p>;
  if (connection === 'DISABLED' || agent?.status === 'REVOKED') return <p role="status" className={text}>VPS đã bị vô hiệu hóa hoặc Agent đã bị thu hồi.</p>;
  if (connection === 'OFFLINE') return <p role="status" className={text}>VPS đang ngoại tuyến. Hãy kết nối lại Agent để truy cập tệp.</p>;
  if (!agent || agent.status !== 'ACTIVE') return <p role="status" className={text}>Cần đăng ký và kết nối Agent để truy cập tệp.</p>;
  if (agent.fileManagerSupported === false) return <div className={`space-y-2 ${text}`}>
    <p>Cập nhật lên bản Agent hỗ trợ File Manager để truy cập tệp.</p>
    {agent.updateAvailable && <button type="button" className="text-blue-600 underline dark:text-blue-400" onClick={() => setShowUpdate(true)}>Xem hướng dẫn cập nhật</button>}
    {showUpdate && agent.updateAvailable && <AgentInstructionDialog mode="update" agent={agent} onClose={() => setShowUpdate(false)} />}
  </div>;
  if (agent.fileManagerSupported === undefined) return <p role="status" className={text}>Backend chưa cung cấp thông tin hỗ trợ File Manager.</p>;
  if (!allowCollection(server)) return <p role="status" className={text}>Chưa đủ thông tin kết nối Agent để truy cập tệp.</p>;
  if (!agent.fileManagerAvailable) return <p role="alert" className={text}>File Manager cần Redis để truyền kết quả. Vui lòng thử lại sau.</p>;

  return <Suspense fallback={<p role="status" className={text}>Đang mở Tệp & Thư mục…</p>}>
    <FileManager key={`${server.id}:${initial?.root}:${initial?.path}:${mode}`} serverId={server.id} advanced={agent.advancedFileManagerSupported === true}
      initial={initial} mode={mode} dockerAvailable={agent.dockerManagerAvailable}
      archives={agent.archiveManagerSupported === true} transferEnabled={agent.fileTransferAvailable === true} onDirtyChange={onDirtyChange}
      permissionMode={agent.permissions?.mode} onPermissionGuide={agent.permissions?.mode === 'STANDARD' ? () => setShowPermissions(true) : undefined} />
    {showPermissions && <AgentPermissionDialog agent={agent} initial="admin" onClose={() => setShowPermissions(false)} />}
  </Suspense>;
}
