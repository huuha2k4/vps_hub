import { BlockList, isIP } from 'node:net';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsObject, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { apiError } from '../../common/filters/api-error';
import { validAgentVersion, versionPattern } from '../../common/utils/agent-version';

export const actions = ['SYSTEM_INFO', 'GET_METRICS', 'LIST_PROCESSES', 'LIST_PORTS', 'DETECT_SOFTWARE'] as const;
export type Action = typeof actions[number];
export const supportedAction = (value: string): value is Action => actions.some((action) => action === value);
export const taskTimeout = (action: Action) => action === 'DETECT_SOFTWARE' ? 35 : 15;
export const agentTokenPattern = /^[A-Za-z0-9_-]{64}$/;
const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const supplied = (_object: unknown, value: unknown) => value !== undefined;

export class ServerDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(255)
  name!: string;

  @ValidateIf(supplied) @Transform(trim) @IsString() @MaxLength(4096)
  description?: string;

  @ValidateIf(supplied) @Transform(trim) @IsString() @MaxLength(100)
  provider?: string;
}

export class ServerPatchDto {
  @ValidateIf(supplied) @Transform(trim) @IsString() @MinLength(1) @MaxLength(255)
  name?: string;

  @ValidateIf(supplied) @Transform(trim) @IsString() @MaxLength(4096)
  description?: string;

  @ValidateIf(supplied) @Transform(trim) @IsString() @MaxLength(100)
  provider?: string;
}

export class PageDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(10000)
  page = 1;

  @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit = 20;
}

export const taskStatuses = ['PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'TIMEOUT', 'CANCELLED', 'UNKNOWN'] as const;
export const connectionStatuses = ['ONLINE', 'OFFLINE', 'PENDING', 'DISABLED', 'UNKNOWN'] as const;

export class TaskPageDto extends PageDto {
  @ValidateIf(supplied) @IsIn(actions)
  action?: Action;

  @ValidateIf(supplied) @IsIn(taskStatuses)
  status?: typeof taskStatuses[number];
}

export class AgentPageDto extends PageDto {
  @ValidateIf(supplied) @Transform(trim) @IsString() @MinLength(1) @MaxLength(100)
  search?: string;

  @ValidateIf(supplied) @IsIn(connectionStatuses)
  status?: typeof connectionStatuses[number];
}

export class RefreshServerDto {
  @IsIn(actions)
  action!: Action;
}

export class RegisterAgentDto {
  @IsString() @Matches(agentTokenPattern)
  registrationToken!: string;

  @IsString() @MaxLength(50) @Matches(versionPattern)
  version!: string;
}

export class AgentPresenceDto {
  @ValidateIf(supplied) @IsString() @MaxLength(50) @Matches(versionPattern)
  version?: string;
}

export class AgentPermissionsDto {
  @IsIn(['ADMINISTRATOR', 'STANDARD'])
  mode!: 'ADMINISTRATOR' | 'STANDARD';

  @IsString() @Matches(/^[^\u0000-\u001f\u007f]{1,128}$/)
  user!: string;

  @IsInt() @Min(0) @Max(4294967294)
  uid!: number;

  @IsIn(['HOST', 'SANDBOXED_HOST', 'WORKSPACES', 'UNAVAILABLE'])
  filesystem!: 'HOST' | 'SANDBOXED_HOST' | 'WORKSPACES' | 'UNAVAILABLE';
}

export class AgentHeartbeatDto extends AgentPresenceDto {
  @ValidateIf(supplied) @IsIn([true])
  startup?: true;

  @ValidateIf(supplied) @IsObject() @ValidateNested() @Type(() => AgentPermissionsDto)
  permissions?: AgentPermissionsDto;
}

export class AgentPollDto extends AgentPresenceDto {
  @ValidateIf(supplied) @IsIn(['claim'])
  mode?: 'claim';
}

export class AgentResultDto {
  @IsUUID('4') leaseToken!: string;

  @IsIn(['SUCCESS', 'FAILED', 'TIMEOUT'])
  status!: 'SUCCESS' | 'FAILED' | 'TIMEOUT';

  @ValidateIf(supplied) @IsObject()
  result?: Record<string, unknown>;

  @ValidateIf(supplied) @IsIn(['COLLECTION_FAILED', 'UNSUPPORTED_ACTION', 'INVALID_PAYLOAD', 'TASK_TIMEOUT', 'RESULT_TOO_LARGE'])
  errorCode?: string;
}

type Validator = (value: unknown) => boolean;
const string = (max: number): Validator => (value) => typeof value === 'string' && value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);
const integer = (min = 0, max = Number.MAX_SAFE_INTEGER): Validator => (value) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const real = (max: number): Validator => (value) => typeof value === 'number' &&
  Number.isFinite(value) && value >= 0 && value <= max;
const array = (max: number, check: Validator): Validator => (value) =>
  Array.isArray(value) && value.length <= max && value.every(check);
const object = (schema: Record<string, Validator>): Validator => (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const fields = value as Record<string, unknown>;
  return Object.keys(fields).every((key) => Object.hasOwn(schema, key)) &&
    Object.entries(schema).every(([key, check]) => check(fields[key]));
};
const ip: Validator = (value) => typeof value === 'string' && isIP(value) !== 0;
const nullable = (check: Validator): Validator => (value) => value === null || check(value);
const optional = (check: Validator): Validator => (value) => value === undefined || check(value);
const family = (number: number): Validator => (value) => typeof value === 'string' && isIP(value) === number;
const instant: Validator = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) && Number.isFinite(Date.parse(value));
const nonPublic = new BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) nonPublic.addSubnet(address, prefix);
for (const [address, prefix] of [['2001:db8::', 32], ['3fff::', 20], ['2001::', 23], ['2002::', 16]] as const) {
  nonPublic.addSubnet(address, prefix, 'ipv6');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
export const publicAddress = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const type = isIP(value);
  return type === 4 ? !nonPublic.check(value) : type === 6 && globalV6.check(value, 'ipv6') && !nonPublic.check(value, 'ipv6');
};

const metricSchema = {
  cpuUsage: real(100), load1m: real(1e6), load5m: real(1e6), load15m: real(1e6),
  ramUsedBytes: integer(), ramTotalBytes: integer(), swapUsedBytes: integer(), swapTotalBytes: integer(),
  diskUsedBytes: integer(), diskTotalBytes: integer(), networkRxBytes: integer(), networkTxBytes: integer(),
  networkRxSpeed: integer(), networkTxSpeed: integer(), uptimeSeconds: integer(), processCount: integer(0, 2147483647),
  collectedAt: optional(instant),
};

const resultValidators: Record<Action, Validator> = {
  SYSTEM_INFO: object({
    hostname: nullable(string(255)), osName: nullable(string(100)), osVersion: nullable(string(100)), kernel: nullable(string(100)),
    architecture: string(50), cpuModel: nullable(string(255)), cpuCores: integer(1, 2147483647),
    totalRamBytes: nullable(integer()), totalDiskBytes: nullable(integer()), uptimeSeconds: integer(),
    ipAddress: nullable(ip), interfaces: array(32, object({ name: string(40), addresses: array(16, ip) })),
    publicIpv4: optional(nullable(value => family(4)(value) && publicAddress(value))),
    publicIpv6: optional(nullable(value => family(6)(value) && publicAddress(value))),
    privateIpv4: optional(nullable(family(4))), privateIpv6: optional(nullable(family(6))),
    swapTotalBytes: optional(nullable(integer())), timezone: optional(nullable(string(100))),
    bootedAt: optional(nullable(instant)), agentVersion: optional((value) => typeof value === 'string' && validAgentVersion(value)),
    detectedProvider: optional(nullable(string(100))), region: optional(nullable(string(100))),
    collectedAt: optional(instant),
  }),
  GET_METRICS: object(metricSchema),
  LIST_PROCESSES: object({
    processes: array(128, object({ pid: integer(1), name: string(100), user: string(100),
      cpuUsage: real(1e6), ramBytes: integer(), status: string(16) })),
    truncated: (v) => typeof v === 'boolean',
    collectedAt: optional(instant),
  }),
  LIST_PORTS: object({
    ports: array(128, object({ port: integer(1, 65535), protocol: (v) => v === 'tcp' || v === 'udp',
      address: ip, pid: nullable(integer(1)), processName: nullable(string(100)) })),
    truncated: (v) => typeof v === 'boolean',
    collectedAt: optional(instant),
  }),
  DETECT_SOFTWARE: object({
    software: array(9, object({ name: (v) => ['nginx', 'docker', 'docker-compose', 'pm2',
      'node', 'git', 'python', 'java', 'systemd'].some((name) => name === v),
      available: (v) => typeof v === 'boolean', version: nullable(string(160)) })), collectedAt: optional(instant),
  }),
};

export function requireResult(action: Action, dto: AgentResultDto) {
  const valid = dto.status === 'SUCCESS'
    ? !dto.errorCode && resultValidators[action](dto.result)
    : !dto.result && Boolean(dto.errorCode) && ((dto.status === 'TIMEOUT') === (dto.errorCode === 'TASK_TIMEOUT'));
  const result = dto.result;
  if (!valid || (result && Buffer.byteLength(JSON.stringify(result)) > 12 * 1024) ||
    (action === 'GET_METRICS' && result && [['ramUsedBytes','ramTotalBytes'], ['swapUsedBytes','swapTotalBytes'],
      ['diskUsedBytes','diskTotalBytes']].some(([used, total]) => Number(result[used]) > Number(result[total])))) {
    throw apiError(400, 'INVALID_TASK_RESULT', 'Kết quả tác vụ không hợp lệ.');
  }
  return result;
}
