export type ApiSuccess<T> = { success: true; data: T };
export type ApiFailure = { success: false; error: { code: string; message: string } };

export type Account = {
  id: string;
  username: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  role: 'ADMIN' | 'USER';
  lastLoginAt: string | null;
  createdAt: string;
};

export type TokenResponse = {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: Account;
};

export type SessionInfo = {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: string;
  createdAt: string;
  current: boolean;
};

export type ResultOk = { ok: boolean };

export type PageResult<T> = {
  items: T[];
  page: number;
  limit: number;
  total: number;
};

export type ServerStatus = 'PENDING' | 'ONLINE' | 'OFFLINE' | 'DISABLED';
export type ConnectionStatus = 'ONLINE' | 'OFFLINE' | 'PENDING' | 'DISABLED' | 'UNKNOWN';
export type AgentStatus = 'ACTIVE' | 'DISABLED' | 'REVOKED';
export type Transport = 'MQTT' | 'REDIS' | 'POSTGRES';
export type Connection = {
  connectionStatus: ConnectionStatus;
  connectionSource: Transport | 'REGISTRY' | 'NONE';
  configuredTransport: Transport | 'AUTO';
  observedTransport: Transport | null;
  lastContactAt: string | null;
  connectionUpdatedAt: string | null;
  connectionCheckedAt: string;
  canRefresh: boolean;
};
export type AgentAction =
  | 'SYSTEM_INFO'
  | 'GET_METRICS'
  | 'LIST_PROCESSES'
  | 'LIST_PORTS'
  | 'DETECT_SOFTWARE';
export type FileAction = 'FILE_ROOTS' | 'FILE_LIST' | 'FILE_STAT' | 'FILE_READ' | 'DIRECTORY_CREATE' | 'FILE_CREATE';
export type TaskStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'SUCCESS'
  | 'FAILED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'UNKNOWN';

export type ServerItem = Connection & {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  provider: string | null;
  public_ip: string | null;
  hostname: string | null;
  os_name: string | null;
  os_version: string | null;
  architecture: string | null;
  kernel_version: string | null;
  cpu_model: string | null;
  cpu_cores: number | null;
  total_ram_bytes: string | null;
  status: ServerStatus;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
};

export type EnrollmentInfo = {
  registrationToken: string;
  expiresAt: string;
  installCommand: string | null;
  installerUrl?: string;
};

export type CreateServerResponse = {
  server: ServerItem;
  enrollment: EnrollmentInfo;
};

export type AgentInfo = Connection & AgentVersionStatus & {
  id: string;
  server_id: string;
  version: string;
  status: AgentStatus;
  poll_interval: number;
  last_seen_at: string | null;
  installed_at: string;
  revoked_at: string | null;
  architecture: string | null;
  fileManagerSupported?: boolean;
  advancedFileManagerSupported?: boolean;
  archiveManagerSupported?: boolean;
  fileTransferAvailable?: boolean;
  fileManagerAvailable?: boolean;
  dockerManagerAvailable?: boolean;
  permissions?: AgentPermissions | null;
};

export type AgentPermissions = {
  mode: 'ADMINISTRATOR' | 'STANDARD';
  user: string;
  uid: number;
  filesystem: 'HOST' | 'SANDBOXED_HOST' | 'WORKSPACES' | 'UNAVAILABLE';
};

export type AgentVersionStatus = {
  installerUrl?: string;
  latestVersion: string | null;
  minimumVersion: string;
  compatible: boolean | null;
  updateAvailable: boolean;
  releaseNotesUrl: string | null;
  updateCommand: string;
  uninstallCommand: string;
};
export type AgentRow = AgentInfo & { serverName: string };

export type AuditStatus = 'SUCCESS' | 'FAILED' | 'DENIED';
export type AuditRow = {
  id: string;
  serverId: string | null;
  serverName: string | null;
  taskId: string | null;
  actorType: 'USER' | 'AGENT' | 'SYSTEM';
  action: string;
  resourceType: string | null;
  status: AuditStatus;
  createdAt: string;
};

export type ServerMetrics = {
  server_id: string;
  cpu_usage: number;
  load_1m: number;
  load_5m: number;
  load_15m: number;
  ram_used_bytes: string;
  ram_total_bytes: string;
  swap_used_bytes: string;
  swap_total_bytes: string;
  disk_used_bytes: string;
  disk_total_bytes: string;
  network_rx_bytes: string;
  network_tx_bytes: string;
  network_rx_speed: string;
  network_tx_speed: string;
  uptime_seconds: string;
  process_count: number;
  extra_metrics?: unknown;
  collected_at: string;
  collectedAt: string;
};

export type SystemInfoResult = {
  hostname: string | null;
  osName: string | null;
  osVersion: string | null;
  kernel: string | null;
  architecture: string;
  cpuModel: string | null;
  cpuCores: number;
  totalRamBytes: number | null;
  totalDiskBytes: number | null;
  uptimeSeconds: number;
  ipAddress: string | null;
  interfaces: { name: string; addresses: string[] }[];
  publicIpv4?: string | null;
  publicIpv6?: string | null;
  privateIpv4?: string | null;
  privateIpv6?: string | null;
  swapTotalBytes?: number | null;
  timezone?: string | null;
  bootedAt?: string | null;
  detectedProvider?: string | null;
  region?: string | null;
  agentVersion?: string;
};

export type MetricsResult = Record<
  'cpuUsage' | 'load1m' | 'load5m' | 'load15m' | 'ramUsedBytes' | 'ramTotalBytes' |
  'swapUsedBytes' | 'swapTotalBytes' | 'diskUsedBytes' | 'diskTotalBytes' | 'networkRxBytes' |
  'networkTxBytes' | 'networkRxSpeed' | 'networkTxSpeed' | 'uptimeSeconds' | 'processCount', number
>;

export type ProcessEntry = {
  pid: number;
  name: string;
  user: string;
  cpuUsage: number;
  ramBytes: number;
  status: string;
};

export type ListProcessesResult = {
  processes: ProcessEntry[];
  truncated: boolean;
};

export type PortEntry = {
  port: number;
  protocol: 'tcp' | 'udp';
  address: string;
  pid: number | null;
  processName: string | null;
};

export type ListPortsResult = {
  ports: PortEntry[];
  truncated: boolean;
};

export type SoftwareEntry = {
  name: string;
  available: boolean;
  version: string | null;
};

export type DetectSoftwareResult = {
  software: SoftwareEntry[];
};

export type Snapshot<T> = {
  taskId: string;
  status: 'SUCCESS';
  collectedAt: string | null;
  receivedAt: string | null;
  collectedAtSource: 'AGENT' | 'TASK_STARTED' | 'BACKEND_RECEIVED' | null;
  stale: boolean;
  staleAfterSeconds: number;
  result: T & { collectedAt?: string };
};

export type ServerSnapshots = {
  SYSTEM_INFO: Snapshot<SystemInfoResult> | null;
  GET_METRICS: Snapshot<MetricsResult> | null;
  LIST_PROCESSES: Snapshot<ListProcessesResult> | null;
  LIST_PORTS: Snapshot<ListPortsResult> | null;
  DETECT_SOFTWARE: Snapshot<DetectSoftwareResult> | null;
};

export type AgentTask<Action extends AgentAction | FileAction = AgentAction | FileAction> = {
  id: string;
  server_id: string;
  agent_id: string | null;
  requested_by: string;
  action: Action;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  status: TaskStatus;
  priority: number;
  error_message: string | null;
  exit_code: number | null;
  idempotency_key: string | null;
  attempt_count: number;
  max_attempts: number;
  timeout_seconds: number;
  lease_expires_at: string | null;
  queueExpiresAt: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
};
