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
export type AgentAction =
  | 'SYSTEM_INFO'
  | 'GET_METRICS'
  | 'LIST_PROCESSES'
  | 'LIST_PORTS'
  | 'DETECT_SOFTWARE';
export type TaskStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'SUCCESS'
  | 'FAILED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'UNKNOWN';

export type ServerItem = {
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
  connectionStatus: ConnectionStatus;
  connectionSource?: string;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
};

export type EnrollmentInfo = {
  registrationToken: string;
  expiresAt: string;
  installCommand: string | null;
};

export type CreateServerResponse = {
  server: ServerItem;
  enrollment: EnrollmentInfo;
};

export type AgentInfo = {
  id: string;
  server_id: string;
  version: string;
  status: AgentStatus;
  poll_interval: number;
  last_seen_at: string | null;
  installed_at: string;
  revoked_at: string | null;
  connectionStatus: ConnectionStatus;
  connectionSource?: string;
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
  hostname: string;
  osName: string;
  osVersion: string;
  kernel: string;
  architecture: string;
  cpuModel: string;
  cpuCores: number;
  totalRamBytes: number;
  totalDiskBytes: number;
  uptimeSeconds: number;
  ipAddress: string | null;
  interfaces: { name: string; addresses: string[] }[];
};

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

export type AgentTask = {
  id: string;
  server_id: string;
  agent_id: string | null;
  requested_by: string;
  action: AgentAction;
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
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
};
