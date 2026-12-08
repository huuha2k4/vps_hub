# Server API

Base là `/api/servers`. Gửi JWT của người dùng như Phase 1. Tất cả endpoint theo ID kiểm tra quyền sở hữu, bao gồm khi biết ID task. Server khác tài khoản trả 404. Body JSON từ chối trường ngoài schema.

| Route | Request | Response `data` |
| --- | --- | --- |
| POST `/` | `{name,description?,provider?}` | 201 `{server,enrollment}` |
| GET `/` | `?page=1&limit=20` | 200 `{items,page,limit,total}` |
| GET `/:id` | | 200 server |
| PATCH `/:id` | Ít nhất một trường `name,description,provider` | 200 server |
| DELETE `/:id` | | 200 `{ok:true}` |
| POST `/:id/registration-token` | | 201 enrollment |
| GET `/:id/agent` | | 200 Agent gần nhất hoặc null |
| POST `/:id/agent/revoke` | | 200 `{ok:true}` |
| GET `/:id/metrics` | | 200 bản metrics mới nhất hoặc null |
| POST `/:id/refresh` | `{action}` | 202 task. Có thể trả task cùng action đang chờ hoặc đang chạy |
| GET `/:id/tasks` | `?page=1&limit=20` | 200 `{items,page,limit,total}` |
| GET `/:id/tasks/:taskId` | | 200 task |

`name` dài 1–255, `description` tối đa 4096 và `provider` tối đa 100 ký tự sau khi trim. `page` từ 1–10.000 và `limit` từ 1–100. ID dùng UUID. Response dùng envelope chung của VPSHub.

- **Server.** `id,user_id,name,description,provider,public_ip,hostname,os_name,os_version,architecture,kernel_version,cpu_model,cpu_cores,total_ram_bytes,status,last_seen_at,created_at,updated_at`. `total_ram_bytes` là chuỗi số hoặc null.
- **Enrollment.** `registrationToken,expiresAt,installCommand`. Token chỉ xuất hiện khi cấp. `installCommand` luôn trả về lệnh one-command hoàn chỉnh (mặc định `curl -fsSL https://vps.huuha.tech/install.sh -o /tmp/vpshub-install.sh && sudo sh /tmp/vpshub-install.sh`, có thể đổi URL qua `AGENT_INSTALL_SCRIPT_URL`). Lệnh không chứa token.
- **Agent.** `id,server_id,version,status,poll_interval,last_seen_at,installed_at,revoked_at`. `poll_interval` tính theo giây. Dùng `last_seen_at` để phân biệt Agent đã cấp quyền với Agent đang có kết nối.
- **Metrics.** `server_id,cpu_usage,load_1m,load_5m,load_15m,ram_used_bytes,ram_total_bytes,swap_used_bytes,swap_total_bytes,disk_used_bytes,disk_total_bytes,network_rx_bytes,network_tx_bytes,network_rx_speed,network_tx_speed,uptime_seconds,process_count,extra_metrics,collected_at`. Các field byte, speed và uptime dạng chuỗi thập phân. `GET` chỉ đọc dữ liệu đã lưu.
- **Task.** `id,server_id,agent_id,requested_by,action,payload,result,status,priority,error_message,exit_code,idempotency_key,attempt_count,max_attempts,timeout_seconds,lease_expires_at,created_at,started_at,completed_at,updated_at`. Tên action và schema result trong [Agent API](AGENT_API.md). Lease token và Agent credential chỉ dùng nội bộ.

Trạng thái VPS gồm `PENDING`, `ONLINE`, `OFFLINE`, `DISABLED`. API hiển thị `OFFLINE` nếu heartbeat quá 15 phút. Trạng thái Agent gồm `ACTIVE`, `DISABLED`, `REVOKED`. Task có `PENDING`, `RUNNING`, `SUCCESS`, `FAILED`, `TIMEOUT`, `CANCELLED`, `UNKNOWN`. Phase 2 không tạo task điều khiển hệ thống.

Phase 2.1 bổ sung `connectionStatus` cho server và Agent. Field này phản ánh Redis presence khi bật transport Redis và có thể trả `UNKNOWN`. Quy tắc heartbeat 15 phút vẫn áp dụng cho đường PostgreSQL. Metrics bổ sung `collectedAt` cùng giá trị `collected_at`.

`DELETE` vô hiệu hóa VPS và thu hồi credential. Lịch sử task, metrics cuối cùng và audit được giữ. Thu hồi Agent cũng vô hiệu hóa token đăng ký chưa dùng và chuyển task đang mở sang `CANCELLED`. Có thể cấp mã mới sau khi thu hồi Agent trên VPS chưa bị vô hiệu hóa.

Lỗi còn lại gồm 400 `VALIDATION_ERROR`, 401 `UNAUTHORIZED` hoặc `INVALID_ACCESS_TOKEN`, 404 `SERVER_NOT_FOUND` hoặc `TASK_NOT_FOUND`, 409 `SERVER_DISABLED`, `AGENT_ALREADY_REGISTERED` hoặc `AGENT_UNAVAILABLE`.
# Phase 2.3

Xem [hợp đồng Monitoring và Agent](FRONTEND_HANDOFF_PHASE2_3.md) cho snapshot, phiên bản, trạng thái kết nối, API audit log và giới hạn thời gian task.
