const languages: Record<string, string> = { js: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', jsx: 'JavaScript',
  py: 'Python', go: 'Go', java: 'Java', sh: 'Shell', bash: 'Shell', html: 'HTML', xml: 'XML', css: 'CSS',
  json: 'JSON', yaml: 'YAML', yml: 'YAML', md: 'Markdown', toml: 'TOML', ini: 'INI' };
const tokens = /(\/\/.*$|#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:const|let|var|return|if|else|for|while|switch|case|class|public|private|import|export|package|func|type|struct|def|from|true|false|null|nil|new|FROM|RUN|COPY)\b|\b\d+(?:\.\d+)?\b)/g;

export function renderLine(line: string, highlight: boolean) {
  if (!highlight || line.length > 4096) return line;
  return line.split(tokens).map((chunk, i) => i % 2 === 0 ? chunk : <span key={i}
    className={/^(\/\/|#)/.test(chunk) ? 'text-slate-500' : /^["']/.test(chunk) ? 'text-emerald-700 dark:text-emerald-300' : 'text-blue-700 dark:text-blue-300'}>{chunk}</span>);
}

export function languageFor(name: string) {
  return name === 'Dockerfile' ? 'Dockerfile' : languages[name.split('.').pop()?.toLowerCase() ?? ''];
}
