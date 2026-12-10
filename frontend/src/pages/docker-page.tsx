import { useQuery } from '@tanstack/react-query';
import { Boxes, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { permissionLabel } from '../components/agent-permissions';
import { EmptyState } from '../components/empty-state';
import { ServerStatusBadge } from '../components/server-status-badge';
import { serverAgentQuery, serverDetailsQuery } from '../features/servers/server-queries';
import { isFileServerId } from '../routes/file-manager-path';
import { cancelDockerTask, dockerError, runDockerTask, type DockerInput, type DockerItem, type DockerKind, type DockerProgress, type DockerResult } from '../services/docker';
import { button, control, DockerForm } from './docker-form';
import { ServerPicker } from '../components/server-picker';
import { selectedFile, type FileLocation } from '../routes/docker-path';
import { DockerComposePanel } from './docker-compose-panel';

type Tab = DockerKind | 'overview' | 'disk';
const tabs: Record<Tab, string> = { overview: 'Tổng quan', containers: 'Containers', images: 'Images', volumes: 'Volumes', networks: 'Networks', compose: 'Compose', disk: 'Dung lượng' };
const statusLabels = { running: 'Đang chạy', stopped: 'Đã dừng', 'not-installed': 'Chưa cài Docker', 'permission-denied': 'Agent thiếu quyền Docker', incompatible: 'API không tương thích' };
const actions: Record<string, string> = {
  inspect: 'Chi tiết', logs: 'Nhật ký', stats: 'CPU và RAM', create: 'Tạo mới', pull: 'Pull image',
  start: 'Khởi động', stop: 'Dừng', restart: 'Khởi động lại', pause: 'Tạm dừng', unpause: 'Tiếp tục',
  rename: 'Đổi tên', update: 'Cập nhật giới hạn', kill: 'Kill', remove: 'Xóa', tag: 'Gắn tag',
  connect: 'Kết nối container', disconnect: 'Ngắt kết nối container', down: 'Dừng và gỡ container',
};
const rowActions: Record<DockerKind, string[]> = {
  containers: ['inspect','logs','stats','start','stop','restart','pause','unpause','rename','update','kill','remove'],
  images: ['inspect','tag','remove'], volumes: ['inspect','remove'], networks: ['inspect','connect','disconnect','remove'],
  compose: ['inspect','start','stop','restart','down'],
};
const destructive = ['stop','restart','pause','kill','remove','down','cleanup','prune-build-cache','daemon-stop','daemon-restart'];
const card = 'min-w-0 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#0d1424]';
const bytes = (n: number) => `${(n / 1024 ** 2).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MiB`;

function DockerWorkspace({ id, admin, source, intent, bind }: { id: string; admin: boolean; source?: FileLocation; intent?: string | null; bind?: FileLocation }) {
  const [tab, setTab] = useState<Tab>(source ? 'compose' : bind ? 'containers' : 'overview');
  const [search, setSearch] = useState('');
  const [state, setState] = useState('');
  const [sort, setSort] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [cache, setCache] = useState<Record<string, DockerResult>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [menu, setMenu] = useState<string>();
  const [detail, setDetail] = useState<{ input: DockerInput; result: DockerResult }>();
  const [form, setForm] = useState<{ operation: string; id?: string } | undefined>(bind ? { operation:'create' } : undefined);
  const [project, setProject] = useState<DockerResult>();
  const [projectFailed, setProjectFailed] = useState(false);
  const [progress, setProgress] = useState<DockerProgress[]>([]);
  const [active, setActive] = useState('');
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [tail, setTail] = useState<100 | 500 | 1000>(100);
  const [logSearch, setLogSearch] = useState('');
  const [follow, setFollow] = useState(false);
  const [cleanupKind, setCleanupKind] = useState<DockerKind>('images');
  const [cleanup, setCleanup] = useState<DockerItem[]>();
  const controller = useRef<AbortController>(null);
  const followController = useRef<AbortController>(null);
  const taskId = useRef<string>(undefined);
  const overview = cache.overview;
  const listKind = tab !== 'overview' && tab !== 'disk' ? tab : undefined;
  const cacheKey = listKind ? JSON.stringify([tab, search, state, page, sort]) : tab;
  const snapshot = cache[cacheKey];
  useEffect(() => () => { controller.current?.abort(); followController.current?.abort(); }, []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(undefined), 8000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function execute(input: DockerInput, receive: (data: DockerResult) => void, write = false, rejected?: () => void) {
    if (controller.current) return;
    setFollow(false);
    followController.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setActive(input.operation);
    setProgress([]);
    try {
      const output = await runDockerTask(id, input, abort.signal, value => { taskId.current = value; },
        update => { if (!abort.signal.aborted) setProgress(update); });
      if (abort.signal.aborted) return;
      receive(output);
      if (write) {
        const failed = output.items?.filter(item => item.ok === false) ?? [];
        setMessage({ text: failed.length ? `${failed.length} mục chưa hoàn tất. Xem mã lỗi trong kết quả.` : 'Đã hoàn tất thao tác Docker.', error: Boolean(failed.length) });
      }
    } catch (error) {
      if (!abort.signal.aborted) { setMessage({ text: dockerError(error), error: true }); rejected?.(); }
    } finally {
      if (!abort.signal.aborted) {
        controller.current = null;
        taskId.current = undefined;
        setActive('');
      }
    }
  }

  function load(options?: { search?: string; state?: string; page?: number; sort?: typeof sort }) {
    const values = { search, state, page, sort, ...options };
    const key = listKind ? JSON.stringify([tab, values.search, values.state, values.page, values.sort]) : tab;
    const input: DockerInput = listKind ? { operation: 'list', kind: listKind, limit: 20, ...values } : { operation: tab };
    if (!values.state) delete input.state;
    if (!values.search) delete input.search;
    void execute(input, result => setCache(previous => ({ ...previous, [key]: result })));
  }

  const detailOperation = detail?.input.operation;
  const detailId = detail?.input.id;
  const cursorRef = useRef('');
  useEffect(() => { cursorRef.current = detail?.result.cursor ?? ''; }, [detail?.result.cursor]);
  useEffect(() => {
    if (!follow || detailOperation !== 'logs' || !detailId) return;
    const abort = new AbortController();
    followController.current = abort;
    let pending: string | undefined;
    const visibility = () => { if (document.hidden) { abort.abort(); setFollow(false); } };
    document.addEventListener('visibilitychange', visibility);
    visibility();
    let timer = 0;
    const next = async () => {
      if (abort.signal.aborted) return;
      try {
        const result = await runDockerTask(id, { operation: 'logs', kind: 'containers', id: detailId, tail,
          ...(cursorRef.current ? { since: cursorRef.current } : {}) }, abort.signal, value => { pending = value; });
        pending = undefined;
        if (abort.signal.aborted) return;
        setDetail(previous => previous && { ...previous, result: { ...result,
          lines: (cursorRef.current ? [...(previous.result.lines ?? []), ...(result.lines ?? [])] : result.lines ?? []).slice(-1000) } });
        timer = window.setTimeout(() => void next(), 8000);
      } catch (error) {
        if (!abort.signal.aborted) { setFollow(false); setMessage({ text: dockerError(error), error: true }); }
      }
    };
    timer = window.setTimeout(() => void next(), 8000);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
      if (pending) void cancelDockerTask(id, pending).catch(() => {});
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [id, follow, detailId, detailOperation, tail]);

  function changeTab(next: Tab) {
    setFollow(false);
    setTab(next); setSearch(''); setPage(1); setPicked([]); setState(''); setMenu(undefined);
    setDetail(undefined); setForm(undefined); setCleanup(undefined);
  }
  function submit(input: DockerInput) {
    setForm(undefined);
    void execute(input, result => {
      setCache(previous => Object.fromEntries(Object.entries(previous).filter(([key]) =>
        key !== 'overview' && key !== 'disk' && (!input.kind || !key.startsWith(`["${input.kind}"`)))));
      setCleanup(undefined); setPicked([]);
      if (result.layers || result.items?.some(item => item.ok === false)) setDetail({ input, result });
    }, true);
  }
  function ask(input: DockerInput, label: string) {
    const warning = input.kind === 'volumes' ? ' Dữ liệu của ứng dụng hoặc cơ sở dữ liệu có thể bị mất vĩnh viễn.'
      : input.operation === 'down' ? ' Dữ liệu chỉ nằm trong container có thể bị mất. Docker volumes và networks được giữ lại.' : '';
    if (!window.confirm(`${label}?${warning}`)) return;
    submit({ ...input, confirm: true });
  }
  function useRow(operation: string, item: DockerItem) {
    if (!listKind) return;
    setMenu(undefined);
    const input: DockerInput = { operation, id: item.id, kind: listKind };
    if (operation === 'inspect' && listKind === 'compose') {
      setDetail({ input, result: item as DockerResult });
    } else if (['inspect','logs','stats'].includes(operation)) {
      if (operation === 'logs') input.tail = tail;
      void execute(input, result => setDetail({ input, result }));
    } else if (['rename','update','tag','connect','disconnect'].includes(operation)) {
      setForm({ operation, id: item.id });
    } else if (destructive.includes(operation)) {
      ask(input, `${actions[operation]} ${item.name ?? item.id}`);
    } else submit(input);
  }

  const logs = detail?.result.lines?.filter(line => line.toLowerCase().includes(logSearch.toLowerCase()));
  const display = (item: DockerItem) => item.Status ?? item.State ?? item.Image ?? item.Driver ?? (item.Size !== undefined ? bytes(item.Size) : item.services ? `${item.services.length} dịch vụ` : '—');
  return <>
    <nav aria-label="Docker Manager" className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
      {(Object.keys(tabs) as Tab[]).map(key => <button key={key} type="button" onClick={() => changeTab(key)} disabled={Boolean(active)} aria-current={tab === key ? 'page' : undefined}
        className={`shrink-0 border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent'}`}>{tabs[key]}</button>)}
    </nav>
    <section className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-center gap-2">
        {listKind && <form className="flex flex-wrap gap-2" onSubmit={event => {
          event.preventDefault();
          const value = String(new FormData(event.currentTarget).get('search') ?? '').trim();
          setSearch(value); setPage(1); setPicked([]);
          load({ search: value, page: 1 });
        }}>
          <input key={tab} name="search" className={control} placeholder="Tìm tài nguyên Docker" aria-label="Tìm tài nguyên Docker" maxLength={128} />
          <button className={button} type="submit" disabled={Boolean(active)}>Áp dụng tìm kiếm</button>
        </form>}
        {listKind === 'containers' && <select className={control} aria-label="Lọc trạng thái" value={state} disabled={Boolean(active)} onChange={event => {
          setState(event.target.value); setPage(1); setPicked([]); load({ state: event.target.value, page: 1 });
        }}>
          <option value="">Tất cả trạng thái</option><option value="running">Đang chạy</option><option value="exited">Đã dừng</option><option value="paused">Tạm dừng</option><option value="created">Mới tạo</option>
        </select>}
        {listKind === 'images' && <select className={control} aria-label="Lọc image" value={state} disabled={Boolean(active)} onChange={event => {
          setState(event.target.value); setPage(1); setPicked([]); load({ state: event.target.value, page: 1 });
        }}><option value="">Tất cả image</option><option value="dangling">Dangling</option></select>}
        {listKind && <select className={control} aria-label="Sắp xếp" value={sort} disabled={Boolean(active)} onChange={event => {
          const value = event.target.value === 'desc' ? 'desc' : 'asc';
          setSort(value); setPage(1); setPicked([]); load({ sort: value, page: 1 });
        }}><option value="asc">A–Z</option><option value="desc">Z–A</option></select>}
        <button className={`${button} inline-flex items-center gap-2`} onClick={() => load()} disabled={Boolean(active)}><RefreshCw className="size-4" />{snapshot ? 'Làm mới' : 'Tải dữ liệu'}</button>
        {listKind && listKind !== 'compose' && <button className={button} onClick={() => setForm({ operation: listKind === 'images' ? 'pull' : 'create' })} disabled={Boolean(active)}>{listKind === 'images' ? actions.pull : actions.create}</button>}
        {listKind === 'images' && <button className={button} disabled={Boolean(active)} onClick={() => setForm({ operation:'build-image' })}>Build image</button>}
        {active && <span role="status" className="text-sm">Agent đang xử lý…</span>}
        {active && <button className={button} onClick={() => {
          if (!taskId.current) return;
          void cancelDockerTask(id, taskId.current).catch(error => setMessage({ text: dockerError(error), error: true }));
        }}>Yêu cầu hủy</button>}
      </div>
      {listKind && form && <DockerForm key={form.operation + form.id} kind={listKind} {...form} serverId={id}
        bind={bind} submit={submit} close={() => setForm(undefined)} />}
      {tab === 'overview' && <>
        {overview?.status && <p role="status" className="text-sm font-semibold">{statusLabels[overview.status]}</p>}
        {overview?.status === 'permission-denied' && <p className="text-sm">Nếu cần quyền Docker, <Link className="text-blue-600 underline dark:text-blue-400" to={`/servers/${id}`}>mở chi tiết VPS</Link> để xem lệnh đổi Agent sang Administrator qua SSH.</p>}
        {overview?.status === 'running' && <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
          {Object.entries({ Engine: overview.engine?.Version, API: overview.engine?.ApiVersion, Compose: overview.composeVersion, Socket: overview.socket,
            Driver: overview.info?.Driver, Cgroup: overview.info?.CgroupVersion, 'Docker Root Dir': overview.info?.DockerRootDir, 'docker.service': overview.systemdStatus,
            'Đang chạy': overview.info?.ContainersRunning, 'Đã dừng': overview.info?.ContainersStopped, Images: overview.info?.Images,
            Volumes: overview.volumes, Networks: overview.networks }).map(([key, value]) =>
            <div key={key} className={card}><dt className="text-xs text-slate-500 dark:text-slate-400">{key}</dt><dd className="mt-1 break-all font-semibold">{value ?? '—'}</dd></div>)}
        </dl>}
        {admin && overview?.systemdStatus && <div className="flex flex-wrap gap-2">
          {(['start','stop','restart','logs'] as const).map(op => <button key={op} className={button} disabled={Boolean(active)} onClick={() => {
            const input = { operation: `daemon-${op}` };
            if (op === 'logs') void execute(input, result => setDetail({ input, result }));
            else if (op === 'start') submit(input);
            else ask(input, `${actions[op]} Docker daemon, có thể làm gián đoạn tất cả container`);
          }}>{actions[op]} daemon</button>)}
        </div>}
      </>}
      {tab === 'disk' && <>
        {snapshot?.usage && <dl className="grid grid-cols-2 gap-2 md:grid-cols-5">{Object.entries(snapshot.usage).map(([key, size]) => <div key={key} className={card}><dt>{key}</dt><dd>{bytes(size)}</dd></div>)}</dl>}
        <div className="flex flex-wrap gap-2">
          <select className={control} value={cleanupKind} aria-label="Nhóm dọn dẹp" onChange={event => { setCleanupKind(event.target.value as DockerKind); setCleanup(undefined); }}>
            {(['images','containers','volumes','networks'] as const).map(kind => <option key={kind} value={kind}>{tabs[kind]}</option>)}
          </select>
          <button className={button} disabled={Boolean(active)} onClick={() => void execute({ operation: 'cleanup-preview', kind: cleanupKind }, result => setCleanup(result.items ?? []))}>Xem trước dọn dẹp</button>
          {snapshot?.usage && <button className={button} disabled={Boolean(active)} onClick={() => ask({ operation: 'prune-build-cache' }, 'Dọn build cache dangling đã quá 7 ngày. Các lần build tiếp theo có thể chậm hơn')}>Dọn build cache cũ</button>}
        </div>
        {cleanup?.length === 0 && <p className="text-sm">Không có mục có thể dọn.</p>}
        {cleanup && cleanup.length > 0 && <ul className="space-y-1">{cleanup.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="break-all">{item.name || item.id} {item.size !== undefined && `· ${bytes(item.size)}`}</span>
          <button className={button} disabled={Boolean(active)} onClick={() => ask({ operation: 'cleanup', kind: cleanupKind, ids: [item.id] }, `Xóa ${item.name || item.id}`)}>Xóa</button>
        </li>)}</ul>}
      </>}
      {listKind && snapshot?.items && <>
        {picked.length > 0 && listKind === 'containers' && <div className="flex flex-wrap gap-2">
          <span className="self-center text-sm">{picked.length} mục đã chọn</span>
          {['start','stop','restart','pause','unpause','kill','remove'].map(operation => <button className={button} key={operation} disabled={Boolean(active)} onClick={() => {
            const input: DockerInput = { operation, kind: listKind, ids: picked };
            if (destructive.includes(operation)) ask(input, `${actions[operation]} ${picked.length} container`);
            else submit(input);
          }}>{actions[operation]}</button>)}
        </div>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[440px] text-left text-sm">
            <thead className="border-b border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300"><tr>
              {listKind === 'containers' && <th className="w-12 p-2">Chọn</th>}<th className="p-2">Tên</th><th className="p-2">Trạng thái / thông tin</th><th className="p-2 text-right">Thao tác</th>
            </tr></thead>
            <tbody>{snapshot.items.map(item => <tr key={item.id} className="border-b border-slate-100 dark:border-slate-800" onContextMenu={event => { event.preventDefault(); setMenu(item.id); }}>
              {listKind === 'containers' && <td className="p-2"><input type="checkbox" aria-label={`Chọn ${item.name ?? item.id}`} checked={picked.includes(item.id)} onChange={() => setPicked(previous => previous.includes(item.id) ? previous.filter(value => value !== item.id) : [...previous, item.id])} /></td>}
              <td className="max-w-60 break-words p-2"><button className="text-left font-medium text-blue-700 hover:underline dark:text-blue-400" disabled={Boolean(active)} onClick={() => useRow('inspect', item)}>{item.name ?? item.id}</button></td>
              <td className="break-words p-2">{display(item)}</td>
              <td className="p-2 text-right">
                <button className={button} aria-expanded={menu === item.id} aria-label={`Thao tác ${item.name ?? item.id}`} onClick={() => setMenu(menu === item.id ? undefined : item.id)}>•••</button>
                {menu === item.id && <div className="mt-2 flex max-w-64 flex-wrap justify-end gap-1 sm:ml-auto">
                  {rowActions[listKind].map(action => <button key={action} className={button} disabled={Boolean(active)} onClick={() => useRow(action, item)}>{actions[action]}</button>)}
                </div>}
              </td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button className={button} disabled={Boolean(active) || page === 1} onClick={() => { setPage(page - 1); setPicked([]); load({ page: page - 1 }); }}>Trang trước</button>
          <span>Trang {page} · {snapshot.total ?? 0} mục</span>
          <button className={button} disabled={Boolean(active) || page * 20 >= (snapshot.total ?? 0)} onClick={() => { setPage(page + 1); setPicked([]); load({ page: page + 1 }); }}>Trang sau</button>
        </div>
      </>}
      {!snapshot && !active && <p className="text-sm text-slate-500 dark:text-slate-400">Bấm Tải dữ liệu để lấy thông tin từ VPS.</p>}
    </section>
    {tab === 'compose' && <DockerComposePanel server={id} source={source} intent={intent} busy={Boolean(active)}
      result={project} failed={projectFailed} execute={input => {
        setProjectFailed(false);
        void execute(input, result => setProject(result),
          !['compose-validate','compose-status'].includes(input.operation), () => setProjectFailed(true));
      }} showLogs={container => {
        const input = { operation:'logs', kind:'containers' as const, id:container, tail };
        void execute(input,result => setDetail({ input,result }));
      }} />}
    {progress.length > 0 && <section className={`${card} space-y-2`} aria-label="Tiến trình Docker">
      <h2 className="font-semibold">Tiến trình Docker</h2>
      <ul className="max-h-48 space-y-1 overflow-auto text-sm">
        {progress.map(event => <li className="flex flex-wrap gap-2" key={event.step}>
          <span className="font-mono">{event.step}</span><span>{event.status}</span>
          <time>{(event.elapsedMs / 1000).toLocaleString('vi-VN', { maximumFractionDigits:1 })} s</time>
        </li>)}
      </ul>
    </section>}
    {detail && <section className={`${card} space-y-3`}>
      <header className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{actions[detail.input.operation] ?? 'Kết quả Docker'}</h2>
        <button className={button} onClick={() => { setFollow(false); setDetail(undefined); }}>Đóng chi tiết</button></header>
      {detail.input.kind === 'compose' && detail.input.operation === 'inspect' && (detail.result as DockerItem).services?.map(service => <div key={service.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{service.name} · {service.state}</span>
        <div className="flex flex-wrap gap-1">{['start','stop','restart'].map(operation => <button className={button} key={operation} disabled={Boolean(active)} onClick={() => {
          const input: DockerInput = { kind: 'compose', operation, id: detail.input.id, name: service.name };
          if (destructive.includes(operation)) ask(input, `${actions[operation]} dịch vụ ${service.name}`);
          else submit(input);
        }}>{actions[operation]}</button>)}<button className={button} disabled={Boolean(active)} onClick={() => {
          const input = { operation: 'logs', kind: 'containers' as const, id: service.id, tail };
          void execute(input, result => setDetail({ input, result }));
        }}>Nhật ký dịch vụ</button></div>
      </div>)}
      {logs ? <>
        <div className="flex flex-wrap gap-2">
          <input aria-label="Tìm trong nhật ký" placeholder="Tìm trong nhật ký" className={control} value={logSearch} onChange={event => setLogSearch(event.target.value)} />
          {detail.input.operation === 'logs' && <>
            <select className={control} value={tail} aria-label="Số dòng nhật ký" onChange={event => { setFollow(false); setTail(Number(event.target.value) as typeof tail); }}>
              {[100, 500, 1000].map(count => <option key={count} value={count}>{count} dòng</option>)}
            </select>
            <button className={button} disabled={Boolean(active)} onClick={() => {
              const input = { ...detail.input, tail };
              void execute(input, result => setDetail({ input, result }));
            }}>Làm mới log</button>
            <button className={button} aria-pressed={follow} disabled={Boolean(active)} onClick={() => setFollow(!follow)}>{follow ? 'Dừng theo dõi' : 'Theo dõi'}</button>
          </>}
          <button className={button} onClick={() => void navigator.clipboard.writeText(logs.join('\n')).catch(() => setMessage({ text: 'Không thể sao chép nhật ký.', error: true }))}>Sao chép</button>
          <button className={button} onClick={() => {
            const url = URL.createObjectURL(new Blob([logs.join('\n')], { type: 'text/plain' }));
            const link = document.createElement('a'); link.href = url; link.download = 'docker.log'; link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}>Tải nhật ký</button>
        </div>
        {detail.result.truncated && <p role="status" className="text-sm">Nhật ký vượt giới hạn và đã được cắt bớt.</p>}
        <pre className="max-h-[55dvh] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-3 text-xs text-slate-100">{logs.join('\n') || 'Chưa có dòng phù hợp.'}</pre>
      </> : <pre className="max-h-[55dvh] overflow-auto rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-950">{JSON.stringify(detail.result, null, 2)}</pre>}
    </section>}
    {message && <div role={message.error ? 'alert' : 'status'} className={`fixed bottom-4 right-4 z-50 w-[min(24rem,calc(100%-2rem))] rounded-xl border bg-white p-3 text-sm shadow-lg dark:bg-slate-900 ${message.error ? 'border-rose-400' : 'border-emerald-500'}`}>{message.text}</div>}
  </>;
}

export default function DockerPage() {
  const { serverId } = useParams();
  const [query] = useSearchParams();
  const route = useLocation();
  const source = selectedFile(query);
  const selection = route.state as { serverId?: string; bind?: FileLocation } | null;
  const bind = serverId && selection?.serverId === serverId ? selection.bind : undefined;
  const navigate = useNavigate();
  const valid = serverId && isFileServerId(serverId);
  const server = useQuery(serverDetailsQuery(valid ? serverId : ''));
  const agent = useQuery(serverAgentQuery(server.data?.id ?? ''));
  const info = agent.data;
  return <div className="min-w-0 space-y-3">
    <section className={`${card} flex flex-wrap items-center gap-3`}>
      <ServerPicker serverId={serverId} server={server.data} onSelect={id => navigate(id ? `/docker/${id}` : '/docker')} />
      {server.data && <ServerStatusBadge status={server.data.connectionStatus} />}
      {info && <span className="text-sm">Agent v{info.version.replace(/^v/i, '')} · {permissionLabel(info.permissions?.mode)}</span>}
      {server.data && <Link className={`${button} ml-auto`} to={`/servers/${server.data.id}`}>Chi tiết VPS</Link>}
    </section>
    {!serverId ? <EmptyState icon={Boxes} title="Chưa chọn VPS" description="Chọn VPS để quản lý Docker trên máy chủ đó." />
      : !valid ? <p role="alert">Mã VPS không hợp lệ.</p>
      : server.isError || agent.isError ? <p role="alert">{dockerError(server.error ?? agent.error)}</p>
      : server.isPending || agent.isPending ? <p role="status">Đang tải thông tin VPS…</p>
      : !info?.dockerManagerAvailable ? <p role="status">Docker Manager yêu cầu Agent từ v0.7.0 và kho tác vụ tạm thời khả dụng.</p>
      : info.connectionStatus === 'OFFLINE' ? <p role="status">Agent đang ngoại tuyến.</p>
      : <DockerWorkspace key={`${serverId}:${source?.root}:${source?.path}:${bind?.path}`} id={serverId}
        admin={info.permissions?.mode === 'ADMINISTRATOR'} source={source} intent={query.get('intent')} bind={bind} />}
  </div>;
}
