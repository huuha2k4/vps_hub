import { ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, CheckCircle2, ChevronRight, CodeXml, Ellipsis, Eye, EyeOff, File, FileCog, FileText, Folder, FolderOpen, HardDrive, Info, LayoutGrid, List, LockKeyhole, Pencil, Plus, RefreshCw, Search, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { isComposeFile, linkedCompose } from '../routes/docker-path';
import { formatBytes, formatDateTime } from '../lib/format';
import { cancelQueuedArchive, FileTaskError, runFileTask, type ArchiveFormat, type FileEntry, type FileList, type FileRoot, type FileTransfer } from '../services/file-manager';
import type { TaskStatus } from '../types/api';
import { FileEditorPane } from './file-editor-pane';
import { isDirtyFile, useFileTabs } from './use-file-tabs';
import { permissionLabel } from './agent-permissions';
import type { AgentPermissions } from '../types/api';
import { droppedFiles, pickDirectory, type ConflictPolicy } from '../services/file-transfer';
import { TransferProgress, useFileTransfers } from './file-transfer-panel';

const pageSize = 30;
const treePageSize = pageSize;
const button = 'inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-[#10192b] dark:hover:bg-slate-800';
const input = 'min-h-9 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-sm dark:border-slate-700 dark:bg-slate-950';
const card = 'min-w-0 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0d1424]';
const iconButton = 'grid size-8 shrink-0 place-items-center rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-700';
const menuButton = 'flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-700';
const selection = 'accent-blue-600 focus-visible:outline-blue-500 dark:accent-blue-500';
const titleType = { directory: 'Thư mục', file: 'Tệp', symlink: 'Liên kết', special: 'Tệp đặc biệt' };
type Location = { root: string; path: string };
type TreeState = { children: FileEntry[]; page: number; total: number; busy?: boolean; error?: string };
type Modal = { kind: 'newFile' | 'newDirectory' } | { kind: 'stat' | 'rename' | 'duplicate'; entry: FileEntry }
  | { kind: 'delete'; entries: FileEntry[] };
type EntryMenu = { entry: FileEntry; x: number; y: number; trigger?: HTMLButtonElement; touch: boolean };
type Clipboard = { root: string; entries: FileEntry[]; move: boolean };
type ArchiveChoice = { extract: boolean; entries: FileEntry[]; location: Location };
type ArchiveJob = { name: string; status: TaskStatus; taskId?: string; error?: string };
const archiveExtension = /\.(tar\.gz|tgz|zip|tar)$/i;
const virtualPath = ({ root, path }: Location) => `/${root}${path ? `/${path}` : ''}`;
const displayPath = (location: Location, fullFilesystem: boolean) => fullFilesystem && location.root === 'filesystem' ? `/${location.path}` : virtualPath(location);
const parentPath = (value: string) => value.split('/').slice(0, -1).join('/');
const joinPath = (parent: string, name: string) => parent ? `${parent}/${name}` : name;
const writeUncertain = (error: unknown) => error instanceof FileTaskError &&
  ['FILE_WRITE_OUTCOME_UNKNOWN', 'FILE_PARTIAL_FAILURE'].includes(error.code);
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

export default function FileManager({ serverId, advanced, archives, transferEnabled, onDirtyChange, permissionMode, onPermissionGuide, initial, mode, dockerAvailable }: {
  serverId: string; advanced: boolean; archives: boolean; transferEnabled?: boolean; onDirtyChange?: (dirty: boolean) => void;
  permissionMode?: AgentPermissions['mode'];
  onPermissionGuide?: () => void;
  initial?: Location;
  mode?: string | null;
  dockerAvailable?: boolean;
}) {
  const navigate = useNavigate();
  const initialRoot = initial?.root;
  const initialPath = initial?.path;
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
  const [hidden, setHidden] = useState(mode === 'edit' && Boolean(initialPath?.split('/').at(-1)?.startsWith('.')));
  const [sort, setSort] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [listing, setListing] = useState<FileList | null>(null);
  const [listError, setListError] = useState('');
  const [pathError, setPathError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [listStatus, setListStatus] = useState<TaskStatus>('PENDING');
  const [tree, setTree] = useState<Record<string, TreeState>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<Modal | null>(null);
  const [modalError, setModalError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);
  const [modalStatus, setModalStatus] = useState<TaskStatus>('PENDING');
  const [writeBlocked, setWriteBlocked] = useState(false);
  const [stat, setStat] = useState<FileEntry | null>(null);
  const [newName, setNewName] = useState('');
  const [content, setContent] = useState('');
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [selected, setSelected] = useState<string[]>([]);
  const [menu, setMenu] = useState<EntryMenu | null>(null);
  const [clipboard, setClipboard] = useState<Clipboard | null>(null);
  const [archiveChoice, setArchiveChoice] = useState<ArchiveChoice | null>(null);
  const [archiveJob, setArchiveJob] = useState<ArchiveJob | null>(null);
  const [archiveName, setArchiveName] = useState('');
  const [archiveParent, setArchiveParent] = useState('');
  const [archiveFormat, setArchiveFormat] = useState<ArchiveFormat>('zip');
  const [uploadTarget, setUploadTarget] = useState('');
  const [uploadConflict, setUploadConflict] = useState<ConflictPolicy>('skip');
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const archiveRequest = useRef<AbortController | null>(null);
  const transfers = useFileTransfers(serverId, target => refreshAffected([target]));
  const selectionAnchor = useRef<string | null>(null);
  const touchPress = useRef<{ timer: number; x: number; y: number } | null>(null);
  const consumedPress = useRef(false);
  const shortcut = useRef<(event: KeyboardEvent) => void>(() => {});
  const menuRef = useRef<HTMLDivElement>(null);
  const modalRequest = useRef<AbortController | null>(null);
  const treeRequests = useRef(new Map<string, AbortController>());
  const tableScroll = useRef<HTMLDivElement>(null);
  const directoryPanel = useRef<HTMLDivElement>(null);
  const editorHost = useRef<HTMLDivElement>(null);
  const listScroll = useRef<{ windowY: number; listY: number; top: number; left: number } | null>(null);
  const currentLocation = useRef(location);
  currentLocation.current = location;
  const fullFilesystem = roots?.length === 1 && roots[0].id === 'filesystem' && roots[0].mode === 'READ_WRITE';
  const tabs = useFileTabs(serverId, file => {
    setNotice(`Đã lưu ${file.entry.name}.`);
    const current = currentLocation.current;
    if (current?.root === file.root && current.path === parentPath(file.entry.path)) setReload(value => value + 1);
  }, onDirtyChange);
  const viewingFile = Boolean(tabs.active);
  const openTab = useRef(tabs.open);
  openTab.current = tabs.open;

  useEffect(() => {
    if (mode !== 'edit' || !initialRoot || !initialPath || !roots?.some(root => root.id === initialRoot)) return;
    const controller = new AbortController();
    void runFileTask(serverId, 'FILE_STAT', { root: initialRoot, path: initialPath }, controller.signal)
      .then(({ entry }) => {
        if (!controller.signal.aborted && entry.type === 'file' && entry.readable) {
          openTab.current(initialRoot, entry, advanced && entry.actions?.edit === true);
        }
      }).catch(error => { if (!controller.signal.aborted) setActionError(message(error)); });
    return () => controller.abort();
  }, [serverId, roots, initialRoot, initialPath, mode, advanced]);

  useEffect(() => () => archiveRequest.current?.abort(), []);

  useEffect(() => {
    const key = (event: KeyboardEvent) => shortcut.current(event);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  useLayoutEffect(() => {
    const pane = editorHost.current;
    if (viewingFile && pane && (window.innerWidth < 1024 || pane.getBoundingClientRect().top < 0)) pane.scrollIntoView({ block: 'start' });
  }, [viewingFile]);

  useLayoutEffect(() => {
    if (!viewingFile && listing && listScroll.current) {
      const saved = listScroll.current;
      if (tableScroll.current) {
        tableScroll.current.scrollTop = saved.top;
        tableScroll.current.scrollLeft = saved.left;
      }
      const listY = directoryPanel.current ? directoryPanel.current.getBoundingClientRect().top + window.scrollY : saved.listY;
      const top = saved.windowY < saved.listY ? saved.windowY : saved.windowY + listY - saved.listY;
      window.scrollTo({ top, behavior: 'instant' });
      listScroll.current = null;
    }
  }, [viewingFile, listing]);

  useEffect(() => {
    const controller = new AbortController();
    const start = window.setTimeout(() => {
      setRoots(null);
      setRootsError('');
      void runFileTask(serverId, 'FILE_ROOTS', {}, controller.signal).then(data => {
        if (controller.signal.aborted) return;
        setRoots(data.roots);
        const chosen = data.roots.find(root => root.id === initialRoot);
        const first = chosen ?? data.roots[0];
        if (first) {
          const next = chosen && initialPath ? mode === 'edit' ? parentPath(initialPath) : initialPath : '';
          setLocation({ root: first.id, path: next });
          setPathInput(virtualPath({ root: first.id, path: next }));
          setExpanded({ [virtualPath({ root: first.id, path: '' })]: true });
        }
      }).catch(error => { if (!controller.signal.aborted) setRootsError(message(error)); });
    }, 0);
    return () => { window.clearTimeout(start); controller.abort(); };
  }, [serverId, rootsReload, initialRoot, initialPath, mode]);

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
          if (page === 1 && !search) {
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
    if (touchPress.current) window.clearTimeout(touchPress.current.timer);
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
    if (modalBusy) return;
    tabs.activate(null);
    if (location && virtualPath(next) === virtualPath(location)) return;
    listScroll.current = null;
    if (location && remember) {
      setHistory(items => [...items.slice(-39), location]);
      setAhead([]);
    }
    setListing(null);
    setLocation(next);
    setEditingPath(false);
    setMenu(null);
    setSelected([]);
    selectionAnchor.current = null;
    setPathError('');
    setSearchInput('');
    setSearch('');
    setPage(1);
    setNotice('');
    setActionError('');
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
    void runFileTask(serverId, 'FILE_LIST', { ...node, page: treePage, limit: treePageSize, hidden, sort }, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setTree(previous => ({ ...previous, [key]: { page: treePage, total: data.total, children: [
        ...(treePage === 1 ? [] : previous[key]?.children ?? []), ...data.entries.filter(entry => entry.type === 'directory'),
      ] } }));
    }).catch(error => {
      if (!controller.signal.aborted) setTree(previous => ({ ...previous, [key]: { ...previous[key], busy: false, error: message(error) } }));
    }).finally(() => { if (treeRequests.current.get(key) === controller) treeRequests.current.delete(key); });
  }

  function changeSort() {
    for (const controller of treeRequests.current.values()) controller.abort();
    treeRequests.current.clear();
    const complete = Object.fromEntries(Object.entries(tree).filter(([, state]) =>
      !state.busy && !state.error && state.page * treePageSize >= state.total,
    ).map(([key, state]) => [key, { ...state, children: [...state.children].reverse() }]));
    const refreshedKey = location && !search ? virtualPath(location) : null;
    // A partial branch contains the old leading page. Reload it only when needed.
    setExpanded(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key in complete || key === refreshedKey)));
    setTree(complete);
    setListing(null);
    setPage(1);
    setSort(previous => previous === 'asc' ? 'desc' : 'asc');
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
    setWriteBlocked(false);
    setStat(null);
    setContent('');
    setModalError('');
    setModalBusy(false);
  }

  function openStat(entry: FileEntry) {
    if (!location) return;
    closeModal();
    const controller = new AbortController();
    modalRequest.current = controller;
    setModal({ kind: 'stat', entry });
    setModalBusy(true);
    setModalStatus('PENDING');
    const params = { root: location.root, path: entry.path };
    void runFileTask(serverId, 'FILE_STAT', params, controller.signal, setModalStatus)
      .then(data => { if (!controller.signal.aborted) setStat(data.entry); })
      .catch(error => { if (!controller.signal.aborted) setModalError(message(error)); })
      .finally(() => { if (!controller.signal.aborted) setModalBusy(false); });
  }

  function rememberListScroll() {
    if (viewingFile) return;
    const listY = (directoryPanel.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
    listScroll.current = { windowY: window.scrollY, listY, top: tableScroll.current?.scrollTop ?? 0,
      left: tableScroll.current?.scrollLeft ?? 0 };
  }

  function refreshAffected(paths: Location[]) {
    const keys = new Set(paths.map(virtualPath));
    for (const [key, controller] of treeRequests.current) {
      if ([...keys].some(base => key === base || key.startsWith(`${base}/`))) {
        controller.abort();
        treeRequests.current.delete(key);
      }
    }
    setTree(previous => Object.fromEntries(Object.entries(previous)
      .filter(([key]) => ![...keys].some(base => key === base || key.startsWith(`${base}/`)))));
    setExpanded(previous => Object.fromEntries(Object.entries(previous)
      .filter(([key]) => ![...keys].some(base => key === base || key.startsWith(`${base}/`)))));
    if (currentLocation.current && keys.has(virtualPath(currentLocation.current))) {
      setSelected([]);
      selectionAnchor.current = null;
      setReload(value => value + 1);
    }
  }

  function openArchive(extract: boolean, entries: FileEntry[]) {
    if (!location || archiveRequest.current || entries.length < 1 || entries.length > 20) return;
    setMenu(null);
    setArchiveChoice({ extract, entries, location });
    setArchiveName(extract ? entries[0].name.replace(archiveExtension, '') : entries.length === 1 ? entries[0].name : 'archive');
    setArchiveParent(location.path);
    setArchiveFormat('zip');
  }

  async function startArchive(event: FormEvent) {
    event.preventDefault();
    if (!archiveChoice || archiveRequest.current) return;
    const { entries, extract, location: source } = archiveChoice;
    const controller = new AbortController();
    archiveRequest.current = controller;
    const name = extract ? archiveName : `${archiveName}.${archiveFormat}`;
    const parent = archiveParent.replace(/^\/+|\/+$/g, '');
    const destination = joinPath(parent, name);
    setArchiveChoice(null);
    setArchiveJob({ name, status: 'PENDING' });
    const status = (status: TaskStatus) => setArchiveJob(job => job && { ...job, status });
    const queued = (taskId: string) => setArchiveJob(job => job && { ...job, taskId });
    try {
      if (extract) await runFileTask(serverId, 'FILE_ARCHIVE_EXTRACT', { root: source.root, path: entries[0].path, destination }, controller.signal, status, queued);
      else await runFileTask(serverId, 'FILE_ARCHIVE_CREATE', { root: source.root, paths: entries.map(entry => entry.path), destination, format: archiveFormat }, controller.signal, status, queued);
      if (!controller.signal.aborted) {
        status('SUCCESS');
        refreshAffected([{ root: source.root, path: parent }]);
      }
    } catch (error) {
      if (!controller.signal.aborted) setArchiveJob(job => job && { ...job,
        status: error instanceof FileTaskError && error.code === 'FILE_TASK_CANCELLED' ? 'CANCELLED' : 'FAILED', error: message(error) });
    } finally {
      if (archiveRequest.current === controller) archiveRequest.current = null;
    }
  }

  function startWrite() {
    const controller = new AbortController();
    modalRequest.current = controller;
    setModalBusy(true);
    setModalStatus('PENDING');
    setModalError('');
    return controller;
  }

  function confirmDelete(items: FileEntry[]) {
    if (!items.length || items.length > 20) {
      setActionError('Mỗi thao tác xóa hỗ trợ từ 1 đến 20 mục.');
      return;
    }
    closeModal();
    setMenu(null);
    setModal({ kind: 'delete', entries: items });
  }

  async function applyMutation(event: FormEvent) {
    event.preventDefault();
    if (!location || !modal || modalBusy || writeBlocked) return;
    if (modal.kind !== 'rename' && modal.kind !== 'duplicate' && modal.kind !== 'delete') return;
    const name = newName;
    if (modal.kind !== 'delete' && (!name || name === '.' || name === '..' || /[/\\\u0000-\u001f\u007f]/.test(name) ||
      new TextEncoder().encode(name).length > 255 || name === modal.entry.name)) {
      setModalError('Hãy nhập một tên mới hợp lệ.');
      return;
    }
    const controller = startWrite();
    try {
      if (modal.kind === 'delete') {
        await runFileTask(serverId, 'FILE_DELETE', { root: location.root, paths: modal.entries.map(entry => entry.path) },
          controller.signal, setModalStatus);
      } else {
        const destination = joinPath(parentPath(modal.entry.path), name);
        await runFileTask(serverId, modal.kind === 'rename' ? 'FILE_RENAME' : 'FILE_DUPLICATE',
          { root: location.root, path: modal.entry.path, destination }, controller.signal, setModalStatus);
      }
      if (controller.signal.aborted) return;
      refreshAffected([location]);
      setNotice(modal.kind === 'delete' ? `Đã xóa ${modal.entries.length} mục.` : `Đã tạo tên ${name}.`);
      closeModal();
    } catch (error) {
      if (controller.signal.aborted) return;
      setModalError(message(error));
      setModalBusy(false);
      if (writeUncertain(error)) {
        setWriteBlocked(true);
        refreshAffected([location]);
      }
    }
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

  shortcut.current = () => {};
  if (rootsError) return <div role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800 dark:bg-rose-500/10 dark:text-rose-300">{rootsError} <button className="underline" onClick={() => reloadRoots(i => i + 1)}>Thử lại</button></div>;
  if (!roots) return <p role="status" className="p-4 text-sm text-slate-500">Đang lấy workspace từ Agent…</p>;
  if (!location) return <div className="rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-800">
    <p>{permissionLabel(permissionMode)} · Chưa có workspace được phép. Quản trị viên có thể thêm workspace trong cấu hình Agent qua SSH.</p>
    {onPermissionGuide && <button type="button" onClick={onPermissionGuide} className="mt-2 underline">Hướng dẫn chuyển sang Administrator</button>}
  </div>;

  const parts = location.path ? location.path.split('/') : [];
  const workspaceWritable = roots.some(root => root.id === location.root && root.mode === 'READ_WRITE');
  const writable = workspaceWritable && listing?.directory.writable;
  const readonlyReason = !workspaceWritable ? 'Workspace được cấu hình chỉ đọc.'
    : permissionMode === 'STANDARD' ? 'Quyền Linux hoặc sandbox systemd giới hạn ghi vào thư mục này.'
      : 'Agent không có quyền ghi tại đây. Kiểm tra mount và vùng filesystem được bảo vệ.';
  const creation = modal?.kind === 'newFile' || modal?.kind === 'newDirectory';
  const directory = location;
  const entries = listing?.entries ?? [];
  const selectedEntries = entries.filter(entry => selected.includes(entry.path));
  const mutation = modal?.kind === 'rename' || modal?.kind === 'duplicate' || modal?.kind === 'delete';
  const display = (next: Location) => displayPath(next, fullFilesystem);
  const canChange = (entry: FileEntry) => advanced && entry.actions?.change === true;
  const canCopy = (entry: FileEntry) => advanced && entry.actions?.copy === true;
  const canWriteHere = advanced && listing?.directory.actions?.destination === true;
  const canPaste = Boolean(canWriteHere && clipboard && clipboard.root === directory.root &&
    clipboard.entries.every(entry => directory.path !== entry.path && !directory.path.startsWith(`${entry.path}/`)));

  function openPrimary(entry: FileEntry) {
    if (!entry.readable) return;
    if (entry.type === 'directory') go({ root: directory.root, path: entry.path });
    if (entry.type === 'file') {
      rememberListScroll();
      tabs.open(directory.root, entry, advanced && entry.actions?.edit === true);
    }
  }

  function showMenu(entry: FileEntry, x: number, y: number, trigger?: HTMLButtonElement, touch = false) {
    if (!selected.includes(entry.path)) setSelected([entry.path]);
    setMenu({
      entry, trigger, touch: touch || window.matchMedia('(max-width: 639px)').matches,
      x: Math.max(8, Math.min(x, window.innerWidth - 232)),
      y: Math.max(8, Math.min(y, window.innerHeight - 330)),
    });
  }

  function toggleSelection(path: string) {
    selectionAnchor.current = path;
    setSelected(previous => previous.includes(path) ? previous.filter(item => item !== path) : [...previous, path]);
  }

  function selectGesture(event: MouseEvent, entry: FileEntry) {
    if (!event.shiftKey && !event.ctrlKey && !event.metaKey) return false;
    event.preventDefault();
    event.stopPropagation();
    const from = entries.findIndex(item => item.path === selectionAnchor.current);
    const to = entries.findIndex(item => item.path === entry.path);
    if (event.shiftKey && from >= 0 && to >= 0) {
      const range = entries.slice(Math.min(from, to), Math.max(from, to) + 1).map(item => item.path);
      setSelected(previous => event.ctrlKey || event.metaKey ? [...new Set([...previous, ...range])] : range);
    } else toggleSelection(entry.path);
    return true;
  }

  function selectRow(event: MouseEvent, entry: FileEntry) {
    if (event.target instanceof Element && event.target.closest('button,input')) return;
    if (!selectGesture(event, entry)) {
      selectionAnchor.current = entry.path;
      setSelected([entry.path]);
    }
  }

  function stopPress() {
    if (touchPress.current) window.clearTimeout(touchPress.current.timer);
    touchPress.current = null;
  }

  function pressHandlers(entry: FileEntry) {
    return {
      onPointerDown: (event: ReactPointerEvent) => {
        if (modalBusy) return;
        stopPress();
        consumedPress.current = false;
        if (event.pointerType !== 'touch') return;
        const x = event.clientX, y = event.clientY;
        touchPress.current = { x, y, timer: window.setTimeout(() => {
          consumedPress.current = true;
          showMenu(entry, x, y, undefined, true);
        }, 500) };
      },
      onPointerMove: (event: ReactPointerEvent) => {
        const start = touchPress.current;
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) stopPress();
      },
      onPointerUp: stopPress,
      onPointerCancel: stopPress,
      onClickCapture: (event: MouseEvent) => {
        if (consumedPress.current) {
          event.preventDefault(); event.stopPropagation(); consumedPress.current = false;
        }
      },
    };
  }

  function openNamed(entry: FileEntry, kind: 'rename' | 'duplicate') {
    closeModal();
    setMenu(null);
    const split = entry.type === 'file' ? entry.name.lastIndexOf('.') : -1;
    const duplicateName = split > 0 ? `${entry.name.slice(0, split)} - bản sao${entry.name.slice(split)}` : `${entry.name} - bản sao`;
    setNewName(kind === 'rename' ? entry.name : duplicateName);
    setModal({ kind, entry });
  }

  function copyToClipboard(items: FileEntry[], move: boolean) {
    if (!items.length || items.length > 20 || !items.every(entry => move ? canChange(entry) : canCopy(entry))) {
      setActionError('Chọn tối đa 20 mục có quyền thực hiện thao tác này.');
      return;
    }
    setClipboard({ root: directory.root, entries: items, move });
    setMenu(null);
    setActionError('');
    setNotice(move ? 'Đã cắt mục đã chọn.' : 'Đã sao chép mục đã chọn.');
  }

  async function paste() {
    if (!canPaste || !clipboard || modalBusy) return;
    setActionError('');
    const controller = startWrite();
    const affected = [directory];
    const action: FileTransfer = clipboard.move ? 'FILE_MOVE' : 'FILE_COPY';
    let completed = 0;
    try {
      for (const entry of clipboard.entries) {
        if (controller.signal.aborted) return;
        const destination = joinPath(directory.path, entry.name);
        if (entry.path === destination) throw new Error('Mục đã nằm trong thư mục này. Dùng Nhân bản để chọn tên khác.');
        if (clipboard.move) affected.push({ root: directory.root, path: parentPath(entry.path) });
        await runFileTask(serverId, action, { root: directory.root, path: entry.path, destination }, controller.signal);
        completed++;
      }
      if (controller.signal.aborted) return;
      setNotice(`Đã ${clipboard.move ? 'di chuyển' : 'sao chép'} ${completed} mục.`);
      if (clipboard.move) setClipboard(null);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (writeUncertain(error) || completed > 0 && clipboard.move) setClipboard(null);
      setActionError(`${completed ? `Đã xử lý ${completed} mục. ` : ''}${message(error)}`);
    } finally {
      if (!controller.signal.aborted) {
        refreshAffected(affected);
        setModalBusy(false);
      }
    }
  }

  shortcut.current = event => {
    if (!advanced || viewingFile || event.defaultPrevented || event.repeat || modalBusy || modal ||
      (event.target instanceof Element && event.target.closest('input:not([type="checkbox"]), textarea, [contenteditable="true"], select'))) return;
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (modifier && key === 'v' && canPaste) { event.preventDefault(); void paste(); }
    if (modifier && (key === 'c' || key === 'x') && selectedEntries.length && !window.getSelection()?.toString()) {
      event.preventDefault(); copyToClipboard(selectedEntries, key === 'x');
    }
    if (key === 'delete' && selectedEntries.length && selectedEntries.every(canChange)) {
      event.preventDefault(); confirmDelete(selectedEntries);
    }
    if (key === 'f2' && selectedEntries.length === 1 && canChange(selectedEntries[0])) {
      event.preventDefault(); openNamed(selectedEntries[0], 'rename');
    }
  };

  function entryControls(entry: FileEntry) {
    const Icon = fileIcon(entry);
    const label = entry.type === 'file' && entry.readable ? `Xem ${entry.name}` : entry.name;
    const icon = <Icon className={`size-5 shrink-0 ${entry.type === 'directory' ? 'fill-amber-300 text-amber-600 dark:text-amber-300' : 'text-slate-500 dark:text-indigo-200'}`} aria-hidden />;
    return <div className="flex min-w-0 items-center gap-2">
      {icon}
      {entry.readable && (entry.type === 'directory' || entry.type === 'file')
        ? <button type="button" title={entry.name} aria-label={label} onClick={event => { if (!selectGesture(event, entry)) openPrimary(entry); }} className="min-w-0 truncate text-left font-medium hover:underline">{entry.name}</button>
        : <span className="truncate" title={entry.name}>{entry.name}</span>}
    </div>;
  }

  function entryMenuButton(entry: FileEntry) {
    return <button type="button" title="Thao tác" aria-label={`Thao tác ${entry.name}`} disabled={modalBusy} aria-expanded={menu?.entry.path === entry.path}
      className={iconButton} onClick={event => {
        const anchor = event.currentTarget.getBoundingClientRect();
        if (menu?.entry.path === entry.path) setMenu(null);
        else showMenu(entry, anchor.right - 196, anchor.bottom + 4, event.currentTarget);
      }}><Ellipsis className="size-4" aria-hidden /></button>;
  }

  const canDownload = (entry: FileEntry) => entry.readable && (entry.type === 'file' || entry.type === 'directory');
  const requestDownload = (items: FileEntry[]) => {
    if (!items.length || items.length > 20 || !items.every(canDownload)) return;
    setMenu(null);
    void transfers.download(directory, items.map(entry => entry.path), items.length === 1 && items[0].type === 'file');
  };
  function selectUploads(files: File[]) {
    setUploadTarget(directory.path);
    setUploadConflict('skip');
    transfers.choose(files.map(file => ({ file, relative: file.webkitRelativePath || file.name })), directory);
  }
  return <section aria-label="File Manager" className="min-w-0 space-y-3"
    onDragOver={event => { if (transferEnabled && writable && event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
    onDrop={event => {
      if (!transferEnabled || !writable || !event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      setUploadTarget(directory.path);
      setUploadConflict('skip');
      void droppedFiles(event.dataTransfer).then(files => transfers.choose(files, directory)).catch(transfers.error);
    }}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
      <span className="rounded-md border border-slate-200 px-2 py-1 dark:border-slate-800">Agent · {permissionLabel(permissionMode)}</span>
      {!viewingFile && listing && !writable && <>
        <span>{readonlyReason}</span>
        {onPermissionGuide && workspaceWritable && <button type="button" className="underline" onClick={onPermissionGuide}>Hướng dẫn chuyển sang Administrator</button>}
      </>}
    </div>
    <div className={viewingFile ? 'hidden' : 'space-y-3'}>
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
      {transferEnabled && <>
        <input ref={fileInput} type="file" multiple hidden onChange={event => { selectUploads([...event.target.files ?? []]); event.target.value = ''; }} />
        <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={event => { selectUploads([...event.target.files ?? []]); event.target.value = ''; }} />
        <button type="button" className={button} disabled={!writable} onClick={() => fileInput.current?.click()}>Tải tệp lên</button>
        <button type="button" className={button} disabled={!writable} onClick={() => {
          if (!('showDirectoryPicker' in window)) { folderInput.current?.click(); return; }
          setUploadTarget(directory.path);
          setUploadConflict('skip');
          void pickDirectory().then(files => { if (files) transfers.choose(files, directory); }).catch(error => {
            if (!(error instanceof DOMException) || error.name !== 'AbortError') transfers.error(error);
          });
        }}>Tải thư mục lên</button>
        <button type="button" className={button} disabled={!selectedEntries.length || selectedEntries.length > 20 || !selectedEntries.every(canDownload)} onClick={() => requestDownload(selectedEntries)}>Tải xuống</button>
      </>}
      {archives && <>
        <button type="button" className={button} disabled={!writable || Boolean(archiveRequest.current) || !selectedEntries.length || selectedEntries.length > 20 || !selectedEntries.every(canCopy)} onClick={() => openArchive(false, selectedEntries)}>Nén</button>
        <button type="button" className={button} disabled={!writable || Boolean(archiveRequest.current) || selectedEntries.length !== 1 || selectedEntries[0].type !== 'file' || !selectedEntries[0].readable || !archiveExtension.test(selectedEntries[0].name)} onClick={() => openArchive(true, selectedEntries)}>Giải nén</button>
      </>}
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
    {actionError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{actionError}</p>}
    {advanced && clipboard && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
      <span>{clipboard.move ? 'Đã cắt' : 'Đã sao chép'} {clipboard.entries.length} mục</span>
      <button type="button" className={button} disabled={!canPaste || modalBusy} onClick={() => void paste()}>Dán</button>
      <button type="button" className={button} disabled={modalBusy} onClick={() => setClipboard(null)}>Hủy</button>
    </div>}
    {modalBusy && !modal && <p role="status" className="text-xs text-slate-500">Đang chuyển mục qua Agent…</p>}
    </div>
    <div className="grid min-w-0 items-stretch gap-3 lg:min-h-[max(26rem,calc(100dvh-14rem))] lg:grid-cols-[clamp(12rem,18vw,16rem)_minmax(0,1fr)]">
      <details open className={`${card} lg:overflow-hidden ${viewingFile ? 'hidden lg:block' : ''}`}>
        <summary className="cursor-pointer border-b border-slate-200 px-3 py-3 text-xs font-semibold uppercase tracking-wide dark:border-slate-800">Explorer</summary>
        <div className="max-h-48 overflow-auto px-2 py-2 lg:max-h-[calc(100dvh-17rem)]">
          <ul>{roots.map(root => treeNode({ root: root.id, path: '' }, fullFilesystem ? '/' : root.id))}</ul>
        </div>
      </details>
      <div ref={editorHost} className={`flex min-w-0 flex-col overflow-hidden ${card}`}>
        <FileEditorPane tabs={tabs} fullFilesystem={fullFilesystem} shortcutsEnabled={!modal && !modalBusy}
          beforeActivate={rememberListScroll} back={() => tabs.activate(null)} openFolder={(root, path) => go({ root, path })} />
        <div ref={directoryPanel} className={viewingFile ? 'hidden' : 'flex min-w-0 flex-1 flex-col'}>
        {!listing && !listError && <p role="status" className="p-4 text-sm text-slate-500">{listStatus === 'RUNNING' ? 'Agent đang đọc thư mục…' : 'Đang chờ Agent…'}</p>}
        {listError && <p role="alert" className="p-4 text-sm text-rose-700 dark:text-rose-300">{listError}</p>}
        {listing && <>
          {view === 'list' ? <div ref={tableScroll} className="overflow-x-auto">
            <table className="w-full table-fixed text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-600 dark:border-slate-700 dark:bg-[#101a2d] dark:text-slate-300"><tr>
                <th className="w-10 px-3 py-3"><input aria-label="Chọn tất cả mục trên trang" type="checkbox" className={selection} disabled={!entries.length}
                  checked={entries.length > 0 && selectedEntries.length === entries.length} onChange={event => setSelected(event.target.checked ? entries.map(entry => entry.path) : [])} /></th>
                <th className="py-3" aria-sort={sort === 'asc' ? 'ascending' : 'descending'}><button type="button" aria-label="Sắp xếp theo tên" className="inline-flex items-center gap-1.5" onClick={changeSort}>Tên <ArrowUpDown className="size-3" /></button></th>
                <th className="hidden w-[13%] px-2 md:table-cell">Loại</th><th className="hidden w-[12%] px-2 sm:table-cell">Kích thước</th>
                <th className="hidden w-[19%] px-2 xl:table-cell">Chỉnh sửa</th><th className="hidden w-[10%] px-2 xl:table-cell">Quyền</th>
                <th className="hidden w-[13%] px-2 xl:table-cell">Owner</th><th className="w-11"><span className="sr-only">Thao tác</span></th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {entries.map(entry => <tr key={entry.path}
                  {...pressHandlers(entry)}
                  aria-selected={selected.includes(entry.path)}
                  className={selected.includes(entry.path) ? 'bg-blue-50 dark:bg-blue-700/25' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}
                  onClick={event => selectRow(event, entry)}
                  onContextMenu={event => { event.preventDefault(); if (!modalBusy) showMenu(entry, event.clientX, event.clientY); }}
                  onDoubleClick={event => { if (!(event.target instanceof Element) || !event.target.closest('button,input')) openPrimary(entry); }}>
                  <td className="px-3"><input aria-label={`Chọn ${entry.name}`} type="checkbox" className={selection} checked={selected.includes(entry.path)}
                    onClick={event => { if (event.shiftKey) selectGesture(event, entry); }} onChange={event => { if (!event.defaultPrevented) toggleSelection(entry.path); }} /></td>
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
              {...pressHandlers(entry)}
              onClick={event => selectRow(event, entry)}
              onContextMenu={event => { event.preventDefault(); if (!modalBusy) showMenu(entry, event.clientX, event.clientY); }}>
              <div className="flex items-center justify-between">
                <input aria-label={`Chọn ${entry.name}`} type="checkbox" className={selection} checked={selected.includes(entry.path)}
                  onClick={event => { if (event.shiftKey) selectGesture(event, entry); }} onChange={event => { if (!event.defaultPrevented) toggleSelection(entry.path); }} />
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
    </div>

    {menu && createPortal(<>
      {menu.touch && <button type="button" aria-label="Đóng menu thao tác" className="fixed inset-0 z-40 bg-slate-950/40" onClick={() => setMenu(null)} />}
      <div ref={menuRef} role="group" aria-label={`Thao tác cho ${menu.entry.name}`}
        className={`fixed z-50 overflow-y-auto p-1.5 shadow-xl dark:bg-[#151e30] ${card} ${menu.touch ? 'inset-x-0 bottom-0 max-h-[68dvh] rounded-b-none p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]' : 'w-56 max-h-[calc(100dvh-1rem)]'}`}
        style={menu.touch ? undefined : { left: menu.x, top: menu.y }}>
      {menu.touch && <p className="truncate px-2 pb-2 text-sm font-semibold">{menu.entry.name}</p>}
      {menu.entry.readable && (menu.entry.type === 'directory' || menu.entry.type === 'file' && !(advanced && menu.entry.actions?.edit)) &&
        <button type="button" className={menuButton} onClick={() => {
          setMenu(null); openPrimary(menu.entry);
        }}>
          {menu.entry.type === 'directory' ? <FolderOpen className="size-4" /> : <Eye className="size-4" />}
          {menu.entry.type === 'directory' ? 'Mở thư mục' : 'Xem tệp'}
        </button>}
      {advanced && menu.entry.actions?.edit &&
        <button type="button" className={menuButton} onClick={() => { setMenu(null); openPrimary(menu.entry); }}>Chỉnh sửa</button>}
      {dockerAvailable && menu.entry.readable && menu.entry.type === 'file' && isComposeFile(menu.entry.name) &&
        ([
          ['validate', 'Kiểm tra cấu hình Docker Compose'],
          ['open', 'Mở trong Docker Manager'],
          ['deploy', 'Triển khai Docker Compose'],
        ] as const).map(([intent, label]) => <button key={intent} type="button" className={menuButton} onClick={() => {
          if (!tabs.files.some(isDirtyFile) || window.confirm('Rời File Manager sẽ đóng các tệp chưa lưu. Tiếp tục?')) {
            navigate(linkedCompose(serverId, { root: directory.root, path: menu.entry.path }, intent));
          }
        }}>{label}</button>)}
      {dockerAvailable && mode === 'bind' && menu.entry.readable && ['file','directory'].includes(menu.entry.type) &&
        <button type="button" className={menuButton} onClick={() => {
          if (!tabs.files.some(isDirtyFile) || window.confirm('Rời File Manager sẽ đóng các tệp chưa lưu. Tiếp tục?')) {
            navigate(`/docker/${serverId}`, { state: { bind: { root: directory.root, path: menu.entry.path }, serverId } });
          }
        }}>Dùng làm nguồn bind mount</button>}
      {advanced && menu.entry.type === 'file' && menu.entry.readable && !menu.entry.actions?.edit &&
        <p className="px-2.5 py-1 text-xs text-slate-500 dark:text-slate-400">{menu.entry.size > 64 * 1024
          ? 'Tệp vượt giới hạn chỉnh sửa 64 KiB.'
          : 'Tệp chỉ xem được theo quyền và quy tắc an toàn hiện tại.'}</p>}
      {canChange(menu.entry) && <button type="button" className={menuButton} onClick={() => openNamed(menu.entry, 'rename')}>Đổi tên <kbd className="ml-auto text-xs text-slate-500">F2</kbd></button>}
      {canCopy(menu.entry) && <button type="button" className={menuButton} onClick={() =>
        copyToClipboard(selectedEntries.length ? selectedEntries : [menu.entry], false)}>Sao chép <kbd className="ml-auto text-xs text-slate-500">Ctrl+C</kbd></button>}
      {canChange(menu.entry) && <button type="button" className={menuButton} onClick={() =>
        copyToClipboard(selectedEntries.length ? selectedEntries : [menu.entry], true)}>Cắt để di chuyển <kbd className="ml-auto text-xs text-slate-500">Ctrl+X</kbd></button>}
      {canWriteHere && canCopy(menu.entry) &&
        <button type="button" className={menuButton} onClick={() => openNamed(menu.entry, 'duplicate')}>Nhân bản</button>}
      {archives && writable && !archiveRequest.current && canCopy(menu.entry) && selectedEntries.length <= 20 && selectedEntries.every(canCopy) &&
        <button type="button" className={menuButton} onClick={() => openArchive(false, selectedEntries.length ? selectedEntries : [menu.entry])}>Nén</button>}
      {archives && writable && !archiveRequest.current && menu.entry.type === 'file' && menu.entry.readable && archiveExtension.test(menu.entry.name) &&
        <button type="button" className={menuButton} onClick={() => openArchive(true, [menu.entry])}>Giải nén</button>}
      {transferEnabled && canDownload(menu.entry) && selectedEntries.length <= 20 && selectedEntries.every(canDownload) &&
        <button type="button" className={menuButton} onClick={() => requestDownload(selectedEntries.length ? selectedEntries : [menu.entry])}>Tải xuống</button>}
      <button type="button" className={menuButton} onClick={() => {
        setMenu(null); openStat(menu.entry);
      }}><Info className="size-4" /> Thông tin</button>
      {canChange(menu.entry) && selectedEntries.every(canChange) && <button type="button" className={`${menuButton} text-rose-700 dark:text-rose-300`} onClick={() =>
        confirmDelete(selectedEntries.length ? selectedEntries : [menu.entry])}>Xóa{selectedEntries.length > 1 ? ` ${selectedEntries.length} mục` : ''} <kbd className="ml-auto text-xs">Delete</kbd></button>}
      {advanced && (!canChange(menu.entry) || !selectedEntries.every(canChange)) &&
        <p className="px-2.5 py-1 text-xs text-slate-500 dark:text-slate-400">{!writable ? readonlyReason : 'Mục đang chọn không hỗ trợ xóa theo quyền hoặc quy tắc bảo vệ hiện tại.'}</p>}
    </div></>, document.body)}
    {notice && createPortal(<div role="status" className="fixed right-4 bottom-4 z-50 flex w-max max-w-[calc(100%-2rem)] items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 shadow-lg dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 break-all">{notice}</span>
      <button type="button" aria-label="Đóng thông báo" className="ml-2 shrink-0 opacity-70 hover:opacity-100" onClick={() => setNotice('')}><X className="size-4" /></button>
    </div>, document.body)}
    {transferEnabled && <TransferProgress transfers={transfers} button={button} />}
    {transfers.selection && <Dialog title={`Tải lên ${transfers.selection.files.length} mục`} busy={false} close={transfers.dismiss}>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); transfers.confirm(uploadConflict, uploadTarget.replace(/^\/+|\/+$/g, '')); }}>
        <label className="block text-sm">Thư mục đích trong workspace<input className={input} value={uploadTarget} onChange={event => setUploadTarget(event.target.value)} maxLength={1024} /></label>
        <label className="block text-sm">Khi trùng tên<select className={input} value={uploadConflict} onChange={event => setUploadConflict(event.target.value as ConflictPolicy)}>
          <option value="skip">Bỏ qua</option><option value="keep">Giữ cả hai</option><option value="overwrite">Ghi đè tệp trùng</option>
        </select></label>
        <button type="submit" className={button}>{uploadConflict === 'overwrite' ? 'Tải lên và xác nhận ghi đè' : 'Bắt đầu tải lên'}</button>
      </form>
    </Dialog>}
    {archiveJob && <aside aria-label="Tiến trình archive" className={`${card} fixed bottom-20 right-4 z-30 w-80 max-w-[calc(100%-2rem)] space-y-2 p-3 shadow-lg`}>
      <p className="break-all text-sm font-medium">{archiveJob.name}</p>
      <p role="status" className="text-xs">{archiveJob.error ?? (archiveJob.status === 'PENDING' ? 'Đang chờ Agent' : archiveJob.status === 'RUNNING' ? 'Agent đang xử lý' : 'Đã hoàn thành')}</p>
      {(archiveJob.status === 'PENDING' || archiveJob.status === 'RUNNING') && archiveJob.taskId && <button type="button" className={button} onClick={() => {
        void cancelQueuedArchive(serverId, archiveJob.taskId!).then(result => {
          if (result.pending) setArchiveJob(job => job && { ...job, error: 'Đã yêu cầu hủy. Đang chờ Agent xác nhận.' });
        }).catch(error => setArchiveJob(job => job && { ...job, error: message(error) }));
      }}>Hủy</button>}
      {archiveJob.status !== 'PENDING' && archiveJob.status !== 'RUNNING' && <button type="button" className={button} onClick={() => setArchiveJob(null)}>Đóng</button>}
    </aside>}
    {archiveChoice && <Dialog title={archiveChoice.extract ? 'Giải nén vào thư mục mới' : 'Nén mục đã chọn'} busy={false} close={() => setArchiveChoice(null)}>
      <form className="space-y-3" onSubmit={startArchive}>
        <label className="block text-sm">{archiveChoice.extract ? 'Tên thư mục mới' : 'Tên archive'}<input required autoFocus className={input} value={archiveName} maxLength={240} onChange={event => setArchiveName(event.target.value)} /></label>
        <label className="block text-sm">Thư mục cha trong workspace<input className={input} value={archiveParent} maxLength={1024} onChange={event => setArchiveParent(event.target.value)} /></label>
        {!archiveChoice.extract && <label className="block text-sm">Định dạng<select className={input} value={archiveFormat} onChange={event => setArchiveFormat(event.target.value as ArchiveFormat)}>
          {(['zip', 'tar', 'tar.gz', 'tgz'] as const).map(format => <option key={format} value={format}>{format.toUpperCase()}</option>)}
        </select></label>}
        <p className="text-xs text-slate-500">Giới hạn mặc định 1 GiB dữ liệu, có thể cấu hình trên Agent. Đích phải có tên mới.</p>
        <button type="submit" className={button}>{archiveChoice.extract ? 'Giải nén' : 'Nén'}</button>
      </form>
    </Dialog>}
    {modal && <Dialog title={modal.kind === 'delete' ? `Xóa ${modal.entries.length} mục` : modal.kind === 'rename' ? 'Đổi tên' :
      modal.kind === 'duplicate' ? 'Nhân bản' : 'entry' in modal ? modal.entry.name : modal.kind === 'newFile' ? 'Tạo tệp' : 'Tạo thư mục'}
      busy={Boolean((creation || mutation) && modalBusy)} close={closeModal}>
      <p className="mb-3 break-all text-xs text-slate-500 dark:text-slate-400">{display('entry' in modal ? { ...location, path: modal.entry.path } : location)}</p>
      {mutation && <form className="space-y-3" onSubmit={applyMutation}>
        {modal.kind === 'delete' ? <>
          <p className="text-sm">Xóa vĩnh viễn {modal.entries.length} mục, bao gồm nội dung của các thư mục đã chọn.</p>
          <ul className="max-h-44 overflow-auto rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-700">
            {modal.entries.map(entry => <li className="break-all py-1" key={entry.path}>{display({ ...directory, path: entry.path })}</li>)}
          </ul>
        </> : <label className="block text-sm">Tên mới<input required autoFocus className={input} value={newName}
          maxLength={255} disabled={modalBusy || writeBlocked} onChange={event => setNewName(event.target.value)} /></label>}
        <div className="flex gap-2">
          <button type="button" className={button} disabled={modalBusy} onClick={closeModal}>Hủy</button>
          <button type="submit" className={`${button} ${modal.kind === 'delete' ? 'text-rose-700 dark:text-rose-300' : 'text-blue-700 dark:text-blue-300'}`}
            disabled={modalBusy || writeBlocked}>{modal.kind === 'delete' ? 'Xác nhận xóa' : modal.kind === 'rename' ? 'Đổi tên' : 'Nhân bản'}</button>
        </div>
      </form>}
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
