import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box,
  Boxes,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Database,
  FolderKanban,
  HardDrive,
  Home,
  Layers,
  Link2,
  ListChecks,
  MoreHorizontal,
  Network,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Share2,
  Square,
  Tag,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { permissionLabel } from '../components/agent-permissions';
import { EmptyState } from '../components/empty-state';
import { ServerStatusBadge } from '../components/server-status-badge';
import { serverAgentQuery, serverDetailsQuery } from '../features/servers/server-queries';
import { isFileServerId } from '../routes/file-manager-path';
import { cancelDockerTask, dockerError, runDockerTask, type DockerInput, type DockerItem, type DockerKind, type DockerProgress, type DockerResult } from '../services/docker';
import { getServerMetrics, listServerTasks } from '../services/servers';
import { button, control, DockerForm } from './docker-form';
import { ServerPicker } from '../components/server-picker';
import { selectedFile, type FileLocation } from '../routes/docker-path';
import { DockerComposePanel } from './docker-compose-panel';
import { DockerDiskPanel } from './docker-disk-panel';
import { DockerOverviewPanel } from './docker-overview-panel';

type Tab = DockerKind | 'overview' | 'disk';
const tabs: Record<Tab, string> = { overview: 'Tổng quan', containers: 'Containers', images: 'Images', volumes: 'Volumes', networks: 'Networks', compose: 'Compose', disk: 'Dung lượng' };
const tabIcons: Record<Tab, typeof Home> = {
  overview: Home,
  containers: Box,
  images: Layers,
  volumes: Database,
  networks: Share2,
  compose: Network,
  disk: HardDrive,
};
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
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>(source ? 'compose' : bind ? 'containers' : 'overview');
  const [search, setSearch] = useState('');
  const [state, setState] = useState('');
  const [sort, setSort] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<10 | 20 | 50>(10);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [cache, setCache] = useState<Record<string, DockerResult>>({});
  const [overviewUpdatedAt, setOverviewUpdatedAt] = useState<string>();
  const [imagesUpdatedAt, setImagesUpdatedAt] = useState<string>();
  const [diskUpdatedAt, setDiskUpdatedAt] = useState<string>();
  const [copiedName, setCopiedName] = useState(false);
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
  const composeCacheKey = JSON.stringify(['compose', '', '', 1, 'asc', limit]);
  const metricsQuery = useQuery({
    queryKey: ['server-metrics', id],
    queryFn: () => getServerMetrics(id),
    enabled: tab === 'overview' || tab === 'disk',
    refetchOnWindowFocus: false,
  });
  const tasksQuery = useQuery({
    queryKey: ['server-tasks', id, 'docker'],
    queryFn: () => listServerTasks(id, 1, 10),
    enabled: tab === 'overview',
    refetchOnWindowFocus: false,
  });
  const listKind = tab !== 'overview' && tab !== 'disk' ? tab : undefined;
  const cacheKey = listKind ? JSON.stringify([tab, search, state, page, sort, limit]) : tab;
  const snapshot = cache[cacheKey];
  const autoRequestedKeys = useRef<Set<string>>(new Set());
  useEffect(() => () => { controller.current?.abort(); followController.current?.abort(); }, []);
  useEffect(() => {
    if (snapshot || active || controller.current) return;
    if (autoRequestedKeys.current.has(cacheKey)) return;
    autoRequestedKeys.current.add(cacheKey);
    const input: DockerInput = listKind
      ? { operation: 'list', kind: listKind, page, sort, limit, ...(state ? { state } : {}), ...(search ? { search } : {}) }
      : { operation: tab };
    void execute(input, result => setCache(previous => ({ ...previous, [cacheKey]: result })));
  }, [cacheKey, snapshot, active, listKind, page, sort, limit, state, search, tab]);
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
      if (input.operation === 'overview') setOverviewUpdatedAt(new Date().toISOString());
      if (input.operation === 'disk') setDiskUpdatedAt(new Date().toISOString());
      if (input.operation === 'list' && input.kind === 'images') setImagesUpdatedAt(new Date().toISOString());
      void queryClient.invalidateQueries({ queryKey: ['server-tasks', id, 'docker'] });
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

  function load(options?: { search?: string; state?: string; page?: number; sort?: typeof sort; limit?: typeof limit }) {
    const values = { search, state, page, sort, limit, ...options };
    const key = listKind ? JSON.stringify([tab, values.search, values.state, values.page, values.sort, values.limit]) : tab;
    const input: DockerInput = listKind ? { operation: 'list', kind: listKind, ...values } : { operation: tab };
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
    setBulkOpen(false);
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
  const formatPorts = (ports?: DockerItem['Ports']) => {
    if (!ports || ports.length === 0) return null;
    return ports
      .slice(0, 3)
      .map(p => (p.PublicPort ? `${p.PublicPort}:${p.PrivatePort}` : `${p.PrivatePort}/${p.Type}`))
      .join(', ');
  };
  const renderStatePill = (raw?: string) => {
    const val = (raw ?? '').toLowerCase();
    const running = val === 'running';
    const paused = val === 'paused';
    const pillClass = running
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-400'
      : paused
        ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
        : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
    const label = running ? 'Running' : paused ? 'Paused' : val ? raw : 'Stopped';
    return (
      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${pillClass}`}>
        {running ? <Play className="h-3 w-3 fill-current" /> : <Square className="h-3 w-3 fill-current" />}
        <span>{label}</span>
      </span>
    );
  };
  const totalPages = Math.max(1, Math.ceil((snapshot?.total ?? 0) / limit));
  const summaryStrip: { label: string; value: string | number; target: Tab; icon: typeof Play; box: string; iconBox: string }[] = [
    { label: 'Đang chạy', value: overview?.info?.ContainersRunning ?? '—', target: 'containers', icon: Play, box: 'border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-500/20 dark:bg-emerald-500/[0.06]', iconBox: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
    { label: 'Đã dừng', value: overview?.info?.ContainersStopped ?? '—', target: 'containers', icon: Square, box: 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-900/50', iconBox: 'bg-slate-500/15 text-slate-600 dark:text-slate-400' },
    { label: 'Images', value: overview?.info?.Images ?? '—', target: 'images', icon: Layers, box: 'border-blue-200/80 bg-blue-50/40 dark:border-blue-500/20 dark:bg-blue-500/[0.06]', iconBox: 'bg-blue-500/15 text-blue-600 dark:text-blue-400' },
    { label: 'Volumes', value: overview?.volumes ?? '—', target: 'volumes', icon: Database, box: 'border-violet-200/80 bg-violet-50/40 dark:border-violet-500/20 dark:bg-violet-500/[0.06]', iconBox: 'bg-violet-500/15 text-violet-600 dark:text-violet-400' },
    { label: 'Networks', value: overview?.networks ?? '—', target: 'networks', icon: Share2, box: 'border-cyan-200/80 bg-cyan-50/40 dark:border-cyan-500/20 dark:bg-cyan-500/[0.06]', iconBox: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400' },
    { label: 'Compose', value: cache[composeCacheKey]?.items ? cache[composeCacheKey].items!.length : '—', target: 'compose', icon: FolderKanban, box: 'border-amber-200/80 bg-amber-50/40 dark:border-amber-500/20 dark:bg-amber-500/[0.06]', iconBox: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  ];
  const allPicked = Boolean(snapshot?.items?.length && snapshot.items.every(item => picked.includes(item.id)));
  const listHeading = listKind === 'containers' ? 'Danh sách container' : listKind === 'images' ? 'Danh sách image' : listKind === 'volumes' ? 'Danh sách volume' : listKind === 'networks' ? 'Danh sách network' : listKind === 'compose' ? 'Danh sách Compose' : 'Dung lượng Docker';
  const createLabel = listKind === 'images' ? actions.pull : listKind === 'containers' ? 'Tạo container' : actions.create;
  const getContainerCount = (item: DockerItem) =>
    Array.isArray(item.containers) ? item.containers.length : typeof item.containers === 'number' ? item.containers : null;
  const volumesItems = listKind === 'volumes' ? snapshot?.items : undefined;
  const volumesWithCount = volumesItems?.filter(i => getContainerCount(i) !== null) ?? [];
  const volumesInUse = volumesWithCount.length ? volumesWithCount.filter(i => (getContainerCount(i) ?? 0) > 0).length : null;
  const volumesUnused = volumesWithCount.length ? volumesWithCount.filter(i => (getContainerCount(i) ?? 0) === 0).length : null;
  const volumesSizeKnown = volumesItems?.some(i => i.Size !== undefined || i.size !== undefined);
  const volumesTotalBytes = volumesSizeKnown
    ? volumesItems!.reduce((sum, item) => sum + (item.Size ?? item.size ?? 0), 0)
    : cache.disk?.usage?.volumes ?? null;
  const volumesSummaryStrip = [
    { label: 'Tổng volume', value: snapshot?.total ?? overview?.volumes ?? '—', icon: Database, box: 'border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-500/20 dark:bg-emerald-500/[0.06]', iconBox: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
    { label: 'Dung lượng sử dụng', value: volumesTotalBytes !== null ? bytes(volumesTotalBytes) : '—', icon: HardDrive, box: 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-900/50', iconBox: 'bg-slate-500/15 text-slate-600 dark:text-slate-400' },
    { label: 'Volume đang dùng', value: volumesInUse ?? '—', icon: Database, box: 'border-violet-200/80 bg-violet-50/40 dark:border-violet-500/20 dark:bg-violet-500/[0.06]', iconBox: 'bg-violet-500/15 text-violet-600 dark:text-violet-400' },
    { label: 'Volume chưa dùng', value: volumesUnused ?? '—', icon: Database, box: 'border-amber-200/80 bg-amber-50/40 dark:border-amber-500/20 dark:bg-amber-500/[0.06]', iconBox: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  ];
  const networksItems = listKind === 'networks' ? snapshot?.items : undefined;
  const networkDrivers = networksItems
    ? Array.from(new Set(networksItems.map(i => i.Driver).filter((d): d is string => Boolean(d))))
    : [];
  const networksWithCount = networksItems?.filter(i => getContainerCount(i) !== null) ?? [];
  const networkConnectedTotal = networksWithCount.length
    ? networksWithCount.reduce((sum, i) => sum + (getContainerCount(i) ?? 0), 0)
    : null;
  const isDefaultNetwork = (name?: string) => name === 'bridge' || name === 'host' || name === 'none';
  const customNetworkCount = networksItems ? networksItems.filter(i => !isDefaultNetwork(i.name ?? i.id)).length : null;
  const networksSummaryStrip = [
    { label: 'Tổng network', value: snapshot?.total ?? overview?.networks ?? '—', sub: undefined as string | undefined, icon: Share2, box: 'border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-500/20 dark:bg-emerald-500/[0.06]', iconBox: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
    { label: 'Driver sử dụng', value: networksItems ? networkDrivers.length : '—', sub: networkDrivers.join(', ') || undefined, icon: Network, box: 'border-blue-200/80 bg-blue-50/40 dark:border-blue-500/20 dark:bg-blue-500/[0.06]', iconBox: 'bg-blue-500/15 text-blue-600 dark:text-blue-400' },
    { label: 'Container kết nối', value: networkConnectedTotal ?? '—', sub: undefined, icon: Box, box: 'border-violet-200/80 bg-violet-50/40 dark:border-violet-500/20 dark:bg-violet-500/[0.06]', iconBox: 'bg-violet-500/15 text-violet-600 dark:text-violet-400' },
    { label: 'Network tùy chỉnh', value: customNetworkCount ?? '—', sub: undefined, icon: Link2, box: 'border-amber-200/80 bg-amber-50/40 dark:border-amber-500/20 dark:bg-amber-500/[0.06]', iconBox: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  ];
  const composeItems = listKind === 'compose' ? snapshot?.items : undefined;
  const composeRunning = composeItems
    ? composeItems.filter(i => i.services?.some(s => s.state.toLowerCase() === 'running')).length
    : null;
  const composeStopped = composeItems && composeRunning !== null ? composeItems.length - composeRunning : null;
  const composeServicesTotal = composeItems
    ? composeItems.reduce((sum, i) => sum + (i.services?.length ?? 0), 0)
    : null;
  const composeSummaryStrip = [
    { label: 'Tổng project', value: snapshot?.total ?? '—', sub: undefined as string | undefined, icon: Layers, box: 'border-blue-200/80 bg-blue-50/40 dark:border-blue-500/20 dark:bg-blue-500/[0.06]', iconBox: 'bg-blue-500/15 text-blue-600 dark:text-blue-400' },
    { label: 'Đang chạy', value: composeRunning ?? '—', sub: undefined, icon: Play, box: 'border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-500/20 dark:bg-emerald-500/[0.06]', iconBox: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
    { label: 'Đã dừng', value: composeStopped ?? '—', sub: undefined, icon: Square, box: 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-900/50', iconBox: 'bg-slate-500/15 text-slate-600 dark:text-slate-400' },
    { label: 'Tổng dịch vụ', value: composeServicesTotal ?? '—', sub: undefined, icon: Box, box: 'border-violet-200/80 bg-violet-50/40 dark:border-violet-500/20 dark:bg-violet-500/[0.06]', iconBox: 'bg-violet-500/15 text-violet-600 dark:text-violet-400' },
  ];
  const imagesTotalBytes = listKind === 'images' && snapshot?.items
    ? snapshot.items.reduce((sum, item) => sum + (item.Size ?? item.size ?? 0), 0)
    : null;
  const imagesSummaryStrip = [
    { label: 'Tổng image', value: snapshot?.total ?? overview?.info?.Images ?? '—', icon: Layers, box: 'border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-500/20 dark:bg-emerald-500/[0.06]', iconBox: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
    { label: 'Dung lượng', value: imagesTotalBytes !== null ? bytes(imagesTotalBytes) : '—', icon: HardDrive, box: 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-900/50', iconBox: 'bg-slate-500/15 text-slate-600 dark:text-slate-400' },
    { label: 'Đang hiển thị', value: snapshot?.items ? snapshot.items.length : '—', icon: Layers, box: 'border-violet-200/80 bg-violet-50/40 dark:border-violet-500/20 dark:bg-violet-500/[0.06]', iconBox: 'bg-violet-500/15 text-violet-600 dark:text-violet-400' },
    { label: 'Cập nhật gần nhất', value: imagesUpdatedAt ? new Date(imagesUpdatedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '—', icon: Clock, box: 'border-amber-200/80 bg-amber-50/40 dark:border-amber-500/20 dark:bg-amber-500/[0.06]', iconBox: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  ];
  return <>
    <nav aria-label="Docker Manager" className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
      {(Object.keys(tabs) as Tab[]).map(key => {
        const Icon = tabIcons[key];
        return (
          <button key={key} type="button" onClick={() => changeTab(key)} disabled={Boolean(active)} aria-current={tab === key ? 'page' : undefined}
            className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition ${tab === key ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}`}>
            <Icon className="h-4 w-4" />
            <span>{tabs[key]}</span>
          </button>
        );
      })}
    </nav>
    {tab === 'overview' && (
      <DockerOverviewPanel
        serverId={id}
        overview={overview}
        composeSnapshot={cache[composeCacheKey]}
        diskSnapshot={cache.disk}
        metrics={metricsQuery.data}
        recentTasks={tasksQuery.data?.items}
        lastUpdatedAt={overviewUpdatedAt}
        active={active}
        admin={admin}
        onRefreshOverview={() => load()}
        onRefreshDisk={() => void execute({ operation: 'disk' }, result => setCache(previous => ({ ...previous, disk: result })))}
        onNavigateTab={changeTab}
        onDaemonAction={op => {
          const input = { operation: `daemon-${op}` };
          if (op === 'logs') void execute(input, result => setDetail({ input, result }));
          else if (op === 'start') submit(input);
          else ask(input, `${actions[op]} Docker daemon, có thể làm gián đoạn tất cả container`);
        }}
      />
    )}
    {tab === 'disk' && (
      <DockerDiskPanel
        overview={overview}
        snapshot={snapshot}
        metrics={metricsQuery.data}
        diskUpdatedAt={diskUpdatedAt}
        active={active}
        cleanupKind={cleanupKind}
        cleanup={cleanup}
        onChangeCleanupKind={kind => { setCleanupKind(kind); setCleanup(undefined); }}
        onRefreshDisk={() => load()}
        onPreviewCleanup={() => void execute({ operation: 'cleanup-preview', kind: cleanupKind }, result => setCleanup(result.items ?? []))}
        onCleanupItem={(itemId, label) => ask({ operation: 'cleanup', kind: cleanupKind, ids: [itemId] }, `Xóa ${label}`)}
        onPruneBuildCache={() => ask({ operation: 'prune-build-cache' }, 'Dọn build cache dangling đã quá 7 ngày. Các lần build tiếp theo có thể chậm hơn')}
      />
    )}
    {tab !== 'overview' && tab !== 'disk' && <>
      {/* Summary Strip */}
      {tab === 'images' || tab === 'volumes' || tab === 'networks' || tab === 'compose' ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(tab === 'images'
            ? imagesSummaryStrip.map(item => ({ ...item, sub: undefined as string | undefined }))
            : tab === 'volumes'
              ? volumesSummaryStrip.map(item => ({ ...item, sub: undefined as string | undefined }))
              : tab === 'networks'
                ? networksSummaryStrip
                : composeSummaryStrip
          ).map(({ label, value, sub, icon: Icon, box, iconBox }) => (
            <div key={label} className={`flex items-center gap-3 rounded-xl border p-3.5 ${box}`}>
              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconBox}`}>
                <Icon className="h-4.5 w-4.5" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-[11px] font-medium text-slate-600 dark:text-slate-300">{label}</p>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <p className="truncate text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">{value}</p>
                  {sub && <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">{sub}</span>}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {summaryStrip.map(({ label, value, target, icon: Icon, box, iconBox }) => (
            <button key={label} type="button" onClick={() => changeTab(target)}
              className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition hover:brightness-105 ${box}`}>
              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconBox}`}>
                <Icon className="h-4.5 w-4.5" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-[11px] font-medium text-slate-600 dark:text-slate-300">{label}</p>
                <p className="mt-0.5 text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">{value}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      <div className={tab === 'compose' ? 'grid grid-cols-1 gap-4 xl:grid-cols-[0.95fr_1.05fr]' : ''}>
        {tab === 'compose' && (
          <DockerComposePanel
            server={id}
            source={source}
            intent={intent}
            busy={Boolean(active)}
            result={project}
            failed={projectFailed}
            execute={input => {
              setProjectFailed(false);
              void execute(input, result => setProject(result),
                !['compose-validate','compose-status'].includes(input.operation), () => setProjectFailed(true));
            }}
            showLogs={container => {
              const input = { operation: 'logs', kind: 'containers' as const, id: container, tail };
              void execute(input, result => setDetail({ input, result }));
            }}
          />
        )}
        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]">
        {/* Card Header */}
        <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-slate-800/80">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{listHeading}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {snapshot?.total !== undefined ? `Tổng ${snapshot.total} mục` : 'Nhấn Làm mới để tải dữ liệu từ VPS'}
                {picked.length > 0 ? ` · Đã chọn ${picked.length}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {listKind === 'containers' && (
              <div className="relative">
                <button type="button" disabled={Boolean(active) || picked.length === 0}
                  onClick={() => setBulkOpen(prev => !prev)}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
                  <ListChecks className="h-3.5 w-3.5" />
                  <span>Tác vụ hàng loạt{picked.length > 0 ? ` (${picked.length})` : ''}</span>
                </button>
                {bulkOpen && picked.length > 0 && (
                  <div className="absolute right-0 z-30 mt-1.5 w-44 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-800 dark:bg-[#0d1424]">
                    {['start','stop','restart','pause','unpause','kill','remove'].map(operation => (
                      <button key={operation} type="button" disabled={Boolean(active)}
                        onClick={() => {
                          setBulkOpen(false);
                          const input: DockerInput = { operation, kind: listKind, ids: picked };
                          if (destructive.includes(operation)) ask(input, `${actions[operation]} ${picked.length} container`);
                          else submit(input);
                        }}
                        className={`flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition hover:bg-slate-100 dark:hover:bg-slate-800 ${operation === 'remove' || operation === 'kill' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-200'}`}>
                        {actions[operation]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {listKind === 'images' && (
              <button type="button" disabled={Boolean(active)} onClick={() => setForm({ operation: 'build-image' })}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
                <span>Build image</span>
              </button>
            )}

            {listKind && listKind !== 'compose' && (
              <button type="button" disabled={Boolean(active)} onClick={() => setForm({ operation: listKind === 'images' ? 'pull' : 'create' })}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50">
                <Plus className="h-3.5 w-3.5" />
                <span>{createLabel}</span>
              </button>
            )}
          </div>
        </div>

        {/* Filter & Search Toolbar */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-200 px-4 py-3 sm:px-5 dark:border-slate-800/80">
          {listKind && (
            <form className="relative min-w-[200px] flex-1 sm:max-w-sm" onSubmit={event => {
              event.preventDefault();
              const value = String(new FormData(event.currentTarget).get('search') ?? '').trim();
              setSearch(value); setPage(1); setPicked([]);
              load({ search: value, page: 1 });
            }}>
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input key={tab} name="search" maxLength={128}
                placeholder={listKind === 'containers' ? 'Tìm container theo tên, image...' : 'Tìm tài nguyên Docker...'}
                aria-label="Tìm tài nguyên Docker"
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-100" />
            </form>
          )}

          {listKind === 'containers' && (
            <select aria-label="Lọc trạng thái" value={state} disabled={Boolean(active)}
              onChange={event => { setState(event.target.value); setPage(1); setPicked([]); load({ state: event.target.value, page: 1 }); }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-200">
              <option value="">Tất cả trạng thái</option><option value="running">Đang chạy</option><option value="exited">Đã dừng</option><option value="paused">Tạm dừng</option><option value="created">Mới tạo</option>
            </select>
          )}

          {listKind === 'images' && (
            <select aria-label="Lọc image" value={state} disabled={Boolean(active)}
              onChange={event => { setState(event.target.value); setPage(1); setPicked([]); load({ state: event.target.value, page: 1 }); }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-200">
              <option value="">Tất cả image</option><option value="dangling">Dangling</option>
            </select>
          )}

          {listKind && (
            <select aria-label="Sắp xếp" value={sort} disabled={Boolean(active)}
              onChange={event => {
                const value = event.target.value === 'desc' ? 'desc' : 'asc';
                setSort(value); setPage(1); setPicked([]); load({ sort: value, page: 1 });
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-200">
              <option value="asc">A – Z</option><option value="desc">Z – A</option>
            </select>
          )}

          <button type="button" onClick={() => load()} disabled={Boolean(active)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-200 dark:hover:bg-slate-800">
            <RefreshCw className={`h-3.5 w-3.5 ${active ? 'animate-spin' : ''}`} />
            <span>{snapshot ? 'Làm mới' : 'Tải dữ liệu'}</span>
          </button>

          {active && <span role="status" className="text-xs font-medium text-blue-600 dark:text-blue-400">Agent đang xử lý…</span>}
          {active && (
            <button type="button" onClick={() => {
              if (!taskId.current) return;
              void cancelDockerTask(id, taskId.current).catch(error => setMessage({ text: dockerError(error), error: true }));
            }} className="inline-flex h-9 items-center rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              Yêu cầu hủy
            </button>
          )}
        </div>

        {listKind && form && (
          <div className="border-b border-slate-200 p-4 sm:p-5 dark:border-slate-800/80">
            <DockerForm key={form.operation + form.id} kind={listKind} {...form} serverId={id}
              bind={bind} submit={submit} close={() => setForm(undefined)} />
          </div>
        )}

        {listKind && snapshot?.items && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500 dark:border-slate-800/80 dark:bg-slate-900/40 dark:text-slate-400">
                  <tr>
                    {listKind === 'containers' && (
                      <th className="w-10 px-4 py-3">
                        <input type="checkbox" aria-label="Chọn tất cả container" checked={allPicked}
                          onChange={() => setPicked(allPicked ? [] : snapshot.items!.map(i => i.id))}
                          className="h-4 w-4 rounded border-slate-300 accent-blue-600 dark:border-slate-700" />
                      </th>
                    )}
                    <th className="px-4 py-3">{listKind === 'images' ? 'Tên (Repository:Tag)' : 'Tên'}</th>
                    {listKind === 'containers' ? (
                      <>
                        <th className="px-4 py-3">Image</th>
                        <th className="px-4 py-3">Trạng thái</th>
                        <th className="px-4 py-3">Port</th>
                        <th className="px-4 py-3">Thời gian</th>
                      </>
                    ) : listKind === 'images' ? (
                      <>
                        <th className="px-4 py-3">ID (Image ID)</th>
                        <th className="px-4 py-3">Kích thước</th>
                      </>
                    ) : listKind === 'volumes' ? (
                      <>
                        <th className="px-4 py-3">Driver</th>
                        <th className="px-4 py-3">Kích thước</th>
                        <th className="px-4 py-3">Số container</th>
                        <th className="px-4 py-3">Trạng thái</th>
                      </>
                    ) : listKind === 'networks' ? (
                      <>
                        <th className="px-4 py-3">Driver</th>
                        <th className="px-4 py-3">Scope</th>
                        <th className="px-4 py-3">Số container</th>
                        <th className="px-4 py-3">Loại</th>
                      </>
                    ) : (
                      <th className="px-4 py-3">Thông tin</th>
                    )}
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                  {snapshot.items.map(item => {
                    const isRunning = (item.State ?? '').toLowerCase() === 'running';
                    const portText = formatPorts(item.Ports);
                    return (
                      <tr key={item.id} className="transition hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                        onContextMenu={event => { event.preventDefault(); setMenu(item.id); }}>
                        {listKind === 'containers' && (
                          <td className="px-4 py-3">
                            <input type="checkbox" aria-label={`Chọn ${item.name ?? item.id}`} checked={picked.includes(item.id)}
                              onChange={() => setPicked(previous => previous.includes(item.id) ? previous.filter(value => value !== item.id) : [...previous, item.id])}
                              className="h-4 w-4 rounded border-slate-300 accent-blue-600 dark:border-slate-700" />
                          </td>
                        )}
                        <td className="max-w-[220px] truncate px-4 py-3">
                          <button type="button" disabled={Boolean(active)} onClick={() => useRow('inspect', item)}
                            className="font-semibold text-blue-600 hover:underline dark:text-blue-400">
                            {item.name ?? item.id}
                          </button>
                        </td>
                        {listKind === 'containers' ? (
                          <>
                            <td className="max-w-[200px] truncate px-4 py-3 font-mono text-slate-600 dark:text-slate-300">{item.Image ?? '—'}</td>
                            <td className="px-4 py-3">{renderStatePill(item.State)}</td>
                            <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                              {portText ? (
                                <span className="inline-flex items-center gap-1">
                                  <Link2 className="h-3 w-3 text-slate-400" />
                                  <span>{portText}</span>
                                </span>
                              ) : '—'}
                            </td>
                            <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{item.Status ?? '—'}</td>
                          </>
                        ) : listKind === 'images' ? (
                          <>
                            <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                              {item.id.replace(/^sha256:/, '').slice(0, 12)}
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-700 tabular-nums dark:text-slate-200">
                              {item.Size !== undefined ? bytes(item.Size) : item.size !== undefined ? bytes(item.size) : '—'}
                            </td>
                          </>
                        ) : listKind === 'volumes' ? (
                          (() => {
                            const count = getContainerCount(item);
                            const inUse = count !== null && count > 0;
                            return (
                              <>
                                <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">{item.Driver ?? '—'}</td>
                                <td className="px-4 py-3 font-medium text-slate-700 tabular-nums dark:text-slate-200">
                                  {item.Size !== undefined ? bytes(item.Size) : item.size !== undefined ? bytes(item.size) : '—'}
                                </td>
                                <td className="px-4 py-3">
                                  {count !== null ? (
                                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${inUse ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'}`}>
                                      {count}
                                    </span>
                                  ) : '—'}
                                </td>
                                <td className="px-4 py-3">
                                  {count !== null ? (
                                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${inUse ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-400' : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'}`}>
                                      <span className={`h-1.5 w-1.5 rounded-full ${inUse ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                                      <span>{inUse ? 'Đang dùng' : 'Chưa dùng'}</span>
                                    </span>
                                  ) : '—'}
                                </td>
                              </>
                            );
                          })()
                        ) : listKind === 'networks' ? (
                          (() => {
                            const count = getContainerCount(item);
                            const isDefault = isDefaultNetwork(item.name ?? item.id);
                            return (
                              <>
                                <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">{item.Driver ?? '—'}</td>
                                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{item.Scope ?? '—'}</td>
                                <td className="px-4 py-3">
                                  {count !== null ? (
                                    <span className="inline-flex rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                                      {count}
                                    </span>
                                  ) : '—'}
                                </td>
                                <td className="px-4 py-3">
                                  <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${isDefault ? 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300' : 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400'}`}>
                                    {isDefault ? 'Mặc định' : 'Tùy chỉnh'}
                                  </span>
                                </td>
                              </>
                            );
                          })()
                        ) : (
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{display(item)}</td>
                        )}
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {listKind === 'containers' && (
                              <>
                                <button type="button" title="Khởi động" disabled={Boolean(active) || isRunning} onClick={() => useRow('start', item)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-emerald-600 transition hover:bg-emerald-50 disabled:opacity-30 dark:text-emerald-400 dark:hover:bg-emerald-500/15">
                                  <Play className="h-3.5 w-3.5 fill-current" />
                                </button>
                                <button type="button" title="Dừng" disabled={Boolean(active) || !isRunning} onClick={() => useRow('stop', item)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800">
                                  <Square className="h-3.5 w-3.5 fill-current" />
                                </button>
                                <button type="button" title="Khởi động lại" disabled={Boolean(active)} onClick={() => useRow('restart', item)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800">
                                  <RotateCw className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                            <button type="button" aria-expanded={menu === item.id} aria-label={`Thao tác ${item.name ?? item.id}`}
                              onClick={() => setMenu(menu === item.id ? undefined : item.id)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800">
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </div>
                          {menu === item.id && (
                            <div className="mt-2 flex max-w-64 flex-wrap justify-end gap-1 sm:ml-auto">
                              {rowActions[listKind].map(action => (
                                <button key={action} type="button" className={button} disabled={Boolean(active)} onClick={() => useRow(action, item)}>
                                  {actions[action]}
                                </button>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-500 sm:px-5 dark:border-slate-800/80 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <span>Hiển thị</span>
                <select aria-label="Số mục mỗi trang" value={limit} disabled={Boolean(active)}
                  onChange={event => {
                    const nextLimit = Number(event.target.value) as 10 | 20 | 50;
                    setLimit(nextLimit); setPage(1); setPicked([]);
                    load({ limit: nextLimit, page: 1 });
                  }}
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-200">
                  {[10, 20, 50].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <span>/ trang · Tổng {snapshot.total ?? 0} mục</span>
              </div>

              <div className="flex items-center gap-2">
                <span>Trang {page} / {totalPages}</span>
                <button type="button" aria-label="Trang trước" disabled={Boolean(active) || page === 1}
                  onClick={() => { setPage(page - 1); setPicked([]); load({ page: page - 1 }); }}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button type="button" aria-label="Trang sau" disabled={Boolean(active) || page >= totalPages}
                  onClick={() => { setPage(page + 1); setPicked([]); load({ page: page + 1 }); }}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 disabled:opacity-40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        )}

        {!snapshot && !active && (
          <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Bấm <strong className="font-medium text-slate-700 dark:text-slate-200">Tải dữ liệu</strong> để lấy thông tin từ VPS.
          </div>
        )}
      </section>
      </div>
      {tab === 'compose' && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">Các lệnh Compose phổ biến</p>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {[
              ['docker compose up -d', 'Khởi chạy (nền)'],
              ['docker compose down', 'Dừng và xóa'],
              ['docker compose restart', 'Khởi động lại'],
              ['docker compose build', 'Build lại image'],
              ['docker compose logs -f', 'Xem log theo thời gian thực'],
            ].map(([cmd, desc]) => (
              <div key={cmd} className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-[#080d1a]">
                <p className="font-mono text-[11px] font-medium text-slate-800 dark:text-slate-200">{cmd}</p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{desc}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </>}
    {progress.length > 0 && <section className={`${card} space-y-2`} aria-label="Tiến trình Docker">
      <h2 className="font-semibold">Tiến trình Docker</h2>
      <ul className="max-h-48 space-y-1 overflow-auto text-sm">
        {progress.map(event => <li className="flex flex-wrap gap-2" key={event.step}>
          <span className="font-mono">{event.step}</span><span>{event.status}</span>
          <time>{(event.elapsedMs / 1000).toLocaleString('vi-VN', { maximumFractionDigits:1 })} s</time>
        </li>)}
      </ul>
    </section>}
    {detail && <section className={`${card} space-y-4 p-4 sm:p-5`}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {detail.input.kind === 'images' && detail.input.operation === 'inspect'
                ? (detail.input.id ?? 'Chi tiết Image')
                : (actions[detail.input.operation] ?? 'Kết quả Docker')}
            </h2>
            {detail.input.kind === 'images' && detail.input.id && (
              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                ID: {detail.input.id.replace(/^sha256:/, '').slice(0, 12)}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {detail.input.kind === 'images' && detail.input.id && (
            <>
              <button type="button" className={button} disabled={Boolean(active)}
                onClick={() => setForm({ operation: 'tag', id: detail.input.id })}>
                <span className="inline-flex items-center gap-1.5"><Tag className="h-3.5 w-3.5" />Gắn tag</span>
              </button>
              <button type="button" disabled={Boolean(active)}
                onClick={() => ask({ operation: 'remove', kind: 'images', id: detail.input.id }, `Xóa image ${detail.input.id}`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300">
                <Trash2 className="h-3.5 w-3.5" />
                <span>Xóa image</span>
              </button>
            </>
          )}
          {detail.input.kind === 'volumes' && detail.input.id && (
            <>
              <button type="button" className={button}
                onClick={() => {
                  void navigator.clipboard.writeText(detail.input.id!).then(() => {
                    setCopiedName(true);
                    setTimeout(() => setCopiedName(false), 2000);
                  }).catch(() => {});
                }}>
                <span className="inline-flex items-center gap-1.5">
                  {copiedName ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedName ? 'Đã sao chép' : 'Sao chép tên'}
                </span>
              </button>
              <button type="button" disabled={Boolean(active)}
                onClick={() => ask({ operation: 'remove', kind: 'volumes', id: detail.input.id }, `Xóa volume ${detail.input.id}`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300">
                <Trash2 className="h-3.5 w-3.5" />
                <span>Xóa volume</span>
              </button>
            </>
          )}
          {detail.input.kind === 'networks' && detail.input.id && (
            <>
              <button type="button" className={button} disabled={Boolean(active)}
                onClick={() => setForm({ operation: 'connect', id: detail.input.id })}>
                Kết nối container
              </button>
              <button type="button" className={button} disabled={Boolean(active)}
                onClick={() => setForm({ operation: 'disconnect', id: detail.input.id })}>
                Ngắt kết nối
              </button>
              <button type="button" disabled={Boolean(active) || isDefaultNetwork(detail.input.id)}
                onClick={() => ask({ operation: 'remove', kind: 'networks', id: detail.input.id }, `Xóa network ${detail.input.id}`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-45 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300">
                <Trash2 className="h-3.5 w-3.5" />
                <span>Xóa network</span>
              </button>
            </>
          )}
          <button type="button" className={button} onClick={() => { setFollow(false); setDetail(undefined); }}>Đóng chi tiết</button>
        </div>
      </header>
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
