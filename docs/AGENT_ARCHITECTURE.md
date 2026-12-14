# Kiến trúc Agent Phase 2.2

Agent gọi Backend qua HTTPS outbound và có thể giữ phiên MQTT TLS với broker. PostgreSQL giữ quyền sở hữu, credential hash, tác vụ, lease, kết quả, metrics cuối và audit. Redis giữ trạng thái tạm và tín hiệu dự phòng. Backend chạy cùng mã trên Vercel, Compose và Node standalone.

Ở chế độ MQTT, Backend publish QoS 1 sau PostgreSQL commit. Agent kiểm tra queue qua HTTPS lúc khởi động, khi subscribe thành công, khi nhận wake và khi tới nhịp reconcile, mặc định 30 phút với jitter tối đa 10%. Agent xử lý tuần tự qua một worker. Phiên sạch và wake không retain giúp tránh tín hiệu cũ. Nếu wake mất, queue PostgreSQL được đọc lại khi reconnect hoặc reconcile. Fallback dùng poll Redis sau khoảng gián đoạn cấu hình và check PostgreSQL có backoff 360 giây khi Redis cũng gián đoạn. Lease đang giữ được kiểm tra dưới khóa Server, kể cả khi MQTT và polling đến đồng thời.

Backend đọc phiên MQTT qua REST ở màn hình chi tiết. Vercel Functions chỉ làm việc trong request. Xem thiết lập, đánh giá LWT và phép đo trong [MQTT Configuration](MQTT_CONFIGURATION.md), [MQTT Security](MQTT_SECURITY.md) và [MQTT Benchmark](MQTT_BENCHMARK.md).

Phiên MQTT dùng clean session và kiểm tra tuổi wake ngay ở Agent. QoS 1 giảm mất tín hiệu trong phiên đang chạy, còn reconnect và reconcile xử lý trường hợp offline hoặc Backend dừng sau commit. Thiết kế hiện tại bảo toàn task trong PostgreSQL bằng lease hiện có và chưa cần outbox. Nếu SLA tương lai yêu cầu phát lại wake nhanh bất chấp tiến trình Backend dừng, một outbox cùng transaction và worker publish có retry là lựa chọn cần phê duyệt schema riêng.

## Trước và sau

Phase 2 dùng PostgreSQL ở mọi poll. Poll rảnh xác thực bằng cách đọc Agent/Server rồi tìm task mở. Nếu đến kỳ heartbeat, transaction còn khóa Server, đọc lại Server và Agent, rồi cập nhật `agents.last_seen_at` và `servers.last_seen_at`. Cả xác thực và heartbeat đều có thể đánh thức Neon.

Poll và heartbeat kiểm tra credential qua PostgreSQL trong mỗi request. Poll rảnh có cache còn hiệu lực thực hiện thêm một lệnh Lua qua Redis REST để cập nhật presence. Backend chỉ đọc hàng đợi khi đến kỳ đối chiếu, cache miss, phiên bản đổi hoặc có tín hiệu mới. Tác vụ và kết quả được lưu trong PostgreSQL.

| Phương án | Đặc điểm |
| --- | --- |
| PostgreSQL polling | Không cần Redis và vẫn là phương án fallback của development. Mọi poll có truy vấn PostgreSQL. |
| Redis-assisted HTTP polling | Transport Phase 2.1 và kênh dự phòng MQTT. Agent chỉ kết nối Backend. Thời gian nhận việc đầu tiên phụ thuộc interval. |
| MQTT wake | Transport Phase 2.2 dùng broker liên tục. Agent giữ kết nối TLS outbound và chỉ gọi HTTPS để lấy việc, đối chiếu hoặc gửi kết quả. |

## Signal Redis, lease và lỗi

Khi PostgreSQL commit task, Backend ghi token phiên bản pending và cửa sổ hoạt động 120 giây. Poll thấy pending sẽ đi qua transaction claim hiện có. Agent xử lý tuần tự, nhận lease UUID mới cho mỗi lượt thực thi và gửi kết quả về Backend. Kết quả từ lease hết hạn hoặc của Agent khác bị từ chối. Kết quả giống hệt từ lease đã hoàn tất có thể gửi lại.

Sau khi queue rỗng, Backend chỉ xóa pending nếu phiên bản vẫn khớp snapshot trước khi kiểm tra PostgreSQL. Một enqueue xen vào với phiên bản mới được giữ lại. Khi Agent đã nhận task, pending vẫn còn cho tới poll xác nhận queue đã rỗng. PostgreSQL giữ toàn bộ task nếu lỗi ghi signal, key hết hạn, Redis bị flush hoặc Backend crash. Poll khi cache miss kiểm tra queue ngay. Nếu cache còn nhưng mất riêng signal, poll đối chiếu định kỳ sẽ phát hiện. Với cấu hình mặc định, giới hạn dự kiến khi kết nối ổn định là cửa sổ 900 giây cộng tối đa một nhịp idle 264 giây.

Khi Redis không khả dụng ở chế độ Redis, poll/heartbeat trả 503 và Retry-After 360 giây. Agent tăng backoff, có jitter và dừng retry khi nhận 401. Các lease đã cấp vẫn được hoàn tất qua PostgreSQL nếu hợp lệ. Chuyển sang PostgreSQL bằng cấu hình là thao tác vận hành rõ ràng.

## Nhịp poll và presence của Redis

- IDLE mặc định 240 giây. Agent dùng jitter dương 0–10% để phân tán tải.
- ACTIVE dùng 5 giây trong cửa sổ hoạt động khi người dùng vừa xếp task. BUSY trả 2 giây nếu đã tồn tại lease chạy và 5 giây sau khi cấp một task. Executor vẫn tuần tự.
- BACKOFF dùng 5 giây, tăng gấp đôi đến 600 giây và tôn trọng Retry-After. Hết cửa sổ hoạt động và queue rỗng thì Agent tự quay về idle.
- Presence mặc định hiệu lực 750 giây. Nếu quá thời gian này và Redis còn snapshot, API hiển thị OFFLINE. Nếu thiếu snapshot hoặc Redis lỗi, API bổ sung UNKNOWN. Status cũ giữ enum tương thích. Nhánh PostgreSQL giữ heartbeat cũ.

Agent thu thập SYSTEM_INFO khi nhận task ban đầu sau đăng ký và chỉ thu metrics khi nhận GET_METRICS. PostgreSQL lưu snapshot metrics cuối và timestamp. Mở Dashboard chỉ đọc snapshot. Frontend có thể yêu cầu refresh qua API khi dữ liệu ở màn hình chi tiết đã cũ. [Bàn giao frontend](FRONTEND_HANDOFF_PHASE2.md)

## Xóa vĩnh viễn máy chủ

`DELETE /api/servers/:id/permanent` khóa máy chủ và kiểm tra chủ sở hữu trước khi xóa bản ghi Agent, token đăng ký, metrics và tác vụ trong cùng transaction. Xóa lặp lại trả 404. Lịch sử audit vẫn truy vấn được theo ID máy chủ cũ. API `DELETE /api/servers/:id` tiếp tục dùng để vô hiệu hóa.

Transaction xóa ghi công việc dọn Redis, MQTT và R2 vào JSON của sự kiện `SERVER_DELETED`. Mỗi dịch vụ có lịch thử lại riêng với backoff từ 15 giây đến 15 phút. Khóa advisory trong PostgreSQL giới hạn một máy chủ đang được dọn mỗi schema. Khi tiến trình bị dừng, khóa được giải phóng và công việc chưa xác nhận vẫn còn trong database. Các yêu cầu cũ còn `mqttPending` tiếp tục được đọc. Luồng này dùng schema hiện tại. Những yêu cầu dọn Redis hoặc R2 đã mất trước khi áp dụng bản sửa cần được đối chiếu riêng.

Backend VPS/Docker xử lý công việc đến hạn khi khởi động và mỗi 30 giây. Vercel dùng endpoint cron bảo vệ bằng `CRON_SECRET`. [Cấu hình Vercel](DEPLOY_VERCEL.md)

Khi dựng lại cache Agent, phát tín hiệu Redis hoặc ghi cache kết quả tệp, Backend giữ khóa dòng máy chủ dùng chung với thao tác xóa. Poll và heartbeat có cache hợp lệ vẫn xác thực qua PostgreSQL và dùng đường đọc cache hiện có. Redis xóa cache theo máy chủ và để lại marker thu hồi 5 phút cho các lệnh đã gửi tới Redis trước khi kết nối bị timeout.

R2 hủy multipart, xóa theo từng trang trong prefix VPS và kiểm tra prefix trống. Công việc còn chờ lượt quét xác minh sau 36 phút để xử lý PUT đã được cấp URL trước khi xóa. Backend giữ khóa máy chủ khi cấp URL ghi hoặc hoàn tất multipart. Lượt quét cuối chừa thời gian cho URL ghi tối đa 20 phút và thời gian truyền. Một PUT đã bắt đầu có thể kéo dài hơn khoảng chờ này. Bucket lifecycle tiếp tục là lớp dự phòng cho trường hợp đó.
