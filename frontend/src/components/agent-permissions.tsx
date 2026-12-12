import { ArrowLeftRight, ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { agentCommands, type AgentMode } from '../lib/agent-commands';
import type { AgentInfo, AgentPermissions } from '../types/api';
import { CopyButton } from './agent-version';

export const permissionLabel = (mode?: AgentPermissions['mode']) =>
  mode === 'ADMINISTRATOR' ? 'Administrator' : mode === 'STANDARD' ? 'Standard' : 'Chưa xác định';

const scopes = {
  HOST: 'Filesystem VPS, theo các vùng Agent được phép quản lý',
  SANDBOXED_HOST: 'Duyệt filesystem VPS trong sandbox',
  WORKSPACES: 'Workspace đã cấp cho Agent',
  UNAVAILABLE: 'Filesystem chưa được cấu hình hoặc chưa khả dụng',
};

export function AgentPermissionDialog({ agent, initial, onClose }: { agent: AgentInfo; initial?: AgentMode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const current = agent.permissions?.mode;
  const [target, setTarget] = useState<AgentMode>(initial ?? (current === 'ADMINISTRATOR' ? 'standard' : 'admin'));
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const commands = agentCommands(agent.installerUrl);
  const command = commands.mode(target);
  return <dialog ref={dialog} onCancel={onClose} aria-labelledby="agent-permission-title"
    className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/60 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-100">
    <div className="flex items-center justify-between gap-3">
      <h2 id="agent-permission-title" className="font-semibold">Chuyển chế độ quyền Agent</h2>
      <button type="button" onClick={onClose} aria-label="Đóng" className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="size-5" /></button>
    </div>
    <div className="mt-4 space-y-3 text-sm">
      <p>Administrator chạy bằng root để quản lý filesystem VPS. Standard chạy bằng <code>vpshub-agent</code> và áp dụng quyền Linux cùng sandbox systemd.</p>
      <p>Chế độ hiện tại · <strong>{permissionLabel(current)}</strong></p>
      {current ? <>
        <label className="flex flex-wrap items-center gap-2">Chuyển sang
          <select value={target} onChange={event => setTarget(event.target.value as AgentMode)} className="rounded border border-slate-300 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
            <option value="admin" disabled={current === 'ADMINISTRATOR'}>Administrator</option>
            <option value="standard" disabled={current === 'STANDARD'}>Standard</option>
          </select>
        </label>
        <p>SSH vào VPS, chạy lệnh bằng <code>sudo</code>, rồi kiểm tra trạng thái Agent và làm mới tab Agent. Quá trình chuyển giữ kết nối đăng ký hiện tại và khởi động lại dịch vụ.</p>
        <pre className="whitespace-pre-wrap break-all rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-950"><code>{command}</code></pre>
        <CopyButton key={command} value={command} label="Sao chép lệnh chuyển quyền" />
      </> : <p>Hãy cập nhật Agent lên bản đã xác minh có hỗ trợ chế độ quyền. Sau khi Agent gửi báo cáo, mở lại hộp thoại này. <Link to="/help?topic=update" className="underline">Hướng dẫn cập nhật</Link></p>}
    </div>
  </dialog>;
}

export function AgentPermissionCard({ agent }: { agent: AgentInfo }) {
  const [open, setOpen] = useState(false);
  const report = agent.permissions;
  return <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold sm:text-base"><ShieldCheck className="size-5 text-blue-600 dark:text-blue-400" /> Quyền quản trị</h2>
      {report?.mode && (
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${report.mode === 'ADMINISTRATOR' ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
          {permissionLabel(report.mode)}
        </span>
      )}
    </div>
    <dl className="mt-2 divide-y divide-slate-100 text-xs dark:divide-slate-800">
      <div className="flex flex-wrap items-baseline justify-between gap-2 py-2"><dt className="text-slate-500 dark:text-slate-400">Chế độ hiện tại</dt><dd className="font-medium">{permissionLabel(report?.mode)}</dd></div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 py-2"><dt className="text-slate-500 dark:text-slate-400">User thực thi</dt><dd className="font-medium">{report ? `${report.user} · UID ${report.uid}` : 'Chưa xác định'}</dd></div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 py-2"><dt className="text-slate-500 dark:text-slate-400">Phạm vi filesystem</dt><dd className="text-right font-medium">{report ? scopes[report.filesystem] : 'Chưa xác định'}</dd></div>
    </dl>
    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{report?.mode === 'ADMINISTRATOR'
      ? 'Dịch vụ có quyền root trong phạm vi Agent cho phép.'
      : report?.mode === 'STANDARD' ? 'Dịch vụ chịu giới hạn quyền Linux và sandbox systemd.' : 'Agent chưa gửi báo cáo quyền.'}</p>
    {agent.status === 'ACTIVE' && (
      <button type="button" onClick={() => setOpen(true)} className="mt-3 flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
        <ArrowLeftRight className="size-3.5 shrink-0" />
        <span>Chuyển chế độ quyền</span>
      </button>
    )}
    {open && <AgentPermissionDialog agent={agent} onClose={() => setOpen(false)} />}
  </section>;
}
