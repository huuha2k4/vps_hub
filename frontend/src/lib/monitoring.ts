import type { AgentAction, AgentInfo, AuditRow, AuditStatus, Connection, Snapshot, SystemInfoResult } from '../types/api';

export function serverHeaderAddresses(info: SystemInfoResult | undefined, savedIp: string | null): [string, string][] {
  const addresses = [
    ['Public IPv4', info?.publicIpv4], ['Public IPv6', info?.publicIpv6],
    ['Private IPv4', info?.privateIpv4], ['Private IPv6', info?.privateIpv6],
    ['IP đã ghi nhận', info?.publicIpv4 === undefined && info?.publicIpv6 === undefined ? info?.ipAddress || savedIp : null],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));
  if (addresses.length) return addresses;

  const interfacesByAddress = new Map<string, string>();
  for (const iface of info?.interfaces ?? []) {
    for (const address of iface.addresses) {
      if (!interfacesByAddress.has(address)) interfacesByAddress.set(address, iface.name);
    }
  }
  return [...interfacesByAddress].map(([address, name]) => [`IP trên ${name}`, address]);
}

export function allowCollection(connection: Connection) {
  return connection.canRefresh === true && ['ONLINE', 'UNKNOWN'].includes(connection.connectionStatus);
}

export function transportLabels(connection: Connection) {
  const labels = { MQTT: 'MQTT', REDIS: 'Redis', POSTGRES: 'PostgreSQL', AUTO: 'Tự động' };
  const { connectionStatus, observedTransport, connectionSource, configuredTransport } = connection;
  return {
    configured: labels[configuredTransport] ?? 'Chưa xác định',
    observed: connectionStatus !== 'ONLINE' || !observedTransport ? 'Chưa xác nhận'
      : observedTransport === 'MQTT' ? (connectionSource === 'MQTT' ? 'MQTT đang kết nối' : 'Chưa xác nhận')
        : `${labels[observedTransport]} qua HTTPS`,
  };
}

export function agentVersionLabel(agent: Pick<AgentInfo, 'version' | 'compatible' | 'updateAvailable' | 'latestVersion'>) {
  if (agent.compatible === false) return 'Không tương thích';
  if (agent.updateAvailable) return 'Có bản cập nhật';
  if (agent.latestVersion && agent.compatible === true) {
    return agent.version === agent.latestVersion ? 'Đang dùng bản mới nhất' : 'Không có bản cập nhật';
  }
  return 'Chưa xác minh tình trạng cập nhật';
}

export function snapshotIsOld(snapshot: Pick<Snapshot<unknown>, 'stale' | 'collectedAt' | 'staleAfterSeconds'>, now = Date.now()) {
  return snapshot.stale || Boolean(snapshot.collectedAt && now - Date.parse(snapshot.collectedAt) >= snapshot.staleAfterSeconds * 1000);
}

const taskLabels: Record<AgentAction, string> = {
  SYSTEM_INFO: 'Thu thập thông tin hệ thống', GET_METRICS: 'Thu thập tài nguyên',
  LIST_PROCESSES: 'Thu thập tiến trình', LIST_PORTS: 'Quét cổng mạng', DETECT_SOFTWARE: 'Kiểm tra phần mềm',
};

export const taskActionLabel = (action: AgentAction) => taskLabels[action] ?? action;

const taskErrors: Record<string, string> = {
  TASK_QUEUE_EXPIRED: 'Tác vụ hết hạn trong hàng đợi.', TASK_TIMEOUT: 'Agent không hoàn tất tác vụ đúng hạn.',
  COLLECTION_FAILED: 'Agent không thể thu thập dữ liệu.', UNSUPPORTED_ACTION: 'Agent chưa hỗ trợ thao tác này.',
  INVALID_PAYLOAD: 'Yêu cầu thu thập không hợp lệ.', RESULT_TOO_LARGE: 'Kết quả vượt giới hạn kích thước.',
};

export const taskErrorLabel = (code: string) => taskErrors[code] ?? code;

export const auditActions: Record<string, string> = {
  REGISTER: 'Đăng ký tài khoản', ADMIN_BOOTSTRAP: 'Khởi tạo quản trị viên', LOGIN_SUCCESS: 'Đăng nhập',
  LOGIN_FAILED: 'Đăng nhập thất bại', LOGOUT: 'Đăng xuất', LOGOUT_ALL: 'Đăng xuất mọi thiết bị',
  SESSION_REVOKED: 'Thu hồi phiên đăng nhập', PROFILE_UPDATED: 'Cập nhật hồ sơ', PASSWORD_CHANGED: 'Đổi mật khẩu',
  SERVER_CREATED: 'Thêm VPS', SERVER_UPDATED: 'Cập nhật VPS', SERVER_DISABLED: 'Vô hiệu hóa VPS',
  AGENT_REGISTRATION_TOKEN_CREATED: 'Cấp mã đăng ký Agent', AGENT_REGISTERED: 'Đăng ký Agent',
  AGENT_REVOKED: 'Thu hồi Agent', AGENT_TASK_QUEUED: 'Xếp hàng tác vụ', AGENT_TASK_FINISHED: 'Hoàn tất tác vụ',
};

export const auditActionLabel = (action: string) => auditActions[action] ?? action;
export const auditStatusLabel: Record<AuditStatus, string> = { SUCCESS: 'Thành công', FAILED: 'Thất bại', DENIED: 'Bị từ chối' };
export const actorLabel: Record<AuditRow['actorType'], string> = { USER: 'Người dùng', AGENT: 'Agent', SYSTEM: 'Hệ thống' };
