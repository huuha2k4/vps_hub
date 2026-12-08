import { useEffect, useMemo, useRef, useState } from 'react';
import { languageFor, renderLine } from './file-syntax';
import { CopyButton } from './agent-version';

const lineHeight = 24;

type Props = {
  name: string; original: string; value: string; dirty: boolean; readOnly: boolean; saveDisabled: boolean;
  canSave: boolean; shortcutsEnabled: boolean;
  onChange: (value: string) => void; onSave: () => void;
};

export default function FileEditor({ name, original, value, dirty, readOnly, saveDisabled, canSave, shortcutsEnabled, onChange, onSave }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const find = useRef<HTMLInputElement>(null);
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [height, setHeight] = useState(0);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const normalized = useMemo(() => value.replace(/\r\n?/g, '\n'), [value]);
  const usesCRLF = original.includes('\r\n') && !original.replaceAll('\r\n', '').includes('\n');
  const lines = useMemo(() => normalized.split('\n'), [normalized]);
  const matches = useMemo(() => {
    if (!query) return [];
    const found: number[] = [];
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(escaped, 'giu');
    for (const match of normalized.matchAll(pattern)) found.push(match.index);
    return found;
  }, [normalized, query]);
  const language = languageFor(name);
  const start = Math.max(0, Math.floor(scroll.top / lineHeight) - 1);
  const visibleLines = Math.ceil(height / lineHeight) + 4;
  const label = 'rounded-md border border-slate-300 px-2.5 py-1.5 text-xs disabled:opacity-40 dark:border-slate-700';

  useEffect(() => {
    const editor = area.current;
    if (!editor) return;
    const observer = new ResizeObserver(() => {
      setHeight(editor.clientHeight);
      setScroll({ top: editor.scrollTop, left: editor.scrollLeft });
    });
    observer.observe(editor);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!shortcutsEnabled) return;
    const keyboard = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.repeat) return;
      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (canSave && dirty && !saveDisabled) onSave();
      }
      if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        find.current?.focus();
        find.current?.select();
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [dirty, saveDisabled, canSave, shortcutsEnabled, onSave]);

  function goToMatch() {
    const editor = area.current;
    if (!editor || !matches.length) return;
    const next = (active + 1) % matches.length;
    const offset = matches[next];
    const line = normalized.slice(0, offset).split('\n').length - 1;
    editor.focus();
    editor.setSelectionRange(offset, offset + query.length);
    editor.scrollTop = Math.max(0, line * lineHeight - editor.clientHeight / 2);
    setScroll({ top: editor.scrollTop, left: editor.scrollLeft });
    setActive(next);
  }

  return <div className="flex min-h-0 flex-1 flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span aria-live="polite">{language ?? 'Văn bản'} · {lines.length} dòng · {readOnly && !dirty ? 'Chỉ đọc' : dirty ? 'Chưa lưu' : 'Đã lưu'}</span>
      <div className="flex items-center gap-2">
        <CopyButton label="Sao chép nội dung" value={value} />
        {canSave && <button type="button" className={`${label} bg-blue-600 text-white`} disabled={!dirty || saveDisabled} onClick={onSave}>Lưu <kbd className="hidden sm:inline">Ctrl+S</kbd></button>}
      </div>
    </div>
    <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); goToMatch(); }}>
      <input ref={find} aria-label="Tìm trong nội dung" placeholder="Tìm trong nội dung" value={query}
        className="min-w-0 flex-1 rounded-md border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
        onChange={event => { setQuery(event.target.value); setActive(-1); }} />
      <button type="submit" disabled={!matches.length} className={label}>Kết quả tiếp</button>
      {query && <span role="status" className="text-xs">{matches.length ? active >= 0 && active < matches.length
        ? `Kết quả ${active + 1} trên ${matches.length}` : `${matches.length} kết quả` : 'Không có kết quả'}</span>}
    </form>
    <div className="relative min-h-32 flex-1 overflow-hidden rounded-lg border border-slate-300 bg-slate-50 font-mono text-base leading-6 sm:text-sm dark:border-slate-700 dark:bg-slate-950">
      <div aria-hidden="true" className="absolute inset-y-0 left-0 w-14 overflow-hidden border-r border-slate-200 bg-slate-100 text-right text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        <div className="pr-2" style={{ transform: `translateY(${start * lineHeight - scroll.top}px)` }}>
          {lines.slice(start, start + visibleLines).map((_, i) => <div key={start + i}>{start + i + 1}</div>)}
        </div>
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 left-14 overflow-hidden">
        <pre className="m-0 pl-2 font-mono text-base leading-6 [tab-size:4] sm:text-sm" style={{ transform: `translate(${-scroll.left}px,${start * lineHeight - scroll.top}px)` }}>
          {lines.slice(start, start + visibleLines).map((line, i) => <div className="h-6" key={start + i}>{renderLine(line, Boolean(language))}</div>)}
        </pre>
      </div>
      <textarea ref={area} aria-label="Nội dung tệp" spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" readOnly={readOnly}
        value={normalized}
        onChange={event => onChange(usesCRLF ? event.target.value.replaceAll('\n', '\r\n') : event.target.value)}
        onScroll={event => setScroll({ top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft })}
        className="absolute inset-y-0 right-0 left-14 h-full w-[calc(100%-3.5rem)] resize-none overflow-auto overscroll-contain bg-transparent p-0 pl-2 font-mono text-base leading-6 text-transparent caret-slate-900 outline-none [tab-size:4] selection:bg-blue-500/30 sm:text-sm dark:caret-white" />
    </div>
  </div>;
}
