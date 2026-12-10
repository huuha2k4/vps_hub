export type FileLocation = { root: string; path: string };
export const isComposeFile = (name: string) => /^(?:docker-)?compose\.ya?ml$/.test(name);

export function selectedFile(params: URLSearchParams): FileLocation | undefined {
  const root = params.get('root');
  const path = params.get('path');
  if (!root || !/^[a-z][a-z0-9-]{0,31}$/.test(root) || path === null || path.length > 1024 ||
      path && path.split('/').some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f\x7f]/.test(part))) return;
  return { root, path };
}

export function linkedFileManager(server: string, file: FileLocation, mode?: 'edit' | 'directory' | 'bind') {
  return `/files/${server}?${new URLSearchParams({ ...file, ...(mode ? { mode } : {}) })}`;
}

export function linkedCompose(server: string, file: FileLocation, intent: 'open' | 'validate' | 'deploy' = 'open') {
  return `/docker/${server}?${new URLSearchParams({ ...file, intent })}`;
}
