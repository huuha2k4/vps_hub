# Agent API

Mọi route nằm dưới `/api/agent`. Response bọc trong `{success:true,data:...}` hoặc `{success:false,error:{code,message}}`. Trừ đăng ký và version, dùng `Authorization: Bearer <agentCredential>`. Credential Agent được cấp khi đăng ký và được lưu dưới dạng hash ở Backend.

Agent 0.2.0 gọi `POST /api/agent/mqtt-credentials` sau khi có danh tính HTTPS. Thành công HTTP 200 với `brokerUrl`, `clientId`, `username`, `password`, `topic`, `keepaliveSeconds`, `reconcileSeconds` và `fallbackSeconds`, kèm `Cache-Control: no-store`. Mỗi lần gọi thành công xoay mật khẩu broker. MQTT chưa bật trả 404 `MQTT_DISABLED`, broker quản trị gián đoạn trả 503 `MQTT_BROKER_UNAVAILABLE`, credential Agent không còn hợp lệ trả 401.

Agent 0.2.1 gửi thêm `version` khi xin credential MQTT. Profile Cloud single-owner yêu cầu từ 0.2.1, trả trường `wakeMinIntervalSeconds` để gộp wake và trả 404 `MQTT_AGENT_UPGRADE_REQUIRED` để Agent cũ tiếp tục polling.

Khi cần claim hoặc reconcile trong chế độ MQTT, Agent gửi `{"version":"0.2.0","mode":"claim"}` vào `POST /api/agent/tasks/poll`. Backend xác thực quyền ở PostgreSQL và giữ cấu trúc task/lease như poll cũ. Request chỉ có `version` vẫn theo đường polling Phase 2.1. Result tiếp tục dùng endpoint và lease token hiện tại. Xem [MQTT Security](MQTT_SECURITY.md).

| Route | Request | Thành công |
| --- | --- | --- |
| POST `/register` | `{registrationToken,version}` | 201 `{agentId,serverId,credential,pollIntervalSeconds}` |
| POST `/heartbeat` | Body trống hoặc `{version}` | 200 `{ok:true}` |
| POST `/tasks/poll` | Body trống hoặc `{version}` | 200 `{task,pollIntervalSeconds,nextPollAfterSeconds,mode}` |
| POST `/tasks/:id/result` | `{leaseToken,status,result? ,errorCode?}` | 200 `{ok:true}` |
| POST `/revoke` | Body trống | 200 `{ok:true}` |
| GET `/version` | Không có body | 200 `{latestVersion,minimumVersion,releaseNotesUrl,protocolVersion:1,automaticUpdates:false}` |

Token đăng ký hết hạn sau 15 phút và tiêu thụ một lần trong transaction. Poll trả `task:null` khi rảnh. Task có `id,action,payload,timeoutSeconds,leaseToken,leaseExpiresAt`. Payload cho cả năm action là `{}`. Các deadline dùng ISO 8601. Version là semver dạng đơn giản và được cập nhật qua poll hoặc heartbeat.

Agent mới ưu tiên `nextPollAfterSeconds`; trường `pollIntervalSeconds` vẫn có giá trị tối thiểu 5 để Agent Phase 2 đọc được. Mode Redis gồm `IDLE` (mặc định 240 giây), `ACTIVE` (5 giây sau yêu cầu tác vụ), và `BUSY` (5 giây sau claim, 2 giây khi có lease khác đang chạy). Agent thực thi tuần tự. `BACKOFF` là trạng thái cục bộ của Agent khi gặp lỗi. Poll/heartbeat có thể trả HTTP 503 với `AGENT_TRANSPORT_DEGRADED` và `Retry-After: 360` nếu Redis đang lỗi. [Cấu hình Redis](REDIS_CONFIGURATION.md)

`status=SUCCESS` yêu cầu `result` đúng schema. `FAILED` và `TIMEOUT` yêu cầu `errorCode`. Các giá trị là `COLLECTION_FAILED`, `UNSUPPORTED_ACTION`, `INVALID_PAYLOAD`, `TASK_TIMEOUT`, `RESULT_TOO_LARGE`. `TASK_TIMEOUT` đi cùng `TIMEOUT`. Giới hạn JSON HTTP là 16 KiB và riêng `result` là 12 KiB.

| Action | Trường trong result |
| --- | --- |
| `SYSTEM_INFO` | `hostname,osName,osVersion,kernel,architecture,cpuModel,cpuCores,totalRamBytes,totalDiskBytes,uptimeSeconds,ipAddress,interfaces`. Interface có `name` và `addresses[]`. `ipAddress` có thể null. |
| `GET_METRICS` | `cpuUsage,load1m,load5m,load15m,ramUsedBytes,ramTotalBytes,swapUsedBytes,swapTotalBytes,diskUsedBytes,diskTotalBytes,networkRxBytes,networkTxBytes,networkRxSpeed,networkTxSpeed,uptimeSeconds,processCount`. Tốc độ tính bằng byte/giây. |
| `LIST_PROCESSES` | `{processes:[{pid,name,user,cpuUsage,ramBytes,status}],truncated}` |
| `LIST_PORTS` | `{ports:[{port,protocol,address,pid,processName}],truncated}`. PID và tên có thể null. |
| `DETECT_SOFTWARE` | `{software:[{name,available,version}]}`. Version có thể null. |

Lỗi thường gặp gồm 400 `VALIDATION_ERROR` hoặc `INVALID_TASK_RESULT`, 401 `INVALID_REGISTRATION_TOKEN` hoặc `INVALID_AGENT_CREDENTIAL`, 409 `INVALID_TASK_LEASE`, 413 `PAYLOAD_TOO_LARGE` và 429 `RATE_LIMITED`. Task chỉ cấp cho đúng Agent đã đăng ký và đúng VPS. Gửi lại kết quả giống hệt cho lease đã hoàn tất không ghi thêm dữ liệu.
