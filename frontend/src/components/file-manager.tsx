import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, CheckCircle2, ChevronRight, CodeXml, Eye, File, FileCog, FilePlus, FileText, Folder, FolderPlus, HardDrive, Info, RefreshCw, Search, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatBytes, formatDateTime } from '../lib/format';
import { runFileTask, type FileEntry, type FileList, type FilePreview as Preview, type FileRoot } from '../services/file-manager';
import type { TaskStatus } from '../types/api';

const FilePreview = lazy(() => import('./file-preview'));
const pageSize = 30;
const treePageSize = 50;
const button = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800';
const input = 'min-h-9 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-sm dark:border-slate-700 dark:bg-slate-950';
const titleType = { directory: 'Thư mục', file: 'Tệp', symlink: 'Liên kết', special: 'Tệp đặc biệt' };
type Location = { root: string; path: string };
type TreeState = { children: FileEntry[]; page: number; total: number; busy?: boolean; error?: string };
type Modal = { kind: 'newFile' | 'newDirectory' } | { kind: 'preview' | 'stat'; entry: FileEntry };
const virtualPath = ({ root, path }: Location) => `/${root}${path ? `/${path}` : ''}`;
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
  const [pathInput, setPathInput] = useState('');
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
  const modalRequest = useRef<AbortController | null>(null);
  const treeRequests = useRef(new Map<string, AbortController>());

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
          setPathInput(`/${first.id}`);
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
      setListStatus('PENDING');
      void runFileTask(serverId, 'FILE_LIST', { ...location, page, limit: pageSize, search, hidden, sort }, controller.signal, setListStatus)
        .then(data => { if (!controller.signal.aborted) setListing(data); })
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

  function go(next: Location, remember = true) {
    if (modalBusy || (location && virtualPath(next) === virtualPath(location))) return;
    if (location && remember) setHistory(items => [...items.slice(-39), location]);
    setListing(null);
    setLocation(next);
    setPathInput(virtualPath(next));
    setPathError('');
    setSearchInput('');
    setSearch('');
    setPage(1);
    setNotice('');
  }

  function changePath(event: FormEvent) {
    event.preventDefault();
    const [root, ...parts] = pathInput.startsWith('/') ? pathInput.slice(1).split('/') : [location?.root ?? '', ...pathInput.split('/')];
    if (parts.at(-1) === '') parts.pop();
    if (!roots?.some(item => item.id === root) || parts.some(part => !part || part === '.' || part === '..' || /[\\\u0000-\u001f]/.test(part))) {
      setPathError('Dùng đường dẫn tương đối hoặc /tên-workspace/thư-mục.');
      return;
    }
    setPathError('');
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

  function treeNode(node: Location, name: string): ReactNode {
    const key = virtualPath(node);
    const state = tree[key];
    return <li key={key}>
      <div className="flex min-w-0 items-center gap-1">
        <button type="button" aria-expanded={Boolean(expanded[key])} aria-label={`${expanded[key] ? 'Thu gọn' : 'Mở'} ${key}`} disabled={modalBusy}
          onClick={() => {
            setExpanded(previous => ({ ...previous, [key]: !previous[key] }));
            if (!expanded[key] && !state) loadTree(node, 1);
          }} className="rounded p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"><ChevronRight className={`size-3.5 ${expanded[key] ? 'rotate-90' : ''}`} /></button>
        <button type="button" onClick={() => go(node)} disabled={modalBusy} title={key} className={`min-w-0 truncate rounded px-1.5 py-1 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800 ${location && key === virtualPath(location) ? 'font-semibold text-blue-700 dark:text-blue-300' : ''}`}>{name}</button>
      </div>
      {expanded[key] && <ul className="ml-3 border-l border-slate-200 pl-1 dark:border-slate-800">
        {state?.children.map(child => treeNode({ root: node.root, path: child.path }, child.name))}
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
  return <section aria-label="File Manager" className="min-w-0 space-y-3">
    <form className="flex flex-wrap items-center gap-2" onSubmit={changePath}>
      <button type="button" title="Quay lại" aria-label="Quay lại" className={button} disabled={!history.length || modalBusy} onClick={() => {
        const previous = history.at(-1); if (!previous) return;
        setHistory(items => items.slice(0, -1)); go(previous, false);
      }}><ArrowLeft className="size-4" /></button>
      <button type="button" title="Thư mục cha" aria-label="Thư mục cha" className={button} disabled={!location.path || modalBusy} onClick={() => go({ ...location, path: parentPath(location.path) })}><ArrowUp className="size-4" /></button>
      <button type="button" title="Làm mới thư mục" aria-label="Làm mới thư mục" className={button} disabled={(!listing && !listError) || modalBusy} onClick={() => setReload(i => i + 1)}><RefreshCw className="size-4" /></button>
      <label className="min-w-36 flex-1"><span className="sr-only">Đường dẫn</span><input className={input} value={pathInput} maxLength={1058} onChange={event => setPathInput(event.target.value)} /></label>
      <button type="submit" className={button} disabled={modalBusy}>Mở</button>
    </form>
    {pathError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{pathError}</p>}
    <nav aria-label="Đường dẫn thư mục" className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
      {[location.root, ...parts].map((part, index) => <span key={index} className="inline-flex min-w-0 items-center gap-1">
        {index > 0 && <ChevronRight className="size-3 shrink-0" />}
        <button type="button" disabled={modalBusy} aria-current={index === parts.length ? 'location' : undefined} className="min-w-0 break-all hover:underline" onClick={() => go({ root: location.root, path: parts.slice(0, index).join('/') })}>{part}</button>
      </span>)}
    </nav>
    <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[190px_minmax(0,1fr)]">
      <details open className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#0d1424]">
        <summary className="mb-2 cursor-pointer text-xs font-semibold">Workspaces</summary>
        <ul>{roots.map(root => treeNode({ root: root.id, path: '' }, root.id))}</ul>
      </details>
      <div className="min-w-0 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0d1424]">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
          <form className="flex min-w-48 flex-1 items-center gap-2" onSubmit={event => { event.preventDefault(); setPage(1); setSearch(searchInput); }}>
            <input aria-label="Tìm theo tên" placeholder="Tìm theo tên trong thư mục" className={input} value={searchInput} maxLength={100} onChange={event => setSearchInput(event.target.value)} />
            <button type="submit" aria-label="Tìm" className={button}><Search className="size-4" /></button>
          </form>
          <label className="flex items-center gap-1.5 px-1 text-xs"><input type="checkbox" checked={hidden} onChange={event => {
            setHidden(event.target.checked); setPage(1); setTree({}); setExpanded({});
            for (const controller of treeRequests.current.values()) controller.abort();
            treeRequests.current.clear();
          }} /> Tệp ẩn</label>
          <button type="button" className={button} disabled={!writable || modalBusy} onClick={() => openCreate('newDirectory')}><FolderPlus className="size-4" /> Thư mục mới</button>
          <button type="button" className={button} disabled={!writable || modalBusy} onClick={() => openCreate('newFile')}><FilePlus className="size-4" /> Tệp mới</button>
        </div>
        {!listing && !listError && <p role="status" className="p-4 text-sm text-slate-500">{listStatus === 'RUNNING' ? 'Agent đang đọc thư mục…' : 'Đang chờ Agent…'}</p>}
        {listError && <p role="alert" className="p-4 text-sm text-rose-700 dark:text-rose-300">{listError}</p>}
        {listing && <>
          {!listing.directory.writable && <p className="px-3 pt-2 text-xs text-slate-500 dark:text-slate-400">Thư mục chỉ đọc với quyền hiện tại của Agent.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400"><tr>
                <th className="p-2.5" aria-sort={sort === 'asc' ? 'ascending' : 'descending'}><button type="button" className="inline-flex items-center gap-1" onClick={() => { setSort(sort === 'asc' ? 'desc' : 'asc'); setPage(1); }}>Tên <ArrowUpDown className="size-3" /></button></th>
                <th className="hidden p-2 sm:table-cell">Loại</th><th className="hidden p-2 sm:table-cell">Kích thước</th><th className="hidden p-2 md:table-cell">Chỉnh sửa</th><th className="hidden p-2 md:table-cell">Quyền</th><th className="hidden p-2 md:table-cell">Owner</th><th className="p-2">Thao tác</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {listing.entries.map(entry => { const Icon = fileIcon(entry); return <tr key={entry.path} onDoubleClick={() => { if (entry.type === 'directory' && entry.readable) go({ root: location.root, path: entry.path }); }}>
                  <td className="p-2.5"><div className="flex items-center gap-2"><Icon className={`size-4 shrink-0 ${entry.type === 'directory' ? 'text-blue-500' : 'text-slate-500'}`} />
                    {entry.type === 'directory' ? <button type="button" disabled={!entry.readable || modalBusy} className="max-w-48 truncate text-left hover:underline disabled:opacity-50" title={entry.name} onClick={() => go({ root: location.root, path: entry.path })}>{entry.name}</button>
                      : <span className="max-w-48 truncate" title={entry.name}>{entry.name}</span>}
                  </div></td>
                  <td className="hidden p-2 sm:table-cell">{titleType[entry.type]}</td><td className="hidden whitespace-nowrap p-2 sm:table-cell">{entry.type === 'file' ? formatBytes(entry.size) : '—'}</td>
                  <td className="hidden whitespace-nowrap p-2 md:table-cell">{formatDateTime(entry.modifiedAt)}</td><td className="hidden p-2 font-mono md:table-cell">{entry.mode}</td><td className="hidden p-2 md:table-cell">{entry.owner ?? '—'}</td>
                  <td className="p-2"><div className="flex gap-1">{entry.type === 'file' && entry.readable && <button type="button" aria-label={`Xem ${entry.name}`} title="Xem tệp" className={button} onClick={() => openEntry(entry, 'preview')}><Eye className="size-3.5" /></button>}
                    <button type="button" aria-label={`Thông tin ${entry.name}`} title="Thông tin" className={button} onClick={() => openEntry(entry, 'stat')}><Info className="size-3.5" /></button></div></td>
                </tr>; })}
              </tbody>
            </table>
          </div>
          {!listing.entries.length && <p className="p-4 text-sm text-slate-500">{search ? 'Không tìm thấy tên phù hợp.' : 'Thư mục trống.'}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 p-3 text-xs dark:border-slate-800">
            <span>{listing.total} mục · Trang {page}/{Math.max(1, Math.ceil(listing.total / pageSize))}</span>
            <div className="flex gap-2"><button type="button" className={button} disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</button><button type="button" className={button} disabled={page * pageSize >= listing.total} onClick={() => setPage(page + 1)}>Sau</button></div>
          </div>
        </>}
      </div>
    </div>

    {notice && createPortal(<div role="status" className="fixed right-4 bottom-4 z-50 flex w-max max-w-[calc(100%-2rem)] items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 shadow-lg dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 break-all">{notice}</span>
      <button type="button" aria-label="Đóng thông báo" className="ml-2 shrink-0 opacity-70 hover:opacity-100" onClick={() => setNotice('')}><X className="size-4" /></button>
    </div>, document.body)}
    {modal && <Dialog title={'entry' in modal ? modal.entry.name : modal.kind === 'newFile' ? 'Tạo tệp' : 'Tạo thư mục'} busy={Boolean(creation && modalBusy)} close={closeModal}>
      <p className="mb-3 break-all text-xs text-slate-500 dark:text-slate-400">{virtualPath('entry' in modal ? { ...location, path: modal.entry.path } : location)}</p>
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
