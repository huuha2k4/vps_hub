# VPSHub Phase 2.3 cho Antigravity

API dùng prefix `/api`. Ngoại trừ `GET /api/agent/version`, các endpoint dành cho giao diện dưới đây cần `Authorization: Bearer <accessToken>` của tài khoản VPSHub. Request `POST` tiếp tục dùng `X-CSRF-Protection: 1` theo cấu hình Axios hiện tại. Response JSON dùng envelope `{ "success": true, "data": ... }` hoặc `{ "success": false, "error": { "code": "...", "message": "..." } }`. Thời gian ở dạng ISO 8601 UTC. ID và giá trị ví dụ bên dưới dùng cho minh họa hợp đồng.

## API mới

| Method và URL | Query | `data` |
| --- | --- | --- |
| `GET /api/servers/:id/snapshots` | Không | `Record<Action, Snapshot \| null>` |
| `GET /api/audit-logs` | `page`, `limit`, `serverId`, `action`, `status`, `from`, `to` | `Page<AuditRow>` |
| `GET /api/agents` | `page`, `limit`, `search`, `status` | `Page<AgentRow>` |

`page` mặc định `1`, giới hạn `1..10000`. `limit` mặc định `20`, giới hạn `1..100`. Query ngoài danh sách trả `400 VALIDATION_ERROR`. Mỗi API người dùng chỉ đọc dữ liệu thuộc tài khoản hiện tại. Lọc audit hay tìm Agent theo đối tượng của tài khoản khác trả trang rỗng. Truy cập snapshot theo ID VPS của tài khoản khác trả `404 SERVER_NOT_FOUND`.

### Snapshot

Ví dụ `GET /api/servers/1a7e2620-b82f-4dd7-9c8c-890657c0e69a/snapshots` khi chỉ có kết quả quét cổng.

```json
{
  "success": true,
  "data": {
    "SYSTEM_INFO": null,
    "GET_METRICS": null,
    "LIST_PROCESSES": null,
    "LIST_PORTS": {
      "taskId": "60d5d71b-aa55-4773-9b22-b9a275e9800f",
      "status": "SUCCESS",
      "collectedAt": "2026-12-08T01:00:00.000Z",
      "receivedAt": "2026-12-08T01:00:01.000Z",
      "stale": false,
      "staleAfterSeconds": 300,
      "collectedAtSource": "AGENT",
      "result": { "ports": [], "truncated": false, "collectedAt": "2026-12-08T01:00:00Z" }
    },
    "DETECT_SOFTWARE": null
  }
}
```

Tải snapshot khi mở chi tiết VPS và dùng kết quả đã lưu ngay. Giá trị `null` là chưa có kết quả thành công. Nếu `stale` hoặc Agent đang offline, hiển thị dữ liệu hiện có kèm thời điểm thu thập. Snapshot chọn lần thành công gần nhất của mỗi action. Lần refresh thất bại giữ nguyên snapshot trước đó. Metrics, tiến trình và cổng cũ sau 5 phút. Thông tin hệ thống và ứng dụng cũ sau 24 giờ. `AGENT` dùng đồng hồ Agent khi thời điểm hợp lệ so với lease. `TASK_STARTED` là thời điểm Backend cấp lượt thu thập cho Agent cũ hoặc khi lệch giờ. `BACKEND_RECEIVED` là thời điểm nhận nếu thiếu mốc bắt đầu. Backend giữ payload của 10 lần thành công gần nhất theo VPS và action khi có kết quả thành công mới. Metadata và lịch sử của task cũ vẫn đọc được.

### Nhật ký hoạt động

Ví dụ `GET /api/audit-logs?serverId=1a7e2620-b82f-4dd7-9c8c-890657c0e69a&action=AGENT_TASK_FINISHED&status=SUCCESS&from=2026-12-08T00:00:00Z&limit=5`.

```json
{
  "success": true,
  "data": {
    "items": [{
      "id": "14f8cd12-8d5e-42e0-8ac5-6bcaa2b3b897",
      "serverId": "1a7e2620-b82f-4dd7-9c8c-890657c0e69a",
      "serverName": "AWS EC2",
      "taskId": "60d5d71b-aa55-4773-9b22-b9a275e9800f",
      "actorType": "AGENT",
      "action": "AGENT_TASK_FINISHED",
      "resourceType": "TASK",
      "status": "SUCCESS",
      "createdAt": "2026-12-08T01:00:01.000Z"
    }],
    "page": 1, "limit": 5, "total": 1
  }
}
```

`from` và `to` là mốc UTC có giờ, có thể dùng riêng hoặc cùng nhau, hai đầu được tính vào kết quả. `from > to` trả `400 INVALID_AUDIT_RANGE`. `status` nhận `SUCCESS`, `FAILED`, `DENIED`. `action` là mã viết hoa chính xác, ví dụ `SERVER_CREATED`, `AGENT_REGISTERED`, `AGENT_TASK_QUEUED`, `AGENT_TASK_FINISHED`, `AGENT_REVOKED`. Kết quả mới nhất trước, với `id` làm khóa phụ. Trang Dashboard gọi endpoint này với `limit=5`, chi tiết VPS thêm `serverId`. `serverId` và `serverName` có thể `null` cho sự kiện tài khoản. Response chỉ có các trường công khai nêu trên.

### Danh sách Agent và kiểm tra phiên bản

`GET /api/agents?search=AWS&status=ONLINE&page=1&limit=20` tìm không phân biệt hoa thường theo tên VPS hoặc phiên bản, hoặc theo Agent ID đầy đủ. `status` lọc theo `connectionStatus`. Agent bị thu hồi vẫn hiện trong lịch sử với trạng thái kết nối `DISABLED`. Danh sách dùng một truy vấn broker tối đa 100 phiên, dùng lại trong 10 giây. Nếu danh sách phiên broker không đầy đủ, Agent thiếu bằng chứng có thể hiện `UNKNOWN`; trang chi tiết tra trực tiếp theo Agent ID.

```json
{
  "success": true,
  "data": {
    "items": [{
      "id": "ee1cdd61-d7f8-453a-aa43-78441d49c9d9",
      "server_id": "1a7e2620-b82f-4dd7-9c8c-890657c0e69a",
      "serverName": "AWS EC2", "architecture": "amd64", "version": "0.2.1",
      "status": "ACTIVE", "poll_interval": 360,
      "installed_at": "2026-12-08T00:00:00.000Z", "revoked_at": null,
      "last_seen_at": "2026-12-08T01:00:00.000Z",
      "connectionStatus": "ONLINE", "connectionSource": "REDIS",
      "configuredTransport": "MQTT", "observedTransport": "REDIS",
      "lastContactAt": "2026-12-08T01:00:00.000Z", "connectionUpdatedAt": "2026-12-08T01:00:00.000Z",
      "connectionCheckedAt": "2026-12-08T01:00:05.000Z", "canRefresh": true,
      "minimumVersion": "0.2.1", "latestVersion": "0.2.1", "compatible": true, "updateAvailable": false,
      "releaseNotesUrl": "https://github.com/huuha2k4/vps_hub/releases/tag/v0.2.1",
      "updateCommand": "curl -fsSL https://vps.huuha.tech/install.sh -o /tmp/vpshub-install.sh && sudo sh /tmp/vpshub-install.sh --update",
      "uninstallCommand": "curl -fsSL https://vps.huuha.tech/install.sh -o /tmp/vpshub-install.sh && sudo sh /tmp/vpshub-install.sh --uninstall"
    }],
    "page": 1, "limit": 20, "total": 1
  }
}
```

`GET /api/agent/version` là metadata toàn cục và không cần đăng nhập. Dữ liệu cho người dùng một Agent cụ thể lấy qua `GET /api/servers/:id/agent` hoặc `GET /api/agents`. Backend so sánh SemVer gồm prerelease và bỏ qua build metadata khi xếp thứ tự. Update chỉ được gợi ý khi phiên bản được cấu hình đã publish, có đủ hai binary và GitHub xác nhận checksum trùng manifest có chữ ký Ed25519 hợp lệ. Nếu chưa xác minh được thì `latestVersion` và `releaseNotesUrl` là `null`, `updateAvailable` là `false`. `compatible=null` nghĩa là version đang chạy không phân tích được.

```json
{
  "success": true,
  "data": {
    "latestVersion": "0.2.1",
    "releaseNotesUrl": "https://github.com/huuha2k4/vps_hub/releases/tag/v0.2.1",
    "minimumVersion": "0.2.1",
    "protocolVersion": 1,
    "automaticUpdates": false
  }
}
```

Render modal cập nhật với phiên bản đang chạy, phiên bản đã xác minh và link release notes khi có. Copy nguyên `updateCommand` từ API để người dùng tự chạy qua SSH. Modal gỡ cài đặt copy `uninstallCommand` và giải thích lệnh sẽ thu hồi Agent, giữ lịch sử máy chủ. Poll có thời hạn sau thao tác của người dùng khi cần xác nhận. `POST /api/servers/:id/agent/revoke` chỉ thu hồi credential từ Backend, không xóa file hoặc systemd unit trên VPS. Không có API thực thi update hoặc lệnh shell từ xa.

## API mở rộng và trạng thái

| API | Thay đổi |
| --- | --- |
| `GET /api/servers`, `GET /api/servers/:id` | Giữ trường legacy, bổ sung các trường `Connection`. |
| `GET /api/servers/:id/agent` | `null` nếu chưa có Agent. Bổ sung `Connection`, `VersionStatus`, và `architecture` cho Agent đã cài. `serverName` chỉ có trong API danh sách. |
| `GET /api/servers/:id/tasks` | Thêm `action` và `status` cùng với `page`, `limit`. Task cũ không còn payload có thể có `result: null`. |
| `GET /api/servers/:id/tasks/:taskId` | Thêm `queueExpiresAt`. Task chờ đã hết hạn hiển thị `TIMEOUT` với `TASK_QUEUE_EXPIRED`. |
| `POST /api/servers/:id/refresh` | Giữ request `{ "action": "GET_METRICS" }` và HTTP `202`. Cùng action đang chờ/chạy trả lại task ID hiện có. |
| `POST /api/agent/heartbeat` | Agent v0.3.0 có thể gửi `{ "version": "0.3.0", "startup": true }` một lần lúc boot. Credential Agent là bắt buộc. Backend xếp một task `SYSTEM_INFO` theo cùng quy tắc chống trùng. |

| `connectionStatus` | Giao diện |
| --- | --- |
| `ONLINE` | Có bằng chứng broker hoặc liên hệ còn mới. Cho phép refresh thủ công nếu `canRefresh`. |
| `OFFLINE` | Bằng chứng đã hết hạn hoặc broker xác nhận không có kết nối và không có bằng chứng fallback còn mới. Dùng snapshot, tắt refresh. |
| `PENDING` | Chưa đăng ký Agent. Hiển thị hướng dẫn cài. |
| `DISABLED` | VPS bị vô hiệu hóa hoặc Agent đã bị thu hồi. Dùng lịch sử và snapshot. |
| `UNKNOWN` | Thiếu bằng chứng hoặc nguồn quan sát tạm thời không truy cập được. Hiển thị chưa xác định. Chỉ cho thử refresh thủ công khi `canRefresh`. |

`configuredTransport` là cấu hình, còn `observedTransport` là bằng chứng mới. Chỉ hiển thị “MQTT đang kết nối” khi `connectionSource=MQTT`, `connectionStatus=ONLINE` và `observedTransport=MQTT`. Redis và PostgreSQL là các lần liên hệ HTTPS được ghi nhận, không phải phiên socket. `lastContactAt` là lần Backend biết Agent liên hệ. `connectionUpdatedAt` mang mốc bằng chứng nếu có, còn `connectionCheckedAt` là lúc API đánh giá. Dùng `connectionStatus` cho UI mới để giữ tương thích với trường `status` cũ.

Tắt nút refresh trong lúc request hoặc khi `canRefresh=false`. Nếu `202` trả ID đã có, theo dõi cùng task. Thời gian chờ hàng đợi là 10 phút tính từ `created_at`. Lease của task đã claim dùng thời hạn riêng; task chờ hoặc lượt retry đã quá hạn không được cấp lease mới. Nếu UI dừng theo dõi, task trên Backend vẫn tồn tại. Khi task thành công, invalidate query snapshot và metrics liên quan. Giữ nút refresh thủ công sau lỗi tạm thời và không tự tạo task mới khi mở trang.

| HTTP | Mã | Xử lý |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR`, `INVALID_AUDIT_RANGE` | Sửa request, không retry tự động. |
| `401` | `UNAUTHORIZED`, `INVALID_ACCESS_TOKEN` | Luồng đăng nhập hiện tại. |
| `404` | `SERVER_NOT_FOUND`, `TASK_NOT_FOUND` | Ẩn dữ liệu ngoài quyền hoặc đã mất tham chiếu. |
| `409` | `AGENT_OFFLINE`, `AGENT_UNAVAILABLE` | Tắt refresh và dùng snapshot. |
| Task `TIMEOUT` | `TASK_QUEUE_EXPIRED`, `TASK_TIMEOUT` | Dùng snapshot cũ và cho người dùng thử lại khi Agent sẵn sàng. |
| `503` | `AGENT_TRANSPORT_DEGRADED` | Agent xử lý fallback/retry. Hoạt động poll claim của Agent độc lập với UI. |

## Kiểu TypeScript đề xuất

```ts
type Page<T> = { items: T[]; page: number; limit: number; total: number };
type Action = 'SYSTEM_INFO' | 'GET_METRICS' | 'LIST_PROCESSES' | 'LIST_PORTS' | 'DETECT_SOFTWARE';
type ConnectionStatus = 'ONLINE' | 'OFFLINE' | 'PENDING' | 'DISABLED' | 'UNKNOWN';
type Transport = 'MQTT' | 'REDIS' | 'POSTGRES';
type Connection = {
  connectionStatus: ConnectionStatus;
  connectionSource: Transport | 'REGISTRY' | 'NONE';
  configuredTransport: Transport | 'AUTO';
  observedTransport: Transport | null;
  lastContactAt: string | null;
  connectionUpdatedAt: string | null;
  connectionCheckedAt: string;
  canRefresh: boolean;
};
type VersionStatus = {
  latestVersion: string | null; minimumVersion: string;
  compatible: boolean | null; updateAvailable: boolean; releaseNotesUrl: string | null;
  updateCommand: string; uninstallCommand: string;
};
type AgentRow = Connection & VersionStatus & {
  id: string; server_id: string; serverName: string; version: string; architecture: string | null;
  status: 'ACTIVE' | 'REVOKED' | 'DISABLED'; poll_interval: number;
  installed_at: string; revoked_at: string | null; last_seen_at: string | null;
};
type AuditStatus = 'SUCCESS' | 'FAILED' | 'DENIED';
type AuditRow = {
  id: string; serverId: string | null; serverName: string | null; taskId: string | null;
  actorType: 'USER' | 'AGENT' | 'SYSTEM'; action: string; resourceType: string | null;
  status: AuditStatus; createdAt: string;
};
type SystemInfo = {
  hostname: string | null; osName: string | null; osVersion: string | null; kernel: string | null;
  architecture: string; cpuModel: string | null; cpuCores: number;
  totalRamBytes: number | null; totalDiskBytes: number | null; uptimeSeconds: number;
  ipAddress: string | null; interfaces: { name: string; addresses: string[] }[];
  publicIpv4?: string | null; publicIpv6?: string | null; privateIpv4?: string | null; privateIpv6?: string | null;
  swapTotalBytes?: number | null; timezone?: string | null; bootedAt?: string | null;
  detectedProvider?: string | null; region?: string | null; agentVersion?: string; collectedAt?: string;
};
type Metrics = Record<
  'cpuUsage' | 'load1m' | 'load5m' | 'load15m' | 'ramUsedBytes' | 'ramTotalBytes' |
  'swapUsedBytes' | 'swapTotalBytes' | 'diskUsedBytes' | 'diskTotalBytes' | 'networkRxBytes' |
  'networkTxBytes' | 'networkRxSpeed' | 'networkTxSpeed' | 'uptimeSeconds' | 'processCount', number
> & { collectedAt?: string };
type Results = {
  SYSTEM_INFO: SystemInfo;
  GET_METRICS: Metrics;
  LIST_PROCESSES: { processes: { pid: number; name: string; user: string; cpuUsage: number; ramBytes: number; status: string }[]; truncated: boolean; collectedAt?: string };
  LIST_PORTS: { ports: { port: number; protocol: 'tcp' | 'udp'; address: string; pid: number | null; processName: string | null }[]; truncated: boolean; collectedAt?: string };
  DETECT_SOFTWARE: { software: { name: string; available: boolean; version: string | null }[]; collectedAt?: string };
};
type Snapshot<T> = {
  taskId: string; status: 'SUCCESS'; collectedAt: string | null; receivedAt: string | null;
  stale: boolean; staleAfterSeconds: number;
  collectedAtSource: 'AGENT' | 'TASK_STARTED' | 'BACKEND_RECEIVED' | null;
  result: T;
};
type Snapshots = { [K in Action]: Snapshot<Results[K]> | null };
```

Agent v0.2.1 tiếp tục gửi schema cũ. Các trường mở rộng trong `SystemInfo` có thể vắng mặt với phiên bản này. `ipAddress` là trường legacy của Agent, còn các trường `publicIpv4` và `publicIpv6` là dữ liệu đã phân loại của v0.3.0. `null` là chưa biết hoặc không có giá trị. Trên AWS, IMDSv2 chỉ đọc public/private IPv4 và region. AWS có thể gán IPv6 dạng global unicast cho mạng private, nên IPv6 hiện diện trong `interfaces` nhưng `publicIpv6` sẽ để trống nếu thiếu nguồn xác nhận. Cài lại Agent chỉ để hiện thêm trường là không cần thiết.
