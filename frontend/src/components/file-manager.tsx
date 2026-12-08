import { ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, CheckCircle2, ChevronRight, CodeXml, Ellipsis, Eye, EyeOff, File, FileCog, FileText, Folder, FolderOpen, HardDrive, Info, LayoutGrid, List, LockKeyhole, Pencil, Plus, RefreshCw, Search, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatBytes, formatDateTime } from '../lib/format';
import { runFileTask, type FileEntry, type FileList, type FilePreview as Preview, type FileRoot } from '../services/file-manager';
import type { TaskStatus } from '../types/api';

const FilePreview = lazy(() => import('./file-preview'));
const pageSize = 30;
const treePageSize = pageSize;
const button = 'inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-[#10192b] dark:hover:bg-slate-800';
const input = 'min-h-9 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-sm dark:border-slate-700 dark:bg-slate-950';
const card = 'min-w-0 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0d1424]';
const iconButton = 'grid size-8 shrink-0 place-items-center rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-700';
const selection = 'accent-blue-600 focus-visible:outline-blue-500 dark:accent-blue-500';
const titleType = { directory: 'Thư mục', file: 'Tệp', symlink: 'Liên kết', special: 'Tệp đặc biệt' };
type Location = { root: string; path: string };
type TreeState = { children: FileEntry[]; page: number; total: number; busy?: boolean; error?: string };
type Modal = { kind: 'newFile' | 'newDirectory' } | { kind: 'preview' | 'stat'; entry: FileEntry };
type EntryMenu = { entry: FileEntry; x: number; y: number; trigger?: HTMLButtonElement };
const virtualPath = ({ root, path }: Location) => `/${root}${path ? `/${path}` : ''}`;
const displayPath = (location: Location, fullFilesystem: boolean) => fullFilesystem && location.root === 'filesystem' ? `/${location.path}` : virtualPath(location);
const parentPath = (value: string) => value.split('/').slice(0, -1).join('/');
const message = (error: unknown) => error instanceof Error ? error.message : 'Không thể hoàn tất thao tác tệp.';

function fileIcon(entry: FileEntry) {
  if (entry.type === 'directory') return Folder;
  if (entry.type !== 'file') return File;
  if (/\.(json|ya?ml|toml|ini|xml|conf|properties)$/i.test(entry.name)) return FileCog;
  if (/\.(jsx?|tsx?|go|py|java|sh|html?|css|sql)$/i.test(entry.name) || entry.name === 'Dockerfile') return CodeXml;
  return /\.(md|txt|log|csv)$/i.test(entry.name) ? FileText : File;
}

function Dialog({ title, busy, close, children }: { title: string; busy: boolean; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby="file-manager-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}
    className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-3xl rounded-xl border border-slate-200 bg-white p-4 text-slate-900 shadow-xl backdrop:bg-slate-950/55 sm:p-5 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-100">
    <div className="mb-3 flex items-start justify-between gap-2">
      <h3 id="file-manager-dialog-title" className="min-w-0 break-all font-semibold">{title}</h3>
      <button type="button" onClick={close} disabled={busy} aria-label="Đóng" className="rounded-md p-1.5 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"><X className="size-4" /></button>
    </div>
    {children}
  </dialog>;
}

export default function FileManager({ serverId }: { serverId: string }) {
  const [roots, setRoots] = useState<FileRoot[] | null>(null);
  const [rootsError, setRootsError] = useState('');
  const [rootsReload, reloadRoots] = useState(0);
  const [location, setLocation] = useState<Location | null>(null);
  const [history, setHistory] = useState<Location[]>([]);
  const [ahead, setAhead] = useState<Location[]>([]);
  const [pathInput, setPathInput] = useState('');
  const [editingPath, setEditingPath] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [hidden, setHidden] = useState(false);
  const [sort, setSort] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [listing, setListing] = useState<FileList | null>(null);
  const [listError, setListError] = useState('');
  const [pathError, setPathError] = useState('');
  const [notice, setNotice] = useState('');
  const [listStatus, setListStatus] = useState<TaskStatus>('PENDING');
  const [tree, setTree] = useState<Record<string, TreeState>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<Modal | null>(null);
  const [modalError, setModalError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);
  const [modalStatus, setModalStatus] = useState<TaskStatus>('PENDING');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [stat, setStat] = useState<FileEntry | null>(null);
  const [newName, setNewName] = useState('');
  const [content, setContent] = useState('');
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [selected, setSelected] = useState<string[]>([]);
  const [menu, setMenu] = useState<EntryMenu | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const modalRequest = useRef<AbortController | null>(null);
  const treeRequests = useRef(new Map<string, AbortController>());
  const fullFilesystem = roots?.length === 1 && roots[0].id === 'filesystem' && roots[0].mode === 'READ_WRITE';

  useEffect(() => {
    const controller = new AbortController();
    const start = window.setTimeout(() => {
      setRoots(null);
      setRootsError('');
      void runFileTask(serverId, 'FILE_ROOTS', {}, controller.signal).then(data => {
        if (controller.signal.aborted) return;
        setRoots(data.roots);
        const first = data.roots[0];
        if (first) {
          setLocation({ root: first.id, path: '' });
          setExpanded({ [virtualPath({ root: first.id, path: '' })]: true });
        }
      }).catch(error => { if (!controller.signal.aborted) setRootsError(message(error)); });
    }, 0);
    return () => { window.clearTimeout(start); controller.abort(); };
  }, [serverId, rootsReload]);

  useEffect(() => {
    if (!location) return;
    const controller = new AbortController();
    const start = window.setTimeout(() => {
      setListing(null);
      setListError('');
      setSelected([]);
      setMenu(null);
      setListStatus('PENDING');
      void runFileTask(serverId, 'FILE_LIST', { ...location, page, limit: pageSize, search, hidden, sort }, controller.signal, setListStatus)
        .then(data => {
          if (controller.signal.aborted) return;
          setListing(data);
          if (page === 1 && !search && sort === 'asc') {
            const key = virtualPath(location);
            setTree(previous => previous[key] ? previous : {
              ...previous, [key]: { page: 1, total: data.total, children: data.entries.filter(entry => entry.type === 'directory') },
            });
          }
        })
        .catch(error => { if (!controller.signal.aborted) setListError(message(error)); });
    }, 0);
    return () => { window.clearTimeout(start); controller.abort(); };
  }, [serverId, location, page, search, hidden, sort, reload]);

  useEffect(() => () => {
    modalRequest.current?.abort();
    for (const controller of treeRequests.current.values()) controller.abort();
    treeRequests.current.clear();
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = () => setMenu(null);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target) && !menu.trigger?.contains(event.target)) dismiss();
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismiss();
        menu.trigger?.focus();
      }
    };
    menuRef.current?.querySelector('button')?.focus();
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', dismiss);
    document.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', dismiss);
      document.removeEventListener('keydown', keyboard);
    };
  }, [menu]);

  function go(next: Location, remember = true) {
    if (modalBusy || (location && virtualPath(next) === virtualPath(location))) return;
    if (location && remember) {
      setHistory(items => [...items.slice(-39), location]);
      setAhead([]);
    }
    setListing(null);
    setLocation(next);
    setEditingPath(false);
    setMenu(null);
    setSelected([]);
    setPathError('');
    setSearchInput('');
    setSearch('');
    setPage(1);
    setNotice('');
  }

  function changePath(event: FormEvent) {
    event.preventDefault();
    const raw = pathInput.trim();
    const fragments = raw.startsWith('/') ? raw.slice(1).split('/') : raw.split('/');
    const explicitRoot = raw.startsWith('/') && roots?.some(item => item.id === fragments[0]);
    const [root, ...parts] = explicitRoot ? fragments : [location?.root ?? '', ...fragments];
    if (parts.at(-1) === '') parts.pop();
    if ((!fullFilesystem && raw.startsWith('/') && !explicitRoot) || !roots?.some(item => item.id === root) || parts.some(part => !part || part === '.' || part === '..' || /[\\\u0000-\u001f]/.test(part))) {
      setPathError('Dùng đường dẫn tương đối hoặc /tên-workspace/thư-mục.');
      return;
    }
    setPathError('');
    setEditingPath(false);
    go({ root, path: parts.join('/') });
  }

  function loadTree(node: Location, treePage: number) {
    const key = virtualPath(node);
    if (treeRequests.current.has(key)) return;
    const controller = new AbortController();
    treeRequests.current.set(key, controller);
    setTree(previous => ({ ...previous, [key]: { children: previous[key]?.children ?? [], page: treePage, total: previous[key]?.total ?? 0, busy: true } }));
    void runFileTask(serverId, 'FILE_LIST', { ...node, page: treePage, limit: treePageSize, hidden }, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setTree(previous => ({ ...previous, [key]: { page: treePage, total: data.total, children: [
        ...(treePage === 1 ? [] : previous[key]?.children ?? []), ...data.entries.filter(entry => entry.type === 'directory'),
      ] } }));
    }).catch(error => {
      if (!controller.signal.aborted) setTree(previous => ({ ...previous, [key]: { ...previous[key], busy: false, error: message(error) } }));
    }).finally(() => { if (treeRequests.current.get(key) === controller) treeRequests.current.delete(key); });
  }

  function treeNode(node: Location, name: string, readable = true): ReactNode {
    const key = virtualPath(node);
    const state = tree[key];
    return <li key={key}>
      <div className={`flex min-w-0 items-center rounded-md ${location && key === virtualPath(location) ? 'bg-blue-100 font-semibold text-blue-700 dark:bg-blue-700/55 dark:text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
        <button type="button" aria-expanded={Boolean(expanded[key])} aria-label={`${expanded[key] ? 'Thu gọn' : 'Mở'} ${displayPath(node, fullFilesystem)}`} disabled={modalBusy || !readable}
          onClick={() => {
            setExpanded(previous => ({ ...previous, [key]: !previous[key] }));
            if (!expanded[key] && !state) loadTree(node, 1);
          }} className="rounded px-1 py-1.5 disabled:opacity-40"><ChevronRight className={`size-3.5 ${expanded[key] ? 'rotate-90' : ''}`} /></button>
        <button type="button" onClick={() => go(node)} disabled={modalBusy || !readable} title={displayPath(node, fullFilesystem)} className="flex min-w-0 flex-1 items-center gap-2 py-1 pr-2 text-left text-sm disabled:opacity-60">
          {node.path ? <Folder className="size-4 shrink-0 fill-amber-300 text-amber-600 dark:text-amber-300" aria-hidden /> : <FolderOpen className="size-4 shrink-0 text-blue-500" aria-hidden />}
          <span className="truncate">{name}</span>{!readable && <LockKeyhole className="size-3 shrink-0" aria-label="Chỉ xem tên" />}
        </button>
      </div>
      {expanded[key] && <ul className="ml-3 border-l border-slate-200 pl-1 dark:border-slate-800">
        {state?.children.map(child => treeNode({ root: node.root, path: child.path }, child.name, child.readable))}
        {state?.busy && <li className="p-1.5 text-xs text-slate-500">Đang tải…</li>}
        {state?.error && <li className="p-1.5 text-xs text-rose-700 dark:text-rose-300">{state.error} <button className="underline" onClick={() => loadTree(node, state.page)}>Thử lại</button></li>}
        {state && !state.busy && !state.error && state.page * treePageSize < state.total && <li><button type="button" className="p-1.5 text-xs underline" onClick={() => loadTree(node, state.page + 1)}>Tải thêm</button></li>}
      </ul>}
    </li>;
  }

  function closeModal() {
    modalRequest.current?.abort();
    setModal(null);
    setPreview(null);
    setStat(null);
    setContent('');
    setModalError('');
    setModalBusy(false);
  }

  function openEntry(entry: FileEntry, kind: 'preview' | 'stat') {
    if (!location) return;
    closeModal();
    const controller = new AbortController();
    modalRequest.current = controller;
    setModal({ kind, entry });
    setModalBusy(true);
    setModalStatus('PENDING');
    const params = { root: location.root, path: entry.path };
    const load = kind === 'preview'
      ? runFileTask(serverId, 'FILE_READ', params, controller.signal, setModalStatus).then(data => { if (!controller.signal.aborted) setPreview(data); })
      : runFileTask(serverId, 'FILE_STAT', params, controller.signal, setModalStatus).then(data => { if (!controller.signal.aborted) setStat(data.entry); });
    void load.catch(error => { if (!controller.signal.aborted) setModalError(message(error)); })
      .finally(() => { if (!controller.signal.aborted) setModalBusy(false); });
  }

  function openCreate(kind: 'newFile' | 'newDirectory') {
    closeModal();
    setNewName('');
    setModal({ kind });
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!location || !modal || modalBusy || (modal.kind !== 'newFile' && modal.kind !== 'newDirectory')) return;
    const name = newName.trim();
    if (!name || name === '.' || name === '..' || /[/\\\u0000-\u001f]/.test(name) || new TextEncoder().encode(name).length > 255 || new TextEncoder().encode(content).length > 2048) {
      setModalError('Tên chưa hợp lệ hoặc nội dung vượt 2 KiB.');
      return;
    }
    const controller = new AbortController();
    modalRequest.current = controller;
    setModalBusy(true);
    setModalError('');
    setModalStatus('PENDING');
    try {
      if (modal.kind === 'newFile') await runFileTask(serverId, 'FILE_CREATE', { ...location, name, content }, controller.signal, setModalStatus);
      else await runFileTask(serverId, 'DIRECTORY_CREATE', { ...location, name }, controller.signal, setModalStatus);
      if (controller.signal.aborted) return;
      const key = virtualPath(location);
      setTree(previous => { const { [key]: _removed, ...remaining } = previous; return remaining; });
      setExpanded(previous => ({ ...previous, [key]: false }));
      closeModal();
      setNotice(`Đã tạo ${name}.`);
      setReload(i => i + 1);
    } catch (error) {
      if (!controller.signal.aborted) { setModalError(message(error)); setModalBusy(false); }
    }
  }

  if (rootsError) return <div role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800 dark:bg-rose-500/10 dark:text-rose-300">{rootsError} <button className="underline" onClick={() => reloadRoots(i => i + 1)}>Thử lại</button></div>;
  if (!roots) return <p role="status" className="p-4 text-sm text-slate-500">Đang lấy workspace từ Agent…</p>;
  if (!location) return <p className="rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-800">Chưa có workspace được phép. Quản trị viên có thể thêm workspace trong cấu hình Agent qua SSH.</p>;

  const parts = location.path ? location.path.split('/') : [];
  const writable = roots.some(root => root.id === location.root && root.mode === 'READ_WRITE') && listing?.directory.writable;
  const creation = modal?.kind === 'newFile' || modal?.kind === 'newDirectory';
  const directory = location;
  const entries = listing?.entries ?? [];
  const selectedEntries = entries.filter(entry => selected.includes(entry.path));
  const display = (next: Location) => displayPath(next, fullFilesystem);

  function openPrimary(entry: FileEntry) {
    if (!entry.readable) return;
    if (entry.type === 'directory') go({ root: directory.root, path: entry.path });
    if (entry.type === 'file') openEntry(entry, 'preview');
  }

  function showMenu(entry: FileEntry, x: number, y: number, trigger?: HTMLButtonElement) {
    if (!selected.includes(entry.path)) setSelected([entry.path]);
    setMenu({
      entry, trigger,
      x: Math.max(8, Math.min(x, window.innerWidth - 208)),
      y: Math.max(8, Math.min(y, window.innerHeight - 112)),
    });
  }

  function toggleSelection(path: string) {
    setSelected(previous => previous.includes(path) ? previous.filter(item => item !== path) : [...previous, path]);
  }

  function entryControls(entry: FileEntry) {
    const Icon = fileIcon(entry);
    const label = entry.type === 'file' && entry.readable ? `Xem ${entry.name}` : entry.name;
    const icon = <Icon className={`size-5 shrink-0 ${entry.type === 'directory' ? 'fill-amber-300 text-amber-600 dark:text-amber-300' : 'text-slate-500 dark:text-indigo-200'}`} aria-hidden />;
    return <div className="flex min-w-0 items-center gap-2">
      {icon}
      {entry.readable && (entry.type === 'directory' || entry.type === 'file')
        ? <button type="button" title={entry.name} aria-label={label} onClick={() => openPrimary(entry)} className="min-w-0 truncate text-left font-medium hover:underline">{entry.name}</button>
        : <span className="truncate" title={entry.name}>{entry.name}</span>}
    </div>;
  }

  function entryMenuButton(entry: FileEntry) {
    return <button type="button" title="Thao tác" aria-label={`Thao tác ${entry.name}`} aria-expanded={menu?.entry.path === entry.path}
      className={iconButton} onClick={event => {
        const anchor = event.currentTarget.getBoundingClientRect();
        if (menu?.entry.path === entry.path) setMenu(null);
        else showMenu(entry, anchor.right - 196, anchor.bottom + 4, event.currentTarget);
      }}><Ellipsis className="size-4" aria-hidden /></button>;
  }

  return <section aria-label="File Manager" className="min-w-0 space-y-3">
    <div role="toolbar" aria-label="Điều hướng và thao tác tệp" className="flex flex-wrap items-center gap-2">
      <button type="button" title="Quay lại" aria-label="Quay lại" className={button} disabled={!history.length || modalBusy} onClick={() => {
        const previous = history.at(-1); if (!previous) return;
        setAhead(items => [...items, directory]);
        setHistory(items => items.slice(0, -1)); go(previous, false);
      }}><ArrowLeft className="size-4" /></button>
      <button type="button" title="Tiến tới" aria-label="Tiến tới" className={button} disabled={!ahead.length || modalBusy} onClick={() => {
        const next = ahead.at(-1); if (!next) return;
        setHistory(items => [...items, directory]);
        setAhead(items => items.slice(0, -1)); go(next, false);
      }}><ArrowRight className="size-4" /></button>
      <button type="button" title="Thư mục cha" aria-label="Thư mục cha" className={button} disabled={!location.path || modalBusy} onClick={() => go({ ...location, path: parentPath(location.path) })}><ArrowUp className="size-4" /></button>
      <button type="button" title="Làm mới thư mục" aria-label="Làm mới thư mục" className={button} disabled={(!listing && !listError) || modalBusy} onClick={() => setReload(i => i + 1)}><RefreshCw className="size-4" /></button>
      {editingPath
        ? <form onSubmit={changePath} className="flex min-w-44 flex-1 items-center gap-1">
          <input autoFocus aria-label="Đường dẫn" className={input} value={pathInput} maxLength={1058}
            onChange={event => setPathInput(event.target.value)} onKeyDown={event => {
              if (event.key === 'Escape') { setEditingPath(false); setPathError(''); }
            }} />
          <button type="submit" className={button}>Mở</button>
        </form>
        : <div className="flex min-h-9 min-w-44 flex-1 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 dark:border-slate-700 dark:bg-[#0c1425]">
          <HardDrive className="size-4 shrink-0 text-blue-600 dark:text-sky-400" aria-hidden />
          <nav aria-label="Đường dẫn thư mục" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1 text-sm">
            {[fullFilesystem ? '/' : location.root, ...parts].map((part, index) => <span key={index} className="inline-flex shrink-0 items-center gap-1">
              {index > 0 && <ChevronRight className="size-3 shrink-0 text-slate-400" aria-hidden />}
              <button type="button" className="max-w-40 truncate rounded px-1 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-800" title={part} disabled={modalBusy}
                aria-current={index === parts.length ? 'location' : undefined} onClick={() => go({ root: location.root, path: parts.slice(0, index).join('/') })}>{part}</button>
            </span>)}
          </nav>
          <button type="button" className={iconButton} title="Nhập đường dẫn" aria-label="Nhập đường dẫn" disabled={modalBusy} onClick={() => {
            setPathInput(display(location));
            setEditingPath(true);
          }}><Pencil className="size-3.5 text-slate-500 dark:text-slate-400" aria-hidden /></button>
        </div>}
      <form className="flex min-h-9 min-w-44 flex-1 items-center rounded-lg border border-slate-200 bg-white px-1 focus-within:border-blue-500 lg:max-w-64 dark:border-slate-700 dark:bg-[#0c1425]" onSubmit={event => {
        event.preventDefault(); setPage(1); setSearch(searchInput.trim());
      }}>
        <input type="search" aria-label="Tìm theo tên" placeholder="Tìm trong thư mục…" className="min-w-0 flex-1 bg-transparent pl-2 text-sm outline-none" value={searchInput} maxLength={100}
          onChange={event => { setSearchInput(event.target.value); if (!event.target.value && search) { setSearch(''); setPage(1); } }} />
        <button type="submit" aria-label="Tìm" className={iconButton}><Search className="size-4" aria-hidden /></button>
      </form>
      <button type="button" className={button} disabled={!writable || modalBusy} title={listing && !writable ? 'Thư mục chỉ đọc' : undefined} onClick={() => openCreate('newDirectory')}><Plus className="size-4" /> Thư mục<span className="sr-only"> mới</span></button>
      <button type="button" className={button} disabled={!writable || modalBusy} title={listing && !writable ? 'Thư mục chỉ đọc' : undefined} onClick={() => openCreate('newFile')}><Plus className="size-4" /> Tệp<span className="sr-only"> mới</span></button>
      <button type="button" className={button} aria-label="Tệp ẩn" title="Tệp ẩn" aria-pressed={hidden} onClick={() => {
        setHidden(!hidden); setPage(1); setTree({}); setExpanded({ [virtualPath(location)]: true });
        for (const controller of treeRequests.current.values()) controller.abort();
        treeRequests.current.clear();
      }}>{hidden ? <Eye className="size-4 text-blue-500" /> : <EyeOff className="size-4" />}</button>
      <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-[#10192b]">
        {([['list', List, 'Danh sách'], ['grid', LayoutGrid, 'Lưới']] as const).map(([mode, Icon, label]) =>
          <button key={mode} type="button" className={`${iconButton} ${view === mode ? 'bg-blue-100 text-blue-700 dark:bg-slate-700 dark:text-sky-300' : ''}`}
            aria-label={label} title={label} aria-pressed={view === mode} onClick={() => { setMenu(null); setView(mode); }}><Icon className="size-4" aria-hidden /></button>)}
      </div>
    </div>
    {pathError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{pathError}</p>}
    <div className="grid min-w-0 items-stretch gap-3 lg:min-h-[max(26rem,calc(100dvh-14rem))] lg:grid-cols-[clamp(12rem,18vw,16rem)_minmax(0,1fr)]">
      <details open className={`${card} lg:overflow-hidden`}>
        <summary className="cursor-pointer border-b border-slate-200 px-3 py-3 text-xs font-semibold uppercase tracking-wide dark:border-slate-800">Explorer</summary>
        <div className="max-h-48 overflow-auto px-2 py-2 lg:max-h-[calc(100dvh-17rem)]">
          <ul>{roots.map(root => treeNode({ root: root.id, path: '' }, fullFilesystem ? '/' : root.id))}</ul>
        </div>
      </details>
      <div className={`flex flex-col overflow-hidden ${card}`}>
        {!listing && !listError && <p role="status" className="p-4 text-sm text-slate-500">{listStatus === 'RUNNING' ? 'Agent đang đọc thư mục…' : 'Đang chờ Agent…'}</p>}
        {listError && <p role="alert" className="p-4 text-sm text-rose-700 dark:text-rose-300">{listError}</p>}
        {listing && <>
          {view === 'list' ? <div className="overflow-x-auto">
            <table className="w-full table-fixed text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-600 dark:border-slate-700 dark:bg-[#101a2d] dark:text-slate-300"><tr>
                <th className="w-10 px-3 py-3"><input aria-label="Chọn tất cả mục trên trang" type="checkbox" className={selection} disabled={!entries.length}
                  checked={entries.length > 0 && selectedEntries.length === entries.length} onChange={event => setSelected(event.target.checked ? entries.map(entry => entry.path) : [])} /></th>
                <th className="py-3" aria-sort={sort === 'asc' ? 'ascending' : 'descending'}><button type="button" aria-label="Sắp xếp theo tên" className="inline-flex items-center gap-1.5" onClick={() => { setSort(sort === 'asc' ? 'desc' : 'asc'); setPage(1); }}>Tên <ArrowUpDown className="size-3" /></button></th>
                <th className="hidden w-[13%] px-2 md:table-cell">Loại</th><th className="hidden w-[12%] px-2 sm:table-cell">Kích thước</th>
                <th className="hidden w-[19%] px-2 xl:table-cell">Chỉnh sửa</th><th className="hidden w-[10%] px-2 xl:table-cell">Quyền</th>
                <th className="hidden w-[13%] px-2 xl:table-cell">Owner</th><th className="w-11"><span className="sr-only">Thao tác</span></th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {entries.map(entry => <tr key={entry.path}
                  className={selected.includes(entry.path) ? 'bg-blue-50 dark:bg-blue-700/25' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}
                  onContextMenu={event => { event.preventDefault(); showMenu(entry, event.clientX, event.clientY); }}
                  onDoubleClick={event => { if (!(event.target instanceof Element) || !event.target.closest('button,input')) openPrimary(entry); }}>
                  <td className="px-3"><input aria-label={`Chọn ${entry.name}`} type="checkbox" className={selection} checked={selected.includes(entry.path)} onChange={() => toggleSelection(entry.path)} /></td>
                  <td className="py-2.5 pr-2">{entryControls(entry)}</td>
                  <td className="hidden truncate px-2 text-xs md:table-cell">{titleType[entry.type]}</td>
                  <td className="hidden truncate px-2 text-xs sm:table-cell">{entry.type === 'file' ? formatBytes(entry.size) : '—'}</td>
                  <td className="hidden truncate px-2 text-xs xl:table-cell">{formatDateTime(entry.modifiedAt)}</td>
                  <td className="hidden px-2 xl:table-cell"><span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-xs dark:border-slate-700 dark:bg-[#172339]">{entry.mode}</span></td>
                  <td className="hidden truncate px-2 text-xs xl:table-cell" title={entry.owner ?? undefined}>{entry.owner ?? '—'}</td>
                  <td>{entryMenuButton(entry)}</td>
                </tr>)}
              </tbody>
            </table>
          </div> : <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2 p-3">
            {entries.map(entry => <li key={entry.path} className={`min-w-0 rounded-lg border border-slate-200 px-2 py-2 text-sm dark:border-slate-700 ${selected.includes(entry.path) ? 'bg-blue-50 dark:bg-blue-700/25' : ''}`}
              onContextMenu={event => { event.preventDefault(); showMenu(entry, event.clientX, event.clientY); }}>
              <div className="flex items-center justify-between">
                <input aria-label={`Chọn ${entry.name}`} type="checkbox" className={selection} checked={selected.includes(entry.path)} onChange={() => toggleSelection(entry.path)} />
                {entryMenuButton(entry)}
              </div>
              {entryControls(entry)}
              <p className="mt-1 truncate pl-7 text-xs text-slate-500 dark:text-slate-400">{entry.type === 'file' ? formatBytes(entry.size) : titleType[entry.type]}</p>
            </li>)}
          </ul>}
          {!listing.entries.length && <p className="p-4 text-sm text-slate-500">{search ? 'Không tìm thấy tên phù hợp.' : 'Thư mục trống.'}</p>}
          <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-200 bg-slate-50/80 px-3 py-2.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-[#101a2d] dark:text-slate-300">
            <span className="flex min-w-0 items-center gap-2"><Folder className="size-4 shrink-0 text-blue-500" aria-hidden />
              <span className="truncate">{selectedEntries.length ? `Đã chọn ${selectedEntries.length} mục${selectedEntries.length === 1 ? `: ${selectedEntries[0].name}` : ''}` : writable ? 'Chưa chọn mục' : 'Chỉ đọc'}</span>
            </span>
            <span className="ml-auto">Tổng: {listing.total} mục</span>
            <span className="max-w-36 truncate border-l border-slate-200 pl-3 dark:border-slate-700" title={display(location)}>{display(location)}</span>
            {listing.total > pageSize && <div className="flex items-center gap-2">
              <button type="button" className={button} disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</button>
              <span>{page}/{Math.ceil(listing.total / pageSize)}</span>
              <button type="button" className={button} disabled={page * pageSize >= listing.total} onClick={() => setPage(page + 1)}>Sau</button>
            </div>}
          </div>
        </>}
      </div>
    </div>

    {menu && createPortal(<div ref={menuRef} role="group" aria-label={`Thao tác cho ${menu.entry.name}`}
      className={`fixed z-50 w-48 p-1.5 shadow-xl dark:bg-[#151e30] ${card}`} style={{ left: menu.x, top: menu.y }}>
      {menu.entry.readable && (menu.entry.type === 'directory' || menu.entry.type === 'file') &&
        <button type="button" className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-700" onClick={() => {
          setMenu(null); openPrimary(menu.entry);
        }}>
          {menu.entry.type === 'directory' ? <FolderOpen className="size-4" /> : <Eye className="size-4" />}
          {menu.entry.type === 'directory' ? 'Mở thư mục' : 'Xem tệp'}
        </button>}
      <button type="button" className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-700" onClick={() => {
        setMenu(null); openEntry(menu.entry, 'stat');
      }}><Info className="size-4" /> Thông tin</button>
    </div>, document.body)}
    {notice && createPortal(<div role="status" className="fixed right-4 bottom-4 z-50 flex w-max max-w-[calc(100%-2rem)] items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 shadow-lg dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 break-all">{notice}</span>
      <button type="button" aria-label="Đóng thông báo" className="ml-2 shrink-0 opacity-70 hover:opacity-100" onClick={() => setNotice('')}><X className="size-4" /></button>
    </div>, document.body)}
    {modal && <Dialog title={'entry' in modal ? modal.entry.name : modal.kind === 'newFile' ? 'Tạo tệp' : 'Tạo thư mục'} busy={Boolean(creation && modalBusy)} close={closeModal}>
      <p className="mb-3 break-all text-xs text-slate-500 dark:text-slate-400">{display('entry' in modal ? { ...location, path: modal.entry.path } : location)}</p>
      {modal.kind === 'preview' && preview && <Suspense fallback={<p role="status">Đang mở trình xem…</p>}><FilePreview preview={preview} /></Suspense>}
      {modal.kind === 'stat' && stat && <dl className="grid grid-cols-2 gap-3 text-sm">
        <div><dt>Loại</dt><dd>{titleType[stat.type]}</dd></div><div><dt>Kích thước</dt><dd>{stat.type === 'file' ? formatBytes(stat.size) : '—'}</dd></div>
        <div><dt>Chỉnh sửa</dt><dd>{formatDateTime(stat.modifiedAt)}</dd></div><div><dt>Quyền</dt><dd>{stat.mode} · {stat.readable ? 'Đọc' : 'Không đọc'} · {stat.writable ? 'Ghi' : 'Không ghi'}</dd></div>
        <div><dt>Owner / group</dt><dd>{stat.owner ?? '—'} / {stat.group ?? '—'}</dd></div>
      </dl>}
      {creation && <form onSubmit={create} className="space-y-3">
        <label className="block text-sm">Tên<input required autoFocus className={input} value={newName} maxLength={255} disabled={modalBusy} onChange={event => setNewName(event.target.value)} /></label>
        {modal.kind === 'newFile' && <label className="block text-sm">Nội dung ban đầu <span className="text-xs text-slate-500">(tùy chọn, tối đa 2 KiB)</span><textarea rows={5} className={`${input} mt-1 p-2 font-mono`} maxLength={2048} disabled={modalBusy} value={content} onChange={event => setContent(event.target.value)} /></label>}
        <button type="submit" disabled={modalBusy} className={`${button} bg-blue-600 text-white hover:bg-blue-700 dark:hover:bg-blue-700`}>Tạo {modal.kind === 'newFile' ? 'tệp' : 'thư mục'}</button>
      </form>}
      {modalBusy && <p role="status" className="mt-3 text-sm text-slate-500">{modalStatus === 'RUNNING' ? 'Agent đang xử lý…' : 'Đang chờ Agent…'}</p>}
      {modalError && <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">{modalError}</p>}
    </Dialog>}
  </section>;
}
