import { IsIn, IsObject, IsUUID, ValidateIf } from 'class-validator';
import { apiError } from '../../common/filters/api-error';
import { compareVersions } from '../../common/utils/agent-version';

export const basicFileActions = ['FILE_ROOTS', 'FILE_LIST', 'FILE_STAT', 'FILE_READ', 'DIRECTORY_CREATE', 'FILE_CREATE'] as const;
export const advancedFileActions = ['FILE_EDIT', 'FILE_SAVE', 'FILE_RENAME', 'FILE_COPY', 'FILE_MOVE', 'FILE_DUPLICATE', 'FILE_DELETE'] as const;
export const fileActions = [...basicFileActions, ...advancedFileActions] as const;
export const writeFileActions: readonly string[] = ['DIRECTORY_CREATE', 'FILE_CREATE', ...advancedFileActions.filter(action => action !== 'FILE_EDIT')];
export type FileAction = typeof fileActions[number];
export const fileAction = (value: string): value is FileAction => fileActions.some(action => action === value);
export const supportsFiles = (version: string) => (compareVersions(version, '0.4.0') ?? -1) >= 0;
export const supportsAdvancedFiles = (version: string) => (compareVersions(version, '0.5.0') ?? -1) >= 0;
export const fileActionsFor = (version: string): readonly FileAction[] =>
  supportsAdvancedFiles(version) ? fileActions : supportsFiles(version) ? basicFileActions : [];
export const fileErrors = ['INVALID_PAYLOAD', 'UNSUPPORTED_ACTION', 'TASK_TIMEOUT', 'COLLECTION_FAILED', 'RESULT_TOO_LARGE',
  'FILE_INVALID_PATH', 'FILE_FORBIDDEN', 'FILE_NOT_FOUND', 'FILE_ALREADY_EXISTS', 'FILE_NOT_DIRECTORY', 'FILE_UNSUPPORTED_TYPE',
  'FILE_TOO_LARGE', 'FILE_BINARY', 'FILE_CHANGED', 'FILE_DIRECTORY_TOO_LARGE', 'FILE_UNAVAILABLE',
  'FILE_OPERATION_LIMIT', 'FILE_PARTIAL_FAILURE', 'FILE_WRITE_OUTCOME_UNKNOWN'] as const;
const supplied = (_o: unknown, value: unknown) => value !== undefined;
const rootPattern = /^[a-z][a-z0-9-]{0,31}$/;
const cleanString = (v: unknown, max: number): v is string => typeof v === 'string' && Buffer.byteLength(v) <= max && !/[\x00-\x1f\x7f]/.test(v);
const segment = (v: unknown): v is string => cleanString(v, 255) && !!v && v !== '.' && v !== '..' && !/[/\\]/.test(v);
const pathValid = (v: unknown) => cleanString(v, 1024) && (v === '' || (v.split('/').length <= 32 && v.split('/').every(segment)));
const integer = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const keys = (o: Record<string, unknown>, allowed: readonly string[]) => Object.keys(o).every(key => allowed.includes(key));
const nonRootPath = (v: unknown): v is string => typeof v === 'string' && v !== '' && pathValid(v);
const revision = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const textContent = (v: unknown, limit: number) => typeof v === 'string' && Buffer.byteLength(v, 'utf8') <= limit && !v.includes('\u0000');
const editBytes = 64 * 1024;
const transferActions: readonly FileAction[] = ['FILE_RENAME', 'FILE_COPY', 'FILE_MOVE', 'FILE_DUPLICATE'];

export class FileRequestDto {
  @IsIn(fileActions) action!: FileAction;
  @IsUUID('4') requestId!: string;
  @IsObject() input!: Record<string, unknown>;
}

export class FileResultDto {
  @IsUUID('4') leaseToken!: string;
  @IsIn(['SUCCESS', 'FAILED', 'TIMEOUT']) status!: 'SUCCESS' | 'FAILED' | 'TIMEOUT';
  @ValidateIf(supplied) @IsObject() result?: Record<string, unknown>;
  @ValidateIf(supplied) @IsIn(fileErrors) errorCode?: typeof fileErrors[number];
}

export function checkedFileInput({ action, input }: FileRequestDto) {
  const scoped = typeof input.root === 'string' && rootPattern.test(input.root);
  if (advancedFileActions.some(candidate => candidate === action)) {
    const valid = scoped && (action === 'FILE_DELETE'
      ? keys(input, ['root', 'paths']) && Array.isArray(input.paths) && input.paths.length >= 1 && input.paths.length <= 20 &&
        input.paths.every(nonRootPath) && new Set(input.paths).size === input.paths.length
      : nonRootPath(input.path) && (action === 'FILE_EDIT' ? keys(input, ['root', 'path'])
        : action === 'FILE_SAVE' ? keys(input, ['root', 'path', 'content', 'revision']) &&
          revision(input.revision) && textContent(input.content, editBytes)
        : transferActions.includes(action) && keys(input, ['root', 'path', 'destination']) && nonRootPath(input.destination)));
    if (!valid) throw apiError(400, 'FILE_INVALID_PATH', 'Đường dẫn hoặc tham số thao tác tệp không hợp lệ.');
    return input;
  }
  const allowed = action === 'FILE_LIST' ? ['page', 'limit', 'search', 'hidden', 'sort'] :
    action === 'FILE_CREATE' ? ['name', 'content'] : action === 'DIRECTORY_CREATE' ? ['name'] : [];
  const common = typeof input.root === 'string' && rootPattern.test(input.root) && pathValid(input.path);
  const valid = action === 'FILE_ROOTS' ? Object.keys(input).length === 0 : common && keys(input, ['root', 'path', ...allowed]) &&
    (action !== 'FILE_LIST' || ((input.page === undefined || integer(input.page, 1, 1000)) &&
      (input.limit === undefined || integer(input.limit, 1, 50)) && (input.search === undefined || cleanString(input.search, 100)) &&
      (input.hidden === undefined || typeof input.hidden === 'boolean') && (input.sort === undefined || input.sort === 'asc' || input.sort === 'desc'))) &&
    (!allowed.includes('name') || segment(input.name)) && (action !== 'FILE_READ' || input.path !== '') &&
    (input.content === undefined || (typeof input.content === 'string' && Buffer.byteLength(input.content) <= 2048 && !input.content.includes('\u0000')));
  if (!valid) throw apiError(400, 'FILE_INVALID_PATH', 'Đường dẫn hoặc tham số thao tác tệp không hợp lệ.');
  return input;
}

function entry(value: unknown): boolean {
  return record(value) && keys(value, ['name','path','type','size','modifiedAt','mode','owner','group','hidden','readable','writable','actions']) &&
    (segment(value.name) || value.name === '.') && pathValid(value.path) &&
    ['file', 'directory', 'symlink', 'special'].some(type => type === value.type) && integer(value.size) &&
    cleanString(value.modifiedAt, 35) && Number.isFinite(Date.parse(value.modifiedAt)) &&
    typeof value.mode === 'string' && /^[0-7]{4}$/.test(value.mode) &&
    (value.owner === null || cleanString(value.owner, 100)) && (value.group === null || cleanString(value.group, 100)) &&
    typeof value.hidden === 'boolean' && typeof value.readable === 'boolean' && typeof value.writable === 'boolean' &&
    (value.actions === undefined || record(value.actions) && keys(value.actions, ['edit', 'copy', 'change', 'destination']) &&
      typeof value.actions.edit === 'boolean' && typeof value.actions.copy === 'boolean' &&
      typeof value.actions.change === 'boolean' && typeof value.actions.destination === 'boolean');
}

export function checkedFileResult(action: FileAction, input: FileResultDto) {
  const result = input.result;
  let valid = !result && Boolean(input.errorCode) && ((input.status === 'TIMEOUT') === (input.errorCode === 'TASK_TIMEOUT'));
  if (input.status === 'SUCCESS') {
    valid = !!result && !input.errorCode && (action === 'FILE_ROOTS' ? keys(result, ['roots']) &&
      Array.isArray(result.roots) && result.roots.length <= 8 && result.roots.every(root => record(root) &&
        keys(root, ['id', 'mode']) && typeof root.id === 'string' && rootPattern.test(root.id) && (root.mode === 'READ_ONLY' || root.mode === 'READ_WRITE'))
      : action === 'FILE_LIST' ? keys(result, ['entries', 'total', 'directory']) && Array.isArray(result.entries) && result.entries.length <= 50 &&
        result.entries.every(entry) && entry(result.directory) && integer(result.total, 0, 12_000)
        : action === 'FILE_READ' ? keys(result, ['content', 'entry']) && entry(result.entry) && textContent(result.content, 256 * 1024)
          : action === 'FILE_EDIT' ? keys(result, ['content', 'entry', 'revision']) && entry(result.entry) &&
            textContent(result.content, editBytes) && revision(result.revision)
            : action === 'FILE_SAVE' ? keys(result, ['revision']) && revision(result.revision)
              : action === 'FILE_DELETE' || transferActions.includes(action) ? keys(result, ['count']) && integer(result.count, 1, action === 'FILE_DELETE' ? 20 : 1)
                : keys(result, ['entry']) && entry(result.entry));
  }
  if (!valid) throw apiError(400, 'INVALID_TASK_RESULT', 'Kết quả thao tác tệp không hợp lệ.');
  return result;
}
