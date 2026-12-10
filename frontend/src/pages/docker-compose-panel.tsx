import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isComposeFile, linkedFileManager, type FileLocation } from '../routes/docker-path';
import type { DockerInput, DockerResult } from '../services/docker';
import { button, control } from './docker-form';

const operations: Record<string,string> = {
  validate:'Kiểm tra cấu hình', status:'Xem trạng thái', pull:'Pull', build:'Build', up:'Deploy',
  redeploy:'Build và redeploy', recreate:'Recreate', start:'Start', stop:'Stop', restart:'Restart', down:'Down',
};
const states: Record<string,string> = {
  'not-deployed':'Chưa triển khai', running:'Đang chạy', stopped:'Đã dừng', failed:'Thao tác thất bại',
};

export function DockerComposePanel({ server, source, intent, busy, result, failed, execute, showLogs }: {
  server: string; source?: FileLocation; intent?: string | null; busy: boolean; result?: DockerResult; failed: boolean;
  execute: (input: DockerInput) => void; showLogs: (id: string) => void;
}) {
  const [root, setRoot] = useState(source?.root ?? '');
  const [primary, setPrimary] = useState(source?.path ?? '');
  const [overrides, setOverrides] = useState('');
  const [env, setEnv] = useState('');
  const [service, setService] = useState('');
  const [error, setError] = useState('');
  const directory = primary.split('/').slice(0, -1).join('/');
  const file = (path: string): FileLocation => ({ root, path });
  const pathInProject = (name: string) => directory ? `${directory}/${name}` : name;
  const valid = Boolean(root && isComposeFile(primary.split('/').at(-1) ?? ''));

  function run(operation: string) {
    if (!valid) return;
    const files = [primary, ...overrides.split(/\r?\n/).map(name => name.trim()).filter(Boolean).map(pathInProject)];
    if (files.length > 4 || new Set(files).size !== files.length ||
        overrides.split(/\r?\n/).some(line => line.trim() && !/^[a-zA-Z0-9_.-]+\.ya?ml$/.test(line.trim())) ||
        env && !/^\.env(?:\.[a-zA-Z0-9_.-]+)?$/.test(env)) {
      setError('Chọn tối đa ba file YAML bổ sung và một file .env trong cùng thư mục dự án.');
      return;
    }
    setError('');
    const read = operation === 'validate' || operation === 'status';
    if (!read && !window.confirm(`${operations[operation]} ${service || 'toàn bộ project'}? Dữ liệu volume được giữ lại.`)) return;
    execute({ operation: `compose-${operation}`, kind:'compose', ...(read ? {} : { confirm:true }),
      config:{ root, files, ...(env ? { env:pathInProject(env) } : {}), ...(service ? { service } : {}) } });
  }
  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#0d1424]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Docker Compose từ File Manager</h2>
      <Link className={button} to={linkedFileManager(server, file(directory), 'directory')}>Mở thư mục dự án</Link>
    </div>
    {intent === 'deploy' && <p className="text-sm">Kiểm tra cấu hình, chọn service nếu cần, rồi bấm Deploy.</p>}
    {intent === 'validate' && <p className="text-sm">Chọn file bổ sung hoặc .env nếu có, rồi bấm Kiểm tra cấu hình.</p>}
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      <label className="grid min-w-0 gap-1 text-sm">Workspace <input className={control} value={root} maxLength={32} onChange={e => setRoot(e.target.value)} disabled={busy} /></label>
      <label className="grid min-w-0 gap-1 text-sm">Compose file <input className={control} value={primary} maxLength={1024} placeholder="opt/projects/app/compose.yaml" onChange={e => setPrimary(e.target.value)} disabled={busy} /></label>
      <label className="grid min-w-0 gap-1 text-sm">Compose file bổ sung, mỗi dòng một tên <textarea className={control} value={overrides} maxLength={512} onChange={e => setOverrides(e.target.value)} disabled={busy} /></label>
      <label className="grid min-w-0 gap-1 text-sm">Tên file môi trường <input className={control} placeholder=".env" value={env} maxLength={128} onChange={e => setEnv(e.target.value.trim())} disabled={busy} /></label>
    </div>
    {valid && <div className="flex flex-wrap items-center gap-2">
      <Link className={button} to={linkedFileManager(server,file(primary),'edit')}>Chỉnh sửa Compose</Link>
      <Link className={button} to={linkedFileManager(server,file(pathInProject(env || '.env')),'edit')}>Chỉnh sửa .env</Link>
      <label className="flex flex-wrap items-center gap-1 text-sm">Phạm vi
        <select className={control} value={service} onChange={e => setService(e.target.value)} disabled={busy} aria-label="Phạm vi Compose">
          <option value="">Toàn bộ project</option>
          {result?.serviceNames?.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
    </div>}
    <div className="flex flex-wrap gap-2">
      {Object.entries(operations).map(([operation,label]) =>
        <button type="button" key={operation} className={button} disabled={busy || !valid} onClick={() => run(operation)}>{label}</button>)}
    </div>
    {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error}</p>}
    {result?.project && <div className="space-y-1 text-sm">
      <p className="break-all font-medium">{result.project} · {states[failed ? 'failed' : result.projectState ?? 'not-deployed']}</p>
      {result.items?.map(item => <div key={item.id} className="flex flex-wrap items-center gap-2">
        <span>{item.name} · {item.State}</span>
        {item.Ports?.map((port,index) => <span key={index}>{port.PublicPort ? `${port.IP ?? ''}:${port.PublicPort} → ` : ''}{port.PrivatePort}/{port.Type}</span>)}
        <button className={button} disabled={busy} onClick={() => showLogs(item.id)}>Nhật ký</button>
      </div>)}
    </div>}
    {failed && !result?.project && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{states.failed}</p>}
  </section>;
}
