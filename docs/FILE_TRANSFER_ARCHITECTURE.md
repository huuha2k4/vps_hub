# Kiến trúc truyền tệp Phase 3.3

Cloudflare R2 Standard là kênh dữ liệu giữa trình duyệt và Agent. Backend cấp URL, điều phối phiên và lưu trạng thái task. Archive Manager chạy trực tiếp trên VPS và dùng hạ tầng task hiện tại.

| Phương án | Mạng và trình duyệt | Dữ liệu, chi phí và triển khai |
| --- | --- | --- |
| HTTPS qua R2 Standard | Browser và Agent chủ động kết nối HTTPS. NAT dùng được nếu có egress. Cần xác minh AAAA và đường IPv6 của endpoint được cấp. Tải xuống bằng công cụ download của trình duyệt. JavaScript upload cần CORS đúng origin. | Multipart chia phần và lưu tiến độ theo part. Cần staging, lifecycle và giới hạn quota. Backend trên Vercel xử lý metadata. |
| WebRTC DataChannel | ICE thử kết nối trực tiếp. Khi mạng/NAT không tạo được đường trực tiếp, cần TURN. Khả năng lưu trực tiếp file lớn và hoạt động nền trên iPhone cần kiểm thử riêng. | Đường P2P giảm trung gian. Khi qua TURN, cần node relay dual-stack, ingress, băng thông và giám sát. Tăng độ phức tạp signaling, resume và backpressure. |
| HTTPS trực tiếp tới Agent | Cần cổng ingress hoặc tunnel, TLS và định tuyến đến từng VPS. NAT không có đường ingress mặc định. | Truyền streaming hiệu quả khi hai đầu kết nối được. Tăng bề mặt phục vụ HTTP của từng VPS. |
| HTTPS qua relay riêng | Browser và Agent kết nối tới một relay có thể truy cập được qua IPv4/IPv6. | Có thể stream và resume. Relay chịu băng thông, socket và thời gian sống của kết nối. Cần hạ tầng hoạt động khi dùng. Không đặt relay dữ liệu trên Backend Vercel. |

Vercel Functions có giới hạn payload 4,5 MB cho request/response thường và giới hạn thời gian thực thi. File payload dùng kênh chuyên dụng. PostgreSQL lưu task và audit. Redis lưu metadata phiên và TTL. MQTT chỉ đánh thức Agent.

## Luồng thiết kế

1. Backend xác thực JWT, kiểm tra ownership và xác định Agent đang hoạt động. Phiên gắn với user, server, Agent, thao tác, workspace, đường dẫn và hạn chót.
2. Upload dùng khóa object ngẫu nhiên do Backend tạo, URL ngắn hạn theo đúng part hoặc object. Backend đối chiếu metadata multipart trước khi hoàn tất object. Agent tải về staging, đối chiếu tổng byte và SHA-256 trước khi công bố file theo chính sách xung đột.
3. Download cho Agent đọc cây theo chính sách hiện có, stream lên object tạm. Nhiều mục dùng ZIP tạm. Khi đã xác minh, Backend cấp URL GET ngắn hạn có Content-Disposition và trình duyệt tải trực tiếp. URL GET có TTL, download đang truyền có thể hoàn tất ngoài trang ứng dụng tùy trình duyệt.
4. Phục hồi upload bắt cặp cùng danh tính tệp, multipart ID và từng part. Browser cần tệp nguồn còn truy cập được. Task xử lý đã claim có thể tiếp tục khi người dùng đóng trang. Khi kết quả ghi chưa rõ, đối chiếu trạng thái trước khi tạo yêu cầu khác.
5. S3 CORS chỉ cho origin được phép và header thực tế. Với upload multipart, expose ETag để Browser báo part tag. Hủy multipart và xóa object khi không còn dùng. Bucket lifecycle xử lý phần staging sót lại.

## Cấu hình cần có cho lần tích hợp R2

Tạo bucket **Standard riêng tư**. Tạo API token Object Read & Write chỉ áp dụng cho bucket đó. Lấy S3 endpoint của bucket. Đặt `FILE_TRANSFER_R2_ENDPOINT`, `FILE_TRANSFER_R2_BUCKET`, `FILE_TRANSFER_R2_ACCESS_KEY_ID`, `FILE_TRANSFER_R2_SECRET_ACCESS_KEY` ở Backend. Không đặt credential trong cấu hình Vite hay kết quả task.

Kiểm tra bucket bằng `npm run build` và `node --env-file-if-exists=.env dist/scripts/probe-r2.js` từ thư mục Backend. Probe chỉ thao tác object ngẫu nhiên dưới prefix `vpshub-probe/` và xác minh đã xóa chúng. Đặt `FILE_TRANSFER_PROBE_ORIGIN` nếu origin thử khác `http://localhost:5175`. Probe CLI xác nhận hai họ IP, presign, Range, multipart, chặn replay PUT, checksum và dọn dữ liệu trên bucket thật. Chromium kiểm tra CORS, gửi multipart và đọc ETag từ R2. Cấu hình CORS bucket cần cho phép đúng origin Frontend, GET/HEAD/PUT, Content-Type/Range và expose ETag.

Backend hỗ trợ `FILE_TRANSFER_MAX_MIB` (mặc định 1024), `FILE_TRANSFER_SESSION_SECONDS` (2700) và `FILE_TRANSFER_MAX_CONCURRENT` (2 phiên upload mỗi user/VPS). Browser chỉ đọc 1 MiB mỗi lượt khi tính SHA-256 và gửi multipart 16 MiB tuần tự. Agent stage trên đĩa, sau đó xác minh rồi công bố hoặc gửi R2. Download dùng liên kết native, tiến trình tải được quản lý bởi trình duyệt. Browser phải giữ nguồn đã chọn để tiếp tục upload trong cùng màn hình. Khi rời màn hình, tác vụ đã claim vẫn có thể hoàn tất trên VPS.

Nguồn [R2 S3](https://developers.cloudflare.com/r2/get-started/s3/), [presigned URL](https://developers.cloudflare.com/r2/api/s3/presigned-urls/), [CORS](https://developers.cloudflare.com/r2/buckets/cors/), [WebRTC transport](https://www.rfc-editor.org/rfc/rfc8835), [Vercel Functions](https://vercel.com/docs/functions/limitations).
