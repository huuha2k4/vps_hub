import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AgentInfo } from '../types/api';
import { agentCommands } from '../lib/agent-commands';

export type AgentInstruction = 'update' | 'uninstall' | 'reinstall';
const titles = { update: 'Cập nhật Agent', uninstall: 'Gỡ Agent', reinstall: 'Cài lại Agent' };

export function CopyButton({ value, label, compact = false }: { value: string; label: string; compact?: boolean }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <button type="button" aria-label={label} title={label} onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setStatus('copied');
        } catch { setStatus('error'); }
      }} className={`inline-flex items-center gap-1 rounded-md text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 ${compact ? 'min-h-7 min-w-7 justify-center' : 'min-h-8 border border-slate-200 px-2 dark:border-slate-700'}`}>
        {status === 'copied' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        {!compact && (status === 'copied' ? 'Đã sao chép' : 'Sao chép')}
      </button>
      {compact && status === 'copied' && <span role="status" className="sr-only">Đã sao chép</span>}
      {status === 'error' && <span role="status" className="text-xs text-rose-600 dark:text-rose-300">Hãy chọn và sao chép thủ công.</span>}
    </span>
  );
}

export function ReleaseNotesLink({ url }: { url: string | null | undefined }) {
  if (!url || !URL.canParse(url) || new URL(url).protocol !== 'https:') return null;
  return <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:underline dark:text-blue-400">
    Ghi chú phát hành <ExternalLink className="size-3.5" />
  </a>;
}

export function AgentInstructionDialog({ agent, mode, onClose }: { agent: AgentInfo; mode: AgentInstruction; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const commands = agentCommands(agent.installerUrl);
  const command = mode === 'update'
    ? agent.installerUrl ? commands.update : agent.updateCommand
    : agent.installerUrl ? commands.uninstall : agent.uninstallCommand;
  return (
    <dialog ref={dialog} onCancel={onClose} aria-labelledby="agent-instruction-title"
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 sm:p-6 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-100">
      <div className="flex items-start justify-between gap-3">
        <h2 id="agent-instruction-title" className="text-lg font-semibold">{titles[mode]}</h2>
        <button type="button" aria-label="Đóng" onClick={onClose} className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="size-5" /></button>
      </div>
      <div className="mt-4 space-y-4 text-sm text-slate-600 dark:text-slate-300">
        {mode === 'update' ? <>
          <p>Phiên bản hiện tại <strong>{agent.version}</strong> · Phiên bản đích <strong>{agent.latestVersion}</strong></p>
          <p>SSH vào đúng VPS rồi chạy lệnh bên dưới. Bản nâng cấp giữ danh tính Agent và không yêu cầu mã đăng ký mới.</p>
          <ReleaseNotesLink url={agent.releaseNotesUrl} />
        </> : <>
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            Lệnh gỡ dừng dịch vụ và thu hồi quyền kết nối của Agent. Lịch sử VPS và tác vụ vẫn được giữ.
          </p>
          <p>{mode === 'reinstall'
            ? 'SSH vào VPS và chạy lệnh gỡ trước. Sau đó làm mới thông tin VPS, cấp mã đăng ký mới và dùng lệnh cài trong hộp thoại cấp mã.'
            : 'SSH vào VPS cần gỡ và chạy lệnh bên dưới.'}</p>
        </>}
        {command ? <>
          <pre className="whitespace-pre-wrap break-all rounded-lg bg-slate-100 p-3 text-xs text-slate-900 dark:bg-slate-950 dark:text-slate-100"><code>{command}</code></pre>
          <CopyButton value={command} label="Sao chép lệnh SSH" />
        </> : <p>Backend chưa cung cấp lệnh cho Agent này.</p>}
      </div>
    </dialog>
  );
}
