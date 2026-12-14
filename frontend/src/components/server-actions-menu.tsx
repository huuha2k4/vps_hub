import { Edit3, MoreHorizontal, PowerOff, Trash2 } from 'lucide-react';
import { useId, useRef } from 'react';

export function ServerActionsMenu({ name, compact, onEdit, onDisable, onDelete }: {
  name: string;
  compact?: boolean;
  onEdit?: () => void;
  onDisable?: () => void;
  onDelete: () => void;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const item = 'flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800';

  function select(action: () => void) {
    menu.current?.hidePopover();
    action();
  }

  return <>
    <button type="button" popoverTarget={id} aria-label={`Thao tác với ${name}`}
      onClick={event => {
        const panel = menu.current;
        if (!panel) return;
        const { top, bottom, right } = event.currentTarget.getBoundingClientRect();
        const above = window.innerHeight - bottom < 148 && top > window.innerHeight - bottom;
        panel.style.top = above ? 'auto' : `${bottom + 4}px`;
        panel.style.bottom = above ? `${window.innerHeight - top + 4}px` : 'auto';
        panel.style.right = `${Math.max(8, window.innerWidth - right)}px`;
      }}
      className={`grid ${compact ? 'size-8' : 'size-9'} shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-200 dark:hover:bg-slate-800`}>
      <MoreHorizontal className="size-4" aria-hidden="true" />
    </button>
    <div id={id} popover="auto" ref={menu}
      className="fixed inset-auto m-0 w-48 max-w-[calc(100vw-1rem)] rounded-lg border border-slate-200 bg-white p-1 text-slate-800 shadow-lg dark:border-slate-700 dark:bg-[#0d1424] dark:text-slate-200">
      {onEdit && <button type="button" onClick={() => select(onEdit)} className={item}>
        <Edit3 className="size-4" aria-hidden="true" /> Chỉnh sửa máy chủ
      </button>}
      {onDisable && <button type="button" onClick={() => select(onDisable)} className={item}>
        <PowerOff className="size-4" aria-hidden="true" /> Vô hiệu hóa
      </button>}
      <button type="button" onClick={() => select(onDelete)} className={`${item} text-rose-700 dark:text-rose-300`}>
        <Trash2 className="size-4" aria-hidden="true" /> Xóa máy chủ
      </button>
    </div>
  </>;
}
