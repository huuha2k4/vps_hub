import { AlertTriangle, Check, Copy, KeyRound, Terminal, X } from 'lucide-react';
import { useState } from 'react';
import { formatDateTime } from '../lib/format';
import { agentCommands } from '../lib/agent-commands';
import type { EnrollmentInfo } from '../types/api';

type EnrollmentModalProps = {
  serverName: string;
  enrollment: EnrollmentInfo;
  onClose: () => void;
};

export function EnrollmentModal({ serverName, enrollment, onClose }: EnrollmentModalProps) {
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const displayCommand = enrollment.installerUrl ? agentCommands(enrollment.installerUrl).install
    : enrollment.installCommand ?? agentCommands().install;

  const copyText = async (text: string, type: 'token' | 'cmd') => {
    try {
      await navigator.clipboard.writeText(text);
      if (type === 'token') {
        setCopiedToken(true);
        setTimeout(() => setCopiedToken(false), 2000);
      } else {
        setCopiedCmd(true);
        setTimeout(() => setCopiedCmd(false), 2000);
      }
    } catch {
      // Clipboard fallback not needed; user can still select text manually.
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="enrollment-modal-title"
    >
      <div className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0d1424]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h3 id="enrollment-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Cài đặt VPSHub Agent — {serverName}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Mã đăng ký có hiệu lực đến {formatDateTime(enrollment.expiresAt)} (15 phút).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* One-time warning */}
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Token đăng ký chỉ hiển thị <strong>một lần duy nhất</strong> và không được lưu trên trình duyệt. Hãy sao chép ngay trước khi đóng cửa sổ này.
          </span>
        </div>

        {/* Registration Token */}
        <div className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Token đăng ký Agent (64 ký tự)
            </span>
            <button
              type="button"
              onClick={() => copyText(enrollment.registrationToken, 'token')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
            >
              {copiedToken ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedToken ? 'Đã sao chép' : 'Sao chép token'}</span>
            </button>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-xs break-all text-slate-900 select-all dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-100">
            {enrollment.registrationToken}
          </div>
        </div>

        {/* Install Command */}
        <div className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <Terminal className="h-3.5 w-3.5" />
              <span>Lệnh cài đặt trên VPS Linux (systemd, amd64/arm64)</span>
            </span>
            <button
              type="button"
              onClick={() => copyText(displayCommand, 'cmd')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
            >
              {copiedCmd ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedCmd ? 'Đã sao chép' : 'Sao chép lệnh'}</span>
            </button>
          </div>

          <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-900 px-3.5 py-3 font-mono text-xs text-slate-100 dark:border-slate-800 dark:bg-[#060911]">
            <code>{displayCommand}</code>
          </pre>
        </div>

        {/* Steps */}
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
          <p className="font-semibold text-slate-800 dark:text-slate-200">Hướng dẫn nhanh (3 bước):</p>
          <ol className="mt-1.5 space-y-1">
            <li>1. SSH vào VPS Linux (amd64 hoặc arm64, có systemd).</li>
            <li>2. Dán và chạy lệnh một dòng ở trên — script tự nhận diện CPU, tải binary từ GitHub Releases và xác minh chữ ký.</li>
            <li>3. Dán token đăng ký vào prompt ẩn khi được yêu cầu (token không lưu vào shell history).</li>
          </ol>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition hover:bg-blue-700"
          >
            Tôi đã lưu token
          </button>
        </div>
      </div>
    </div>
  );
}
