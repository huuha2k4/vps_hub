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
  const report = agent.permissions;
  const current = report?.mode;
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
    <div className="mt-4 space-y-3 text-xs sm:text-sm">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <div className={`rounded-lg border p-3 ${current === 'ADMINISTRATOR' ? 'border-blue-500/40 bg-blue-50/60 dark:bg-blue-500/10' : 'border-slate-200 dark:border-slate-800'}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900 dark:text-slate-100">Administrator</span>
            {current === 'ADMINISTRATOR' && <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-medium text-white">Hiện tại</span>}
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Chạy bằng <code>root</code> (UID 0). Quản lý filesystem VPS, Docker daemon & container đầy đủ.</p>
        </div>
        <div className={`rounded-lg border p-3 ${current === 'STANDARD' ? 'border-blue-500/40 bg-blue-50/60 dark:bg-blue-500/10' : 'border-slate-200 dark:border-slate-800'}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900 dark:text-slate-100">Standard</span>
            {current === 'STANDARD' && <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-medium text-white">Hiện tại</span>}
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Chạy bằng <code>vpshub-agent</code>. Áp dụng giới hạn quyền Linux và sandbox systemd.</p>
        </div>
      </div>

      {report && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300">
          <span>User thực thi: <strong>{report.user} · UID {report.uid}</strong></span>
          <span className="mx-2">·</span>
          <span>Phạm vi: <strong>{scopes[report.filesystem]}</strong></span>
        </div>
      )}

      {current ? <>
        <label className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">Chuyển sang
          <select value={target} onChange={event => setTarget(event.target.value as AgentMode)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900">
            <option value="admin" disabled={current === 'ADMINISTRATOR'}>Administrator</option>
            <option value="standard" disabled={current === 'STANDARD'}>Standard</option>
          </select>
        </label>
        <p className="text-xs text-slate-500 dark:text-slate-400">SSH vào VPS, chạy lệnh bằng <code>sudo</code>, rồi làm mới trang để cập nhật trạng thái Agent.</p>
        <pre className="whitespace-pre-wrap break-all rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-950"><code>{command}</code></pre>
        <CopyButton key={command} value={command} label="Sao chép lệnh chuyển quyền" />
      </> : <p className="text-xs">Hãy cập nhật Agent lên bản có hỗ trợ chế độ quyền rồi mở lại hộp thoại này. <Link to="/help?topic=update" className="underline">Hướng dẫn cập nhật</Link></p>}
    </div>
  </dialog>;
}

export function AgentPermissionCard({ agent }: { agent: AgentInfo }) {
  const [open, setOpen] = useState(false);
  const report = agent.permissions;
  return <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold sm:text-base"><ShieldCheck className="size-5 text-blue-600 dark:text-blue-400" /> Quyền quản trị</h2>
      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${report?.mode === 'ADMINISTRATOR' ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
        {permissionLabel(report?.mode)}
      </span>
    </div>
    <dl className="mt-2 divide-y divide-slate-100 text-xs dark:divide-slate-800">
      <div className="flex items-baseline justify-between gap-2 py-2"><dt className="text-slate-500 dark:text-slate-400">Chế độ hiện tại</dt><dd className="font-medium">{permissionLabel(report?.mode)}</dd></div>
      <div className="flex items-baseline justify-between gap-2 py-2"><dt className="text-slate-500 dark:text-slate-400">User thực thi</dt><dd className="font-medium">{report ? `${report.user} · UID ${report.uid}` : 'Chưa xác định'}</dd></div>
    </dl>
    {agent.status === 'ACTIVE' && (
      <button type="button" onClick={() => setOpen(true)} className="mt-3 flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
        <ArrowLeftRight className="size-3.5 shrink-0" />
        <span>Chuyển chế độ quyền</span>
      </button>
    )}
    {open && <AgentPermissionDialog agent={agent} onClose={() => setOpen(false)} />}
  </section>;
}
