import { IsObject, IsUUID } from 'class-validator';
import { apiError } from '../../common/filters/api-error';

export const dockerActions = ['DOCKER_READ', 'DOCKER_WRITE'] as const;
export const dockerAction = (action: string): action is typeof dockerActions[number] => action === 'DOCKER_READ' || action === 'DOCKER_WRITE';

export class DockerRequestDto {
  @IsUUID('4') requestId!: string;
  @IsObject() input!: Record<string, unknown>;
}

const resourceOperations: Record<string, string[]> = {
  containers: ['list', 'inspect', 'logs', 'stats', 'create', 'start', 'stop', 'restart', 'pause', 'unpause', 'kill', 'rename', 'update', 'remove', 'cleanup-preview', 'cleanup'],
  images: ['list', 'inspect', 'pull', 'build-image', 'tag', 'remove', 'cleanup-preview', 'cleanup'],
  volumes: ['list', 'inspect', 'create', 'remove', 'cleanup-preview', 'cleanup'],
  networks: ['list', 'inspect', 'create', 'connect', 'disconnect', 'remove', 'cleanup-preview', 'cleanup'],
  compose: ['list', 'start', 'stop', 'restart', 'down'],
};
const globalOperations = ['overview', 'disk', 'prune-build-cache', 'daemon-start', 'daemon-stop', 'daemon-restart', 'daemon-logs'];
const composeReads = ['compose-validate', 'compose-status'];
const composeWrites = ['compose-pull', 'compose-build', 'compose-up', 'compose-start', 'compose-stop', 'compose-restart',
  'compose-down', 'compose-recreate', 'compose-redeploy'];
const projectPath = (value: unknown) => typeof value === 'string' && value.length <= 1024 &&
  value.split('/').every(part => part && part !== '.' && part !== '..' && !/[\\\x00-\x1f\x7f]/.test(part));

export function checkedDockerProgress(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32 || !value.every(event =>
    event && typeof event === 'object' && Object.keys(event).length === 3 &&
    typeof event.step === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(event.step) &&
    ['queued','running','done','failed','pulling','downloading','extracting','verifying','waiting','cached','creating',
      'starting','stopping','removing','recreating','building'].includes(event.status) &&
    Number.isSafeInteger(event.elapsedMs) && event.elapsedMs >= 0 && event.elapsedMs <= 960000)) {
    throw apiError(400, 'DOCKER_INVALID', 'Tiến trình Docker không hợp lệ.');
  }
  return value;
}

export function checkedDockerInput(input: Record<string, unknown>) {
  const kinds = ['containers', 'images', 'volumes', 'networks', 'compose'];
  const reads = ['overview', 'list', 'inspect', 'logs', 'stats', 'disk', 'cleanup-preview', 'daemon-logs'];
  const writes = ['create', 'start', 'stop', 'restart', 'pause', 'unpause', 'kill', 'rename', 'update', 'remove', 'pull', 'tag',
    'connect', 'disconnect', 'down', 'build-image', 'cleanup', 'prune-build-cache', 'daemon-start', 'daemon-stop', 'daemon-restart'];
  const { operation, kind, id, ids, name, network, image, search, sort, state, page, limit, tail, since, confirm, config } = input;
  const bad = () => apiError(400, 'DOCKER_INVALID', 'Yêu cầu Docker không hợp lệ.');
  if (typeof operation === 'string' && [...composeReads, ...composeWrites].includes(operation)) {
    const read = composeReads.includes(operation);
    if (kind !== 'compose' || !read && confirm !== true || Object.keys(input).some(key => !['operation','kind','config','confirm'].includes(key)) ||
      !config || typeof config !== 'object' || Array.isArray(config)) throw bad();
    const { root, files, env, service } = config as Record<string, unknown>;
    if (Object.keys(config).some(key => !['root','files','env','service'].includes(key)) ||
      typeof root !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(root) || !Array.isArray(files) || files.length < 1 ||
      files.length > 4 || new Set(files).size !== files.length || !files.every(projectPath) ||
      !/(?:^|\/)(?:docker-)?compose\.ya?ml$/.test(files[0]) ||
      env !== undefined && !projectPath(env) ||
      service !== undefined && (typeof service !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(service))) throw bad();
    return { action: read ? 'DOCKER_READ' as const : 'DOCKER_WRITE' as const, input, timeout: read ? 45 : 900 };
  }
  const resource = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value);
  const identifier = (value: unknown) => resource(value) || typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
  const text = (value: unknown, max: number) => typeof value === 'string' && Buffer.byteLength(value) <= max && !/[\x00-\x1f\x7f]/.test(value);
  const supports = (value: unknown, allowed: string[]) => typeof value === 'string' && allowed.includes(value);
  const integer = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
  const fields = ['operation', 'kind', 'id', 'ids', 'name', 'network', 'image', 'search', 'sort', 'state', 'page', 'limit', 'tail', 'since', 'confirm', 'config'];
  const read = supports(operation, reads);
  if (!read && !supports(operation, writes) || Object.keys(input).some(key => !fields.includes(key)) ||
      Buffer.byteLength(JSON.stringify(input)) > 64 * 1024 ||
      kind !== undefined && !supports(kind, kinds) ||
      id !== undefined && !identifier(id) ||
      ids !== undefined && (!Array.isArray(ids) || ids.length < 1 || ids.length > 20 || new Set(ids).size !== ids.length || !ids.every(identifier)) ||
      name !== undefined && !resource(name) || network !== undefined && !resource(network) ||
      image !== undefined && (typeof image !== 'string' || !/^[a-z0-9][a-zA-Z0-9_./:@-]{0,254}$/.test(image)) ||
      search !== undefined && !text(search, 128) || sort !== undefined && !supports(sort, ['asc', 'desc']) ||
      state !== undefined && !supports(state, ['running','exited','paused','created','dead','restarting','removing','dangling']) ||
      page !== undefined && !integer(page, 1, 10000) || limit !== undefined && !integer(limit, 1, 100) ||
      tail !== undefined && ![100, 500, 1000].includes(tail as number) ||
      since !== undefined && (typeof since !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(since)) ||
      confirm !== undefined && typeof confirm !== 'boolean' ||
      supports(operation, ['stop','restart','pause','kill','remove','disconnect','down','build-image','cleanup','prune-build-cache','daemon-stop','daemon-restart']) && confirm !== true) throw bad();
  if (config !== undefined) {
    const allowed = operation === 'create' && kind === 'containers' ?
      ['command', 'entrypoint', 'env', 'ports', 'volumes', 'binds', 'restartPolicy', 'memoryBytes', 'nanoCpus', 'workingDir', 'user', 'labels'] :
      operation === 'update' && kind === 'containers' ? ['restartPolicy', 'memoryBytes', 'nanoCpus'] :
      operation === 'build-image' && kind === 'images' ? ['root','context','dockerfile'] : [];
    if (!config || typeof config !== 'object' || Array.isArray(config) || allowed.length === 0 ||
      Object.keys(config).some(key => !allowed.includes(key))) throw bad();
  }
  if (typeof operation !== 'string' ||
    (typeof kind === 'string' ? !resourceOperations[kind].includes(operation) : !globalOperations.includes(operation))) throw bad();
  if (supports(operation, ['inspect','logs','stats','tag','rename','update','connect','disconnect','down']) && !id ||
      supports(operation, ['create','rename']) && !name ||
      (operation === 'pull' || operation === 'tag' || operation === 'create' && kind === 'containers') && !image ||
      (operation === 'update' || operation === 'create' && kind === 'containers') && !config ||
      (operation === 'connect' || operation === 'disconnect') && (!Array.isArray(ids) || ids.length !== 1) ||
      (operation === 'cleanup' && !ids) ||
      supports(operation, ['start','stop','restart','pause','unpause','kill','remove']) && !id && (kind !== 'containers' || !ids)) throw bad();
  if (operation === 'build-image') {
    const build = config as Record<string, unknown> | undefined;
    if (!image || !build || typeof build.root !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(build.root) ||
      build.context !== '' && !projectPath(build.context) || build.dockerfile !== undefined && !projectPath(build.dockerfile)) throw bad();
  }
  return { action: read ? 'DOCKER_READ' as const : 'DOCKER_WRITE' as const, input,
    timeout: read ? (operation === 'disk' || operation === 'cleanup-preview' ? 120 : 45) : operation === 'pull' || operation === 'build-image' ? 900 : 180 };
}

export function checkedDockerResult(result: Record<string, unknown>) {
  const allowed = ['status','socket','engine','info','volumes','networks','composeVersion','systemdStatus','items','total','page','limit',
    'Id','Name','Image','Created','Platform','State','Health','Config','Limits','Ports','Networks','Mounts',
    'RepoTags','RepoDigests','Size','Architecture','Os','Driver','Mountpoint','CreatedAt','Scope','containers',
    'Internal','IPAM','Containers','cpuPercent','memoryBytes','memoryLimit','lines','cursor','truncated','ok','layers','usage','SpaceReclaimed',
    'project','projectState','serviceNames'];
  return Object.keys(result).length > 0 && Object.keys(result).every(key => allowed.includes(key)) &&
    Buffer.byteLength(JSON.stringify(result)) <= 800 * 1024;
}
