# Triển khai và nghiệm thu xóa vĩnh viễn VPS

Kết quả bàn giao **CONDITIONAL PASS**. PostgreSQL, Redis và EMQX cục bộ, fixture S3, restart Backend, handler Vercel chạy cục bộ và Frontend đã được kiểm chứng. Hai bài tích hợp **EMQX Cloud single-owner** và **Upstash REST fallback** chờ môi trường kiểm thử được xác nhận tách biệt production.

## Trước khi triển khai

- [ ] Triển khai Backend có cơ chế retry trước khi mở luồng xóa trên Frontend. Dùng schema hiện tại. Rà cấu hình PostgreSQL/schema, Redis và namespace, broker MQTT, endpoint và bucket R2 theo từng môi trường. Giữ đúng đích lưu trữ của các yêu cầu đang chờ khi thay cấu hình hoặc rollback.
- [ ] **VPS/Docker** dùng Backend chạy thường trực để xử lý công việc đến hạn lúc khởi động và mỗi 30 giây. Kiểm tra tiến trình tự khởi động lại và tiếp tục đọc hàng chờ từ PostgreSQL.
- [ ] **Vercel** đặt `CRON_SECRET` trong Environment Variables của **project Backend**, ở scope **Production**, trước deployment. Dùng chuỗi ngẫu nhiên ít nhất 16 ký tự hợp lệ trong HTTP header, lưu trong kho bí mật và giữ giá trị ngoài repo, URL, log và Frontend. Vercel gửi `Authorization: Bearer <CRON_SECRET>` tới `GET /api/internal/server-cleanup`. Endpoint trả `404` nếu thiếu biến và `401` nếu biến đã được đặt nhưng header sai hoặc thiếu. Thay đổi secret cần deployment mới để có hiệu lực. Lịch mặc định chạy hằng ngày trong khung 03:00 UTC. Preview dùng secret riêng và gọi endpoint thủ công trên môi trường tách biệt. [Quản lý Vercel Cron](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) · [Giới hạn lịch Cron](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)
- [ ] **R2** trong **Settings → Object Lifecycle Rules** của bucket staging riêng tư, xác nhận rule đang bật, với prefix chính xác `vpshub-transfers/`. Rule cần hết hạn object staging và hủy multipart upload chưa hoàn tất. Mốc tham khảo là **1 ngày** cho mỗi hành động, sau khi đối chiếu với thời gian giữ tệp được phê duyệt. Kiểm tra phạm vi và tác động lên object hiện có trước khi áp dụng. Giữ các rule khác của bucket và tránh rule hết hạn trên toàn bucket. Lifecycle là lớp dự phòng cho PUT bắt đầu trước khi URL hết hạn và hoàn tất sau lượt quét xác minh của Backend. [Cloudflare R2 Object Lifecycles](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)
- [ ] **Audit** kiểm tra mọi lịch retention hoặc archive do vận hành quản lý trước khi bật. Giữ bản ghi `SERVER_DELETED` trong bảng audit đang được Backend đọc nếu còn khóa JSON `cleanup`, `cleanupNextAt` hoặc `mqttPending = true`. Áp dụng điều kiện bảo vệ ngay trong thao tác xóa hoặc di chuyển khỏi bảng, kể cả với công việc chưa tới hạn hoặc đang chờ lượt quét R2 sau 36 phút.

## Bảo toàn audit

Repo hiện dùng API audit chỉ đọc và chưa có job retention hay lệnh xóa audit. Các khóa ngoại tới máy chủ, task và user dùng `ON DELETE SET NULL`. Backend cập nhật `details` của bản ghi `SERVER_DELETED` sau mỗi lượt xử lý. Khi công việc cuối cùng hoàn tất, Backend bỏ trường hàng chờ và giữ bản ghi audit.

Điều kiện dưới đây xác định các bản ghi cần bảo vệ. Nếu vận hành có retention bên ngoài repo, chỉ xét các bản ghi **nằm ngoài** điều kiện này theo chính sách lưu giữ đã phê duyệt. Giữ điều kiện bảo vệ trong cùng câu lệnh retention để trạng thái công việc được kiểm tra tại thời điểm xử lý.

```sql
action = 'SERVER_DELETED'
AND (
  details ? 'cleanup'
  OR details ? 'cleanupNextAt'
  OR COALESCE(details->'mqttPending' = 'true'::jsonb, false)
)
```

## Checklist sau deploy

- [ ] Trên staging tách biệt, kiểm tra health và đăng nhập. Với Vercel, xác nhận endpoint cron từ chối request thiếu header và trả `200` khi dùng secret hợp lệ. Trên deployment production đã được phê duyệt, xác nhận job hiện đúng path/lịch trong bảng Cron Jobs và lượt gọi định kỳ đầu tiên trả `2xx`. `processed: 0` có thể là kết quả đúng khi chưa có công việc đến hạn.
- [ ] Dùng duy nhất VPS fixture để thử xóa. Xác nhận máy chủ biến khỏi danh sách và Dashboard, credential và enrollment token cũ nhận `401`, máy chủ khác vẫn hoạt động và không còn bản ghi phụ thuộc trong PostgreSQL.
- [ ] Trên fixture, gây lỗi Redis hoặc R2 rồi restart Backend. Xác nhận audit vẫn còn, dịch vụ khỏe hoàn tất độc lập, và công việc lỗi được thử lại sau khi phục hồi. Đối chiếu Redis cache, object và multipart chỉ theo phạm vi VPS fixture. Với R2, xác nhận lượt quét sau thời hạn cũng đã chạy.
- [ ] Khi hàng chờ đã hoàn tất, kiểm tra bản ghi `SERVER_DELETED` vẫn còn, các trường hàng chờ đã được bỏ và các hàng đang chờ khác vẫn được retention bảo vệ.
- [ ] Xác nhận R2 dashboard hiển thị đúng bucket, prefix và cả hai hành động lifecycle. Theo dõi số yêu cầu cleanup quá hạn và tuổi của yêu cầu lâu nhất. Kiểm tra cấu hình scheduler hoặc dịch vụ đích nếu hàng chờ tiếp tục tăng.
- [ ] Chỉ chạy hai bài cloud với môi trường đã xác nhận tách biệt production. Ghi nhận kết quả `VPSHUB_MQTT_SINGLE_OWNER_E2E=1` và `VPSHUB_UPSTASH_E2E=1` trong biên bản triển khai.

## Đối chiếu dữ liệu sót từ phiên bản cũ

1. Chốt mốc kích hoạt bản sửa từ lịch sử deployment. Dùng snapshot hoặc replica chỉ đọc để lập danh sách sự kiện `SERVER_DELETED` trước mốc này. Lấy ID audit, ID máy chủ, ID chủ sở hữu và thời điểm xóa, rồi đối chiếu máy chủ đã vắng trong bảng `servers`. Bản ghi cũ thiếu payload cleanup là ứng viên đối chiếu. Nếu `mqttPending` còn bật, giữ bản ghi để worker hiện tại tiếp tục xử lý MQTT.
2. Dùng mapping môi trường tại thời điểm xóa để kiểm kê dữ liệu. Với Redis, dùng `SCAN` giới hạn prefix `vpshub:file:<namespace>:<owner-id>:<server-id>:` và ghi số lượng, loại key và TTL. Chỉ đối chiếu cache Agent khi đã xác minh đúng key từ dữ liệu lịch sử được cấp quyền. Với R2, dùng `ListObjectsV2` và `ListMultipartUploads` có phân trang trên prefix chính xác `vpshub-transfers/<server-id>/`. Ghi số object, multipart upload và tuổi dữ liệu theo bucket.
3. Tách ứng viên đã xác minh khỏi các mục thiếu audit, owner hoặc mapping môi trường. Chuyển bảng kiểm kê cho chủ dữ liệu duyệt trước khi mở một tác vụ xử lý riêng. Lần đối chiếu này chỉ đọc và lập báo cáo. Không tạo lại yêu cầu cleanup, xóa object hoặc key, hủy multipart upload hay sửa audit trên production.
