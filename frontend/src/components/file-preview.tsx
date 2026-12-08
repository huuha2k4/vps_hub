import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatBytes } from '../lib/format';
import type { FilePreview as Preview } from '../services/file-manager';
import { CopyButton } from './agent-version';

const languages: Record<string, string> = { js: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', jsx: 'JavaScript',
  py: 'Python', go: 'Go', java: 'Java', sh: 'Shell', bash: 'Shell', html: 'HTML', xml: 'XML', css: 'CSS',
  json: 'JSON', yaml: 'YAML', yml: 'YAML', md: 'Markdown', toml: 'TOML', ini: 'INI' };
const tokens = /(\/\/.*$|#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:const|let|var|return|if|else|for|while|switch|case|class|public|private|import|export|package|func|type|struct|def|from|true|false|null|nil|new|FROM|RUN|COPY)\b|\b\d+(?:\.\d+)?\b)/g;
const pageSize = 160;

function renderLine(line: string, highlight: boolean) {
  if (!highlight || line.length > 4096) return line;
  return line.split(tokens).map((chunk, i) => i % 2 === 0 ? chunk : <span key={i}
    className={/^(\/\/|#)/.test(chunk) ? 'text-slate-500' : /^["']/.test(chunk) ? 'text-emerald-700 dark:text-emerald-300' : 'text-blue-700 dark:text-blue-300'}>{chunk}</span>);
}

export default function FilePreview({ preview }: { preview: Preview }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const lines = useMemo(() => preview.content.split(/\r?\n/), [preview.content]);
  const needle = search.toLocaleLowerCase();
  const matching = useMemo(() => lines.flatMap((line, index) => !needle || line.toLocaleLowerCase().includes(needle) ? [{ line, index }] : []), [lines, needle]);
  const language = preview.entry.name === 'Dockerfile' ? 'Dockerfile' : languages[preview.entry.name.split('.').pop()?.toLowerCase() ?? ''] ?? 'Văn bản';
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span>{language} · {formatBytes(preview.entry.size)} · {lines.length} dòng · Chỉ đọc</span>
      <CopyButton label="Sao chép nội dung" value={preview.content} />
    </div>
    <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 dark:border-slate-700">
      <Search className="size-4 shrink-0 text-slate-400" />
      <input value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} aria-label="Tìm trong nội dung" placeholder="Tìm trong nội dung" className="w-full bg-transparent py-2 text-sm" />
    </label>
    <div className="max-h-[48vh] overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
      {matching.length ? <pre className="text-xs leading-5"><code>{matching.slice(page * pageSize, (page + 1) * pageSize).map(({ line, index }) =>
        <span key={index} className="flex"><span aria-hidden="true" className="mr-3 w-9 shrink-0 select-none text-right text-slate-500">{index + 1}</span><span>{renderLine(line, language !== 'Văn bản')}</span>{'\n'}</span>)}</code></pre>
        : <p className="text-sm text-slate-500 dark:text-slate-400">Không tìm thấy dòng phù hợp.</p>}
    </div>
    {matching.length > pageSize && <div className="flex items-center justify-end gap-3 text-xs">
      <span>{page + 1} / {Math.ceil(matching.length / pageSize)}</span>
      <button type="button" disabled={page === 0} className="underline disabled:opacity-40" onClick={() => setPage(page - 1)}>Trước</button>
      <button type="button" disabled={(page + 1) * pageSize >= matching.length} className="underline disabled:opacity-40" onClick={() => setPage(page + 1)}>Sau</button>
    </div>}
  </div>;
}
