const serverIdPattern = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const id = new RegExp(`^${serverIdPattern}$`, 'i');
const path = new RegExp(`^/files(?:/${serverIdPattern})?/?$`, 'i');

export const isFileServerId = (value: string) => id.test(value);
export const isFileManagerPath = (value: unknown): value is string => typeof value === 'string' && path.test(value);
export const fileManagerPath = (serverId?: string) => serverId ? `/files/${serverId}` : '/files';
