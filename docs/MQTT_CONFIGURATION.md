# VPSHub MQTT — cấu hình Phase 2.2

## Chọn broker

| Broker | Quota, API và phân quyền | Mức độ phù hợp |
| --- | --- | --- |
| EMQX Cloud Serverless | TLS với SNI, 1.000 kết nối đồng thời, 1 triệu session-minute, 1 GB traffic và 1 triệu rule action miễn phí mỗi tháng. Có REST publish. | Polling theo mặc định. Profile single-owner là opt-in cho deployment chỉ dùng wake với giới hạn ACL đã ghi nhận. |
| EMQX Cloud Dedicated Flex | TLS, REST publish, quản lý client, credential và ACL qua deployment API. Số kết nối/TPS theo cấu hình trả phí; trial 14 ngày và 100 GB traffic theo tài liệu. | Lựa chọn managed phù hợp để kiểm chứng trên staging. Xác nhận ba endpoint kiểm tra policy, API key role và cấu hình authenticator trước khi bật. |
| EMQX tự host | TLS MQTT và API quản trị HTTPS. Số phiên, bản tin, traffic phụ thuộc cấu hình máy. Từ 5.9 dùng BSL; điều kiện một node và cluster khác nhau. | Lựa chọn kiểm thử và vận hành nếu đã có host bảo trì. Dùng nhánh còn được hỗ trợ. Bản Open Source 5.8 đã EOL từ 28/02/2026, chỉ dùng đối chiếu fixture. |
| HiveMQ Cloud | Serverless đã đóng đăng ký mới và công bố EOL 31/12/2026. Starter có TLS, credential, role và REST quản trị. Trial 15 ngày, 10.000 kết nối, 1 MB/s, giá công bố từ $0,34/giờ cộng $0,80/triệu message. | Cần adapter API riêng và xác nhận hỗ trợ REST publish trên gói chọn. |
| Eclipse Mosquitto tự host | TLS và Dynamic Security hỗ trợ client/role/ACL. Quota phụ thuộc tài nguyên host. API quản trị Dynamic Security dùng MQTT. | Muốn dùng từ request Vercel cần thêm HTTPS bridge tự quản để publish và provision. |

[EMQX Serverless REST API](https://docs.emqx.com/en/cloud/latest/api/serverless.html) · [EMQX Dedicated REST API](https://docs.emqx.com/en/cloud/latest/api/dedicated.html) · [EMQX quota](https://docs.emqx.com/en/cloud/latest/create/restriction.html) · [Bảng giá EMQX](https://docs.emqx.com/en/cloud/latest/price/pricing.html) · [EMQX 5.8 EOL](https://www.emqx.com/en/news/a-notice-on-the-emqx-5-8-open-source-version) · [Điều kiện giấy phép EMQX](https://www.emqx.com/en/content/license-faq) · [HiveMQ Serverless EOL](https://docs.hivemq.com/hivemq-cloud/serverless-end-of-life.html) · [HiveMQ REST](https://docs.hivemq.com/hivemq-cloud/rest-api.html) · [Bảng giá HiveMQ](https://www.hivemq.com/pricing/?tab=fully-managed) · [Mosquitto Dynamic Security](https://mosquitto.org/documentation/dynamic-security/)

## Cấu hình broker và Backend

Khi hostname broker hoặc API là `*.emqxsl.com`, Backend chọn polling trừ khi bật `MQTT_SERVERLESS_SINGLE_OWNER=true`. Chế độ `mqtt` cũng dùng được với EMQX tự host vượt qua kiểm tra policy. [Cấu hình single-owner](MQTT_SINGLE_OWNER.md) · [Báo cáo giới hạn Free](MQTT_SERVERLESS_AUDIT.md)

Dùng một broker hoặc deployment riêng cho mỗi môi trường. Mở MQTT TLS cho Agent dùng outbound, thường qua TCP 8883. Dùng HTTPS cho EMQX Management API và giới hạn ingress cho Backend hoặc cổng HTTPS trung gian đã xác thực. Backend kiểm tra cấu hình broker khi cấp credential.

- Bật global Password-Based Authentication, Built-in Database, User ID Type **Client ID**. Tắt listener authenticator thay thế, anonymous access và các listener không sử dụng.
- Chỉ bật authorization source Built-in Database. Đặt `no_match=deny`, tắt authorization cache. Dùng `deny_action=ignore` để lỗi ACL trả về mã từ chối thay vì ngắt mọi lần thử.
- Dùng API key riêng cho VPSHub có quyền quản lý credential, client ACL, session, đọc các cài đặt trên và publish. API `/api/v5` phải được gọi qua HTTPS. [EMQX REST API và role](https://docs.emqx.com/en/emqx/latest/admin/api.html) · [Built-in ACL](https://docs.emqx.com/en/emqx/latest/guides/access-control/authz/mnesia.html)

| Biến Backend | Giá trị hoặc mặc định |
| --- | --- |
| `AGENT_TRANSPORT` | `mqtt` để bật. `redis`, `postgres` hoặc `auto` cho cấu hình tương thích Phase 2.1. |
| `MQTT_BROKER_URL` | `tls://mqtt.example.com:8883`, hostname trùng chứng chỉ TLS. |
| `MQTT_API_BASE_URL` | `https://broker-admin.example.com/api/v5` |
| `MQTT_API_KEY`, `MQTT_API_SECRET` | Secret riêng của Backend |
| `MQTT_TOPIC_PREFIX` | `vpshub/v1/local`, thay `local` bằng môi trường. |
| `MQTT_KEEPALIVE_SECONDS` | `60`, phạm vi 15–300 |
| `MQTT_SERVERLESS_SINGLE_OWNER` | `false` mặc định. Dùng `true` với EMQX Serverless riêng cho wake và Agent 0.2.1 trở lên. |
| `MQTT_RECONCILE_SECONDS` | `1800`, phạm vi 300–86.400 ngoài test |
| `MQTT_FALLBACK_SECONDS` | `120` trước lần thử fallback đầu tiên, phạm vi 60–1.800 ngoài test |
| `REDIS_REST_URL`, `REDIS_REST_TOKEN` | Cấu hình Redis dùng chung cho rate limit và polling dự phòng. Bắt buộc theo profile Backend production hiện tại. |

- **Node standalone.** Đặt biến trong `backend/.env` rồi chạy `npm run dev` trong `backend/` hoặc `npm run build` và `npm start`. Backend 3002, Swagger ở `/api/docs`. Agent cần HTTPS trước Backend.
- **Docker Compose.** Dùng `docker compose --env-file backend/.env -f compose.yaml -f scripts/compose.mqtt.yaml up --build`. File override truyền các biến MQTT vào Backend. Dùng broker HTTPS có thể truy cập từ container Backend và MQTT TLS có thể truy cập từ Agent. PostgreSQL của Compose là database local.
- **Vercel.** Đặt biến trong scope Vercel Environment Variables tương ứng. Function request dùng HTTPS REST tới broker. Agent giữ phiên MQTT ở phía VPS.
- **Agent 0.2.0.** Lệnh `run` mặc định dò MQTT qua Backend. Khởi động lại Agent đang polling sau khi bật MQTT trên Backend. `--transport redis` hoặc `--transport postgres` bỏ qua bước dò và dùng endpoint poll tương thích, còn cách Backend thực hiện poll do `AGENT_TRANSPORT` và Redis ở Backend quyết định. CA private cần được thêm vào trust store của máy chạy Agent; fixture dùng `SSL_CERT_FILE`. Thông tin cấp Agent qua HTTPS và không cần nhập tay trên từng máy.

## Kiểm thử cô lập trên Docker Desktop

Dùng PostgreSQL 17 chỉ dành cho test tại `127.0.0.1:55437`, hoặc đặt `TEST_DATABASE_URL` trỏ đến database quản trị PostgreSQL tại loopback. Suite tạo database ngẫu nhiên và replay baseline ở đó. Build Agent trước khi chạy E2E.

```powershell
docker run --rm --mount "type=bind,source=$((Resolve-Path agent).Path),target=/src" -w /src golang:1.25-bookworm sh -ec 'go test ./...; sh scripts/build.sh'
.\scripts\mqtt-test-broker.ps1 -Fixture current
Set-Location backend
$env:VPSHUB_MQTT_FIXTURE = 'current'
$env:VPSHUB_MQTT_E2E = '1'
$env:VPSHUB_AGENT_E2E = '1'
$env:VPSHUB_REDIS_E2E = '1'
$env:VPSHUB_MQTT_IDLE_SECONDS = '1800'
$env:VPSHUB_MQTT_DUAL_OUTAGE = '1'
npm test
```

Fixture EMQX hiện hành dùng các cổng loopback 59083/59883, Redis dùng 56379. Test dual outage đợi backoff 360 giây trước khi Agent dùng PostgreSQL và kiểm tra thêm khi ngắt mạng container. Nhịp reconnect broker tăng theo cấp số nhân lên đến 5 phút cộng jitter, nên broker khôi phục sau một gián đoạn dài có thể cần chờ lượt retry kế tiếp. Chỉ chạy một full suite tại một thời điểm vì kiểm thử Redis đếm lệnh ở cấp instance. TLS certificate và API key fixture chỉ dành cho test. Sau khi kết thúc, có thể dừng bằng `docker stop vpshub-mqtt-broker-current-test vpshub-mqtt-redis-test`.
