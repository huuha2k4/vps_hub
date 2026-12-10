import { useState } from 'react';
import { Link } from 'react-router-dom';
import { linkedFileManager, type FileLocation } from '../routes/docker-path';
import type { DockerInput, DockerKind } from '../services/docker';

export const control = 'min-h-9 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900';
export const button = `${control} font-medium hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-slate-800`;
const advancedExample = '{"command":["nginx","-g","daemon off;"],"ports":[{"host":8080,"container":80}],"restartPolicy":"unless-stopped"}';
const pairs = (text: string) => Object.fromEntries(text.split(/\r?\n/).filter(line => line.trim()).map(line => {
  const separator = line.indexOf('=');
  if (separator < 1) throw new Error('Mỗi dòng cần có dạng TÊN=giá trị.');
  return [line.slice(0, separator).trim(), line.slice(separator + 1)];
}));

export function DockerForm({ kind, operation, id, submit, close, serverId, bind }: {
  kind: DockerKind; operation: string; id?: string; submit: (input: DockerInput) => void; close: () => void;
  serverId: string; bind?: FileLocation;
}) {
  const [error, setError] = useState('');
  const createContainer = kind === 'containers' && operation === 'create';
  const needsName = operation === 'rename' || operation === 'create';
  const needsImage = createContainer || operation === 'pull' || operation === 'tag' || operation === 'build-image';
  const needsContainer = operation === 'connect' || operation === 'disconnect';
  return <form className="space-y-3 rounded-xl border border-slate-300 p-4 dark:border-slate-700" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '').trim();
    const input: DockerInput = { operation, kind, ...(id ? { id } : {}) };
    if (needsName) input.name = field('name');
    if (needsImage) input.image = field('image');
    if (field('network')) input.network = field('network');
    if (needsContainer) input.ids = [field('container')];
    if (operation === 'disconnect') input.confirm = true;
    if (operation === 'build-image') {
      if (!window.confirm(`Build và gắn tag ${input.image}?`)) return;
      input.confirm = true;
      input.config = { root:field('buildRoot'), context:field('buildContext'),
        ...(field('dockerfile') ? { dockerfile:field('dockerfile') } : {}) };
    }
    if (createContainer || operation === 'update') {
      try {
        const data: unknown = JSON.parse(field('config') || '{}');
        if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('Cấu hình nâng cao phải là một đối tượng JSON.');
        const config: Record<string, unknown> = { ...data };
        if (createContainer) {
          if (field('restart')) config.restartPolicy = field('restart');
          if (field('hostPort') || field('containerPort')) {
            if (!field('hostPort') || !field('containerPort')) throw new Error('Nhập cả cổng host và cổng container.');
            config.ports = [...(Array.isArray(config.ports) ? config.ports : []),
              { host: Number(field('hostPort')), container: Number(field('containerPort')), protocol: field('protocol') }];
          }
          if (field('volume') || field('mountTarget')) {
            if (!field('volume') || !field('mountTarget')) throw new Error('Nhập cả tên volume và đường dẫn đích.');
            config.volumes = [...(Array.isArray(config.volumes) ? config.volumes : []),
              { volume: field('volume'), target: field('mountTarget'), readOnly: form.has('volumeReadOnly') }];
          }
          if (bind) {
            if (!field('bindTarget')) throw new Error('Nhập đường dẫn đích cho bind mount.');
            config.binds = [...(Array.isArray(config.binds) ? config.binds : []),
              { ...bind, target: field('bindTarget'), readOnly: field('bindMode') !== 'rw' }];
          }
          if (field('workingDir')) config.workingDir = field('workingDir');
          if (field('containerUser')) config.user = field('containerUser');
          if (field('memory')) config.memoryBytes = Number(field('memory')) * 1024 ** 2;
          if (field('cpu')) config.nanoCpus = Math.round(Number(field('cpu')) * 1_000_000_000);
          if (field('environment')) config.env = pairs(String(form.get('environment')));
          if (field('labels')) config.labels = pairs(String(form.get('labels')));
        }
        input.config = config;
      } catch (error) {
        setError(error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'Cấu hình nâng cao phải là JSON hợp lệ.');
        return;
      }
    }
    event.currentTarget.reset();
    submit(input);
  }}>
    <div className="grid gap-3 sm:grid-cols-2">
      {needsName && <label className="grid gap-1 text-sm">Tên <input name="name" className={control} required maxLength={128} autoComplete="off" /></label>}
      {needsImage && <label className="grid gap-1 text-sm">Image và tag <input name="image" className={control} required placeholder="nginx:alpine" maxLength={255} autoComplete="off" /></label>}
      {operation === 'build-image' && <>
        <label className="grid gap-1 text-sm">Workspace <input name="buildRoot" className={control} required placeholder="filesystem" maxLength={32} /></label>
        <label className="grid gap-1 text-sm">Thư mục build trong workspace <input name="buildContext" className={control} placeholder="opt/projects/app" maxLength={1024} /></label>
        <label className="grid gap-1 text-sm">Dockerfile trong thư mục build <input name="dockerfile" className={control} placeholder="Dockerfile" maxLength={1024} /></label>
      </>}
      {createContainer && <label className="grid gap-1 text-sm">Network <input name="network" className={control} placeholder="bridge" maxLength={128} autoComplete="off" /></label>}
      {createContainer && <label className="grid gap-1 text-sm">Restart policy <select name="restart" className={control}>
        <option value="">Mặc định của Docker</option><option value="no">no</option><option value="on-failure">on-failure</option>
        <option value="always">always</option><option value="unless-stopped">unless-stopped</option>
      </select></label>}
      {needsContainer && <label className="grid gap-1 text-sm">ID đầy đủ của container <input name="container" className={control} maxLength={64} required autoComplete="off" /></label>}
      {needsContainer && operation === 'disconnect' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" required /> Xác nhận ngắt kết nối</label>}
    </div>
    {createContainer && <div className="grid gap-2 sm:grid-cols-3">
      <Link className={button} to={linkedFileManager(serverId, { root:bind?.root ?? 'filesystem', path:'' }, 'bind')}>Chọn nguồn bind mount</Link>
      {bind && <>
        <label className="grid gap-1 text-sm">Đích bind mount <input name="bindTarget" className={control} required placeholder="/app/config" /></label>
        <label className="grid gap-1 text-sm">Chế độ <select name="bindMode" className={control}><option value="ro">Read Only</option><option value="rw">Read Write</option></select></label>
        <p className="break-all text-sm sm:col-span-3">Nguồn /{bind.root}/{bind.path}</p>
      </>}
    </div>}
    {(createContainer || operation === 'update') && <details open={operation === 'update'}>
      <summary className="cursor-pointer text-sm font-medium">Cấu hình nâng cao</summary>
      {createContainer && <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid gap-1 text-sm">Cổng host localhost <input name="hostPort" className={control} type="number" min="1" max="65535" placeholder="8080" /></label>
        <label className="grid gap-1 text-sm">Cổng container <input name="containerPort" className={control} type="number" min="1" max="65535" placeholder="80" /></label>
        <label className="grid gap-1 text-sm">Giao thức <select name="protocol" className={control}><option value="tcp">TCP</option><option value="udp">UDP</option></select></label>
        <label className="grid gap-1 text-sm">Named volume <input name="volume" className={control} placeholder="app-data" /></label>
        <label className="grid gap-1 text-sm">Đường dẫn gắn volume <input name="mountTarget" className={control} placeholder="/data" /></label>
        <label className="flex items-center gap-2 text-sm"><input name="volumeReadOnly" type="checkbox" /> Gắn volume chỉ đọc</label>
        <label className="grid gap-1 text-sm">Giới hạn RAM (MiB) <input name="memory" className={control} type="number" min="6" max="1048576" /></label>
        <label className="grid gap-1 text-sm">Giới hạn CPU <input name="cpu" className={control} type="number" min="0.001" max="256" step="0.001" /></label>
        <label className="grid gap-1 text-sm">User trong container <input name="containerUser" className={control} placeholder="1000:1000" /></label>
        <label className="grid gap-1 text-sm">Thư mục làm việc <input name="workingDir" className={control} placeholder="/app" /></label>
        <label className="grid gap-1 text-sm">Biến môi trường <textarea name="environment" className={control} autoComplete="off" spellCheck={false} placeholder="APP_ENV=production" /></label>
        <label className="grid gap-1 text-sm">Labels <textarea name="labels" className={control} autoComplete="off" spellCheck={false} placeholder="app=web" /></label>
      </div>}
      <label className="mt-2 grid gap-1 text-sm">{createContainer ? 'JSON bổ sung (command, entrypoint và các cấu hình khác)' : 'JSON'}
        <textarea name="config" spellCheck={false} autoComplete="off" className={`${control} min-h-28 font-mono`}
          placeholder={createContainer ? advancedExample : '{"restartPolicy":"unless-stopped","memoryBytes":67108864,"nanoCpus":500000000}'} />
      </label>
      {createContainer && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Các trường hỗ trợ gồm command, entrypoint, ports, env, volumes, restartPolicy, memoryBytes, nanoCpus, workingDir, user và labels.</p>}
    </details>}
    {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error}</p>}
    <div className="flex gap-2"><button className={button} type="submit">Thực hiện</button><button className={button} type="button" onClick={close}>Đóng</button></div>
  </form>;
}
