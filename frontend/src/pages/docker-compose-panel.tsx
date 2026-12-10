import {
  Check,
  ChevronDown,
  FileCode,
  FileText,
  Folder,
  FolderOpen,
  Play,
  Settings,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isComposeFile, linkedFileManager, type FileLocation } from '../routes/docker-path';
import type { DockerInput, DockerResult } from '../services/docker';
import { button, control } from './docker-form';

const operations: Record<string, string> = {
  validate: 'Kiểm tra cấu hình',
  status: 'Xem trạng thái',
  pull: 'Pull',
  build: 'Build',
  up: 'Deploy (Up)',
  redeploy: 'Build & Redeploy',
  recreate: 'Recreate',
  start: 'Start',
  stop: 'Stop',
  restart: 'Restart',
  down: 'Down',
};

const states: Record<string, string> = {
  'not-deployed': 'Chưa triển khai',
  running: 'Đang chạy',
  stopped: 'Đã dừng',
  failed: 'Thao tác thất bại',
};

export function DockerComposePanel({
  server,
  source,
  intent,
  busy,
  result,
  failed,
  execute,
  showLogs,
}: {
  server: string;
  source?: FileLocation;
  intent?: string | null;
  busy: boolean;
  result?: DockerResult;
  failed: boolean;
  execute: (input: DockerInput) => void;
  showLogs: (id: string) => void;
}) {
  const [root, setRoot] = useState(source?.root ?? '');
  const [primary, setPrimary] = useState(source?.path ?? '');
  const [overrides, setOverrides] = useState('');
  const [env, setEnv] = useState('');
  const [service, setService] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [moreOpsOpen, setMoreOpsOpen] = useState(false);
  const [error, setError] = useState('');

  const directory = primary.split('/').slice(0, -1).join('/');
  const file = (path: string): FileLocation => ({ root, path });
  const pathInProject = (name: string) => (directory ? `${directory}/${name}` : name);
  const valid = Boolean(root && isComposeFile(primary.split('/').at(-1) ?? ''));

  function run(operation: string) {
    if (!valid) return;
    const files = [
      primary,
      ...overrides
        .split(/\r?\n/)
        .map((name) => name.trim())
        .filter(Boolean)
        .map(pathInProject),
    ];
    if (
      files.length > 4 ||
      new Set(files).size !== files.length ||
      overrides.split(/\r?\n/).some((line) => line.trim() && !/^[a-zA-Z0-9_.-]+\.ya?ml$/.test(line.trim())) ||
      (env && !/^\.env(?:\.[a-zA-Z0-9_.-]+)?$/.test(env))
    ) {
      setError('Chọn tối đa ba file YAML bổ sung và một file .env trong cùng thư mục dự án.');
      return;
    }
    setError('');
    const read = operation === 'validate' || operation === 'status';
    if (!read && !window.confirm(`${operations[operation]} ${service || 'toàn bộ project'}? Dữ liệu volume được giữ lại.`)) {
      return;
    }
    execute({
      operation: `compose-${operation}`,
      kind: 'compose',
      ...(read ? {} : { confirm: true }),
      config: {
        root,
        files,
        ...(env ? { env: pathInProject(env) } : {}),
        ...(service ? { service } : {}),
      },
    });
  }

  const secondaryOps = ['status', 'pull', 'build', 'redeploy', 'recreate', 'start', 'stop', 'restart', 'down'] as const;

  return (
    <section className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5 dark:border-slate-800/80">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400">
            <FileText className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Docker Compose từ File Manager
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Triển khai ứng dụng từ file docker-compose.yml
            </p>
          </div>
        </div>

        <Link
          to={linkedFileManager(server, file(directory), 'directory')}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span>Chọn thư mục</span>
        </Link>
      </div>

      {/* Form Body */}
      <div className="flex-1 space-y-4 p-4 sm:p-5">
        {intent === 'deploy' && (
          <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
            Kiểm tra cấu hình, chọn service nếu cần, rồi bấm Deploy (Up).
          </p>
        )}
        {intent === 'validate' && (
          <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
            Chọn file bổ sung hoặc .env nếu có, rồi bấm Kiểm tra cấu hình.
          </p>
        )}

        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[110px_1fr] sm:items-center">
            <label htmlFor="compose-root" className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Workspace
            </label>
            <div className="relative flex items-center">
              <Folder className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                id="compose-root"
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-3 pl-9 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-100"
                placeholder="vd: projects"
                value={root}
                maxLength={32}
                onChange={(e) => setRoot(e.target.value)}
                disabled={busy}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[110px_1fr] sm:items-center">
            <label htmlFor="compose-file" className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Compose file
            </label>
            <div className="relative flex items-center">
              <FileCode className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                id="compose-file"
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-3 pl-9 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-100"
                placeholder="opt/projects/app/docker-compose.yml"
                value={primary}
                maxLength={1024}
                onChange={(e) => setPrimary(e.target.value)}
                disabled={busy}
              />
            </div>
          </div>
        </div>

        {/* Collapsible Advanced Options */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-[#080d1a]">
          <button
            type="button"
            onClick={() => setAdvancedOpen((prev) => !prev)}
            aria-expanded={advancedOpen}
            className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <span className="inline-flex items-center gap-2">
              <Settings className="h-3.5 w-3.5 text-slate-400" />
              <span>Tùy chọn nâng cao</span>
            </span>
            <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition ${advancedOpen ? 'rotate-180' : ''}`} />
          </button>

          {advancedOpen && (
            <div className="space-y-3 border-t border-slate-200 p-3 dark:border-slate-800">
              <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>Compose file bổ sung (mỗi dòng một tên)</span>
                <textarea
                  rows={2}
                  className={control}
                  value={overrides}
                  maxLength={512}
                  onChange={(e) => setOverrides(e.target.value)}
                  disabled={busy}
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <span>File môi trường (.env)</span>
                  <input
                    className={control}
                    placeholder=".env"
                    value={env}
                    maxLength={128}
                    onChange={(e) => setEnv(e.target.value.trim())}
                    disabled={busy}
                  />
                </label>

                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <span>Phạm vi (Service)</span>
                  <select
                    className={control}
                    value={service}
                    onChange={(e) => setService(e.target.value)}
                    disabled={busy}
                    aria-label="Phạm vi Compose"
                  >
                    <option value="">Toàn bộ project</option>
                    {result?.serviceNames?.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {valid && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <Link className={button} to={linkedFileManager(server, file(primary), 'edit')}>
                    Chỉnh sửa Compose
                  </Link>
                  <Link className={button} to={linkedFileManager(server, file(pathInProject(env || '.env')), 'edit')}>
                    Chỉnh sửa .env
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={busy || !valid}
            onClick={() => run('validate')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Kiểm tra cấu hình</span>
          </button>

          <div className="relative inline-flex">
            <button
              type="button"
              disabled={busy || !valid}
              onClick={() => run('up')}
              className="inline-flex h-9 items-center gap-1.5 rounded-l-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Deploy (Up)</span>
            </button>
            <button
              type="button"
              disabled={busy || !valid}
              onClick={() => setMoreOpsOpen((prev) => !prev)}
              aria-label="Thêm thao tác Compose"
              aria-expanded={moreOpsOpen}
              className="inline-flex h-9 items-center justify-center rounded-r-lg border-l border-blue-500 bg-blue-600 px-2 text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {moreOpsOpen && (
              <div className="absolute right-0 bottom-full z-30 mb-1.5 w-44 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-800 dark:bg-[#0d1424]">
                {secondaryOps.map((op) => (
                  <button
                    key={op}
                    type="button"
                    onClick={() => {
                      setMoreOpsOpen(false);
                      run(op);
                    }}
                    className={`flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition hover:bg-slate-100 dark:hover:bg-slate-800 ${
                      op === 'down' || op === 'stop' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {operations[op]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        {result?.project && (
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-[#080d1a]">
            <p className="break-all font-semibold text-slate-900 dark:text-slate-100">
              {result.project} · {states[failed ? 'failed' : result.projectState ?? 'not-deployed']}
            </p>
            {result.items?.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {item.name} · {item.State}
                </span>
                <button type="button" className={button} disabled={busy} onClick={() => showLogs(item.id)}>
                  Nhật ký
                </button>
              </div>
            ))}
          </div>
        )}

        {failed && !result?.project && (
          <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
            {states.failed}
          </p>
        )}
      </div>
    </section>
  );
}
