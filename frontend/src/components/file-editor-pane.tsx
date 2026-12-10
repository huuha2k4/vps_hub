import { ArrowLeft, ChevronRight, FileText, Maximize, Minimize, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { isDirtyFile, type useFileTabs } from './use-file-tabs';

const FileEditor = lazy(() => import('./file-editor'));
const control = 'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800';

export function FileEditorPane({ tabs, fullFilesystem, shortcutsEnabled, beforeActivate, back, openFolder }: {
  tabs: ReturnType<typeof useFileTabs>;
  fullFilesystem: boolean;
  shortcutsEnabled: boolean;
  beforeActivate: () => void;
  back: () => void;
  openFolder: (root: string, path: string) => void;
}) {
  const [fullscreen, setFullscreen] = useState(false);
  const tablist = useRef<HTMLDivElement>(null);
  const uid = useId();
  const file = tabs.active;
  const fullscreenActive = fullscreen && Boolean(file);
  const activeId = file?.id;

  useEffect(() => {
    const strip = tablist.current;
    const tab = strip?.querySelector('[aria-selected="true"]');
    if (!strip || !tab) return;
    const bounds = strip.getBoundingClientRect();
    const active = tab.getBoundingClientRect();
    if (active.left < bounds.left) strip.scrollLeft += active.left - bounds.left;
    if (active.right > bounds.right) strip.scrollLeft += active.right - bounds.right;
  }, [activeId]);

  useEffect(() => {
    if (!fullscreenActive) return;
    const body = document.body;
    const previous = body.style.overflow;
    body.style.overflow = 'hidden';
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setFullscreen(false);
    };
    window.addEventListener('keydown', escape);
    return () => {
      body.style.overflow = previous;
      window.removeEventListener('keydown', escape);
    };
  }, [fullscreenActive]);

  if (!tabs.files.length) return null;
  const path = file ? file.entry.path.split('/') : [];
  const tabId = (index: number) => `${uid}-tab-${index}`;

  return <div className={fullscreenActive
    ? 'fixed inset-0 z-[60] flex h-dvh min-w-0 flex-col overflow-auto bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] dark:bg-[#0d1424]'
    : 'flex min-w-0 flex-col'}>
    <div ref={tablist} role="tablist" aria-label="Tệp đang mở"
      className="flex min-w-0 overflow-x-auto border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-[#10192b]">
      {tabs.files.map((item, index) => {
        const selected = file?.id === item.id;
        const dirty = isDirtyFile(item);
        return <div key={item.id} className={`flex shrink-0 items-center border-r border-slate-200 pr-1 dark:border-slate-800 ${selected
          ? 'bg-white text-blue-700 dark:bg-[#0d1424] dark:text-sky-300' : 'text-slate-600 dark:text-slate-300'}`}>
          <button id={tabId(index)} role="tab" type="button" aria-label={item.entry.name} aria-description={dirty ? 'Chưa lưu' : undefined}
            aria-selected={selected} aria-controls={selected ? uid + '-panel' : undefined}
            tabIndex={selected || !file && index === 0 ? 0 : -1} title={item.id}
            className="flex min-h-10 max-w-60 items-center gap-2 px-3 text-sm" onClick={() => { beforeActivate(); tabs.activate(item.id); }}
            onKeyDown={event => {
              const count = tabs.files.length;
              let next: number;
              switch (event.key) {
                case 'ArrowRight': next = (index + 1) % count; break;
                case 'ArrowLeft': next = (index + count - 1) % count; break;
                case 'Home': next = 0; break;
                case 'End': next = count - 1; break;
                default: return;
              }
              event.preventDefault();
              beforeActivate();
              tabs.activate(tabs.files[next].id);
              tablist.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            }}>
            <FileText className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{item.entry.name}</span>
            {dirty && <span aria-hidden="true" title="Chưa lưu" className="size-2 shrink-0 rounded-full bg-amber-500" />}
          </button>
          <button type="button" aria-label={`Đóng tab ${item.entry.name}`} title="Đóng tab" disabled={item.pending === 'save'}
            className={control} onClick={() => {
              if (dirty) beforeActivate();
              if (selected && !dirty && tabs.files.length === 1) setFullscreen(false);
              tabs.close(item.id);
            }}><X className="size-4" aria-hidden /></button>
        </div>;
      })}
    </div>
    {file && <div id={uid + '-panel'} role="tabpanel" aria-labelledby={tabId(tabs.files.indexOf(file))}
      className={`flex min-h-0 flex-col ${fullscreenActive ? 'min-h-80 flex-1' : 'h-[max(24rem,calc(100dvh-16rem))] lg:h-[max(28rem,calc(100dvh-17rem))]'}`}>
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-200 px-2 py-1 dark:border-slate-800">
        <button type="button" className={control} onClick={() => { setFullscreen(false); back(); }}>
          <ArrowLeft className="size-4" aria-hidden /> Về danh sách thư mục
        </button>
        <button type="button" className={control} aria-pressed={fullscreenActive} onClick={() => setFullscreen(value => !value)}>
          {fullscreenActive ? <Minimize className="size-4" aria-hidden /> : <Maximize className="size-4" aria-hidden />}
          {fullscreenActive ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
        </button>
        <nav aria-label="Đường dẫn tệp" className="flex w-full min-w-0 items-center gap-1 overflow-x-auto px-2 pb-1 text-xs">
          {[fullFilesystem ? '/' : file.root, ...path].map((part, index) => <span className="flex shrink-0 items-center gap-1" key={index}>
            {index > 0 && <ChevronRight className="size-3 text-slate-400" aria-hidden />}
            {index === path.length
              ? <span aria-current="location" className="max-w-52 truncate font-medium" title={part}>{part}</span>
              : <button type="button" className="max-w-40 truncate hover:underline" title={part} onClick={() => {
                setFullscreen(false);
                openFolder(file.root, path.slice(0, index).join('/'));
              }}>{part}</button>}
          </span>)}
        </nav>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2 sm:p-3">
        {tabs.discardId === file.id && <div role="alert" className="space-y-2 rounded-lg border border-amber-500/40 p-2 text-sm">
          <p>{file.entry.name} có thay đổi chưa lưu.</p>
          <div className="flex gap-2">
            <button type="button" className={control} onClick={tabs.cancelDiscard}>Tiếp tục sửa</button>
            <button type="button" className={control} onClick={() => {
              if (tabs.files.length === 1) setFullscreen(false);
              tabs.close(file.id, true);
            }}>Bỏ thay đổi và đóng tab</button>
          </div>
        </div>}
        {file.pending && <p role="status" className="text-sm text-slate-500">
          {file.taskStatus === 'RUNNING' ? file.pending === 'save' ? 'Agent đang lưu tệp…' : 'Agent đang đọc tệp…' : 'Đang chờ Agent…'}
        </p>}
        {file.error && <div role="alert" className="text-sm text-rose-700 dark:text-rose-300">
          {file.error}
          {!file.loaded && !file.pending && <button type="button" className={control} onClick={() => tabs.open(file.root, file.entry, file.editable, true)}>Thử lại</button>}
        </div>}
        {file.loaded && !file.editable && <p className="text-xs text-slate-500 dark:text-slate-400">
          {file.entry.size > 64 * 1024 ? 'Tệp vượt giới hạn chỉnh sửa 64 KiB.'
            : 'Agent chỉ cấp quyền xem cho tệp này. Kiểm tra quyền Linux, workspace và quy tắc bảo vệ của Agent.'}
        </p>}
        {file.loaded && <Suspense fallback={<p role="status">Đang mở trình xem tệp…</p>}>
          <FileEditor key={file.id} name={file.entry.name} original={file.content} value={file.draft}
            dirty={isDirtyFile(file)} canSave={file.editable} readOnly={!file.editable || Boolean(file.pending)}
            saveDisabled={Boolean(file.pending || file.saveBlocked || tabs.discardId)}
            shortcutsEnabled={shortcutsEnabled} onSave={() => void tabs.save(file)} onChange={draft => tabs.change(file.id, draft)} />
        </Suspense>}
      </div>
    </div>}
  </div>;
}
