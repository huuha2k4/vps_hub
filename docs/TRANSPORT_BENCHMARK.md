# Benchmark transport Phase 2.1

## Đo trên môi trường cô lập

NestJS dùng PostgreSQL 17 và Redis 7 local qua REST shim. PostgreSQL được đo qua sự kiện query Prisma. Lệnh Redis được đếm qua INFO commandstats. Mỗi nhóm gửi năm lượt đồng thời sau khi Agent đã đăng ký, xử lý task đầu và làm nóng cache.

| VPS mô phỏng | Poll | HTTP Redis | Lệnh Redis | Byte body REST | Query PostgreSQL | TB một lượt đồng thời |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5 | 5 | 15 | 4.460 | 0 | 29,99 ms |
| 3 | 15 | 15 | 45 | 13.380 | 0 | 17,46 ms |
| 5 | 25 | 25 | 75 | 22.300 | 0 | 31,44 ms |
| 10 | 50 | 50 | 150 | 44.600 | 0 | 47,06 ms |

Một poll nóng dùng **1 HTTP, 3 lệnh Redis** gồm EVAL, HMGET và HSET. Body hai chiều đo được 892 byte, chưa tính headers hoặc TLS. Poll đối chiếu rảnh dùng **2 HTTP**, 1.561 byte body và **2 SELECT PostgreSQL**. Đường này chạy thêm một lần nạp cache với EVAL, HGET, HSET và EXPIRE, tổng 7 lệnh Redis. Upstash tính cả lệnh EVAL và lệnh Redis chạy bên trong. [Quy tắc billing Redis](https://upstash.com/docs/redis/overall/billing)

Đường PostgreSQL Phase 2 phát 2 SELECT khi heartbeat chưa tới kỳ. Khi tới kỳ, Prisma ghi nhận 5 SELECT, 2 UPDATE và COMMIT. Các SELECT gồm xác thực Agent/Server, kiểm tra task mở, khóa Server, đọc Server và xác minh Agent trong transaction. Hot path Redis bỏ cả truy vấn xác thực, queue và ghi heartbeat PostgreSQL.

### CPU và RSS Agent Linux amd64

Mỗi phép đo kéo dài 10 giây sau poll đầu với TLS fixture, lấy mẫu RSS mỗi giây. Cửa sổ đo ngắn hơn cả bốn interval, nên các phép đo phản ánh thời gian chờ giữa poll. CPU của task và của lần gửi request kế tiếp không nằm trong cửa sổ này.

| Idle (giây) | RSS đỉnh | CPU ghi nhận, một core |
| ---: | ---: | ---: |
| 15 | 10,95 MiB | 0,000% |
| 30 | 10,77 MiB | 0,000% |
| 60 | 10,50 MiB | 0,000% |
| 240 | 10,81 MiB | 0,000% |

Binary tĩnh Agent 0.1.1 có 6.549.688 byte trên amd64 và 6.160.568 byte trên arm64. Kiểm thử runtime đo trên amd64. Arm64 được cross-build.

## Dự phóng quota trong 30 ngày

Giả định VPS liên tục rảnh, cache ổn định, chưa tính dashboard, rate limit hay tác vụ. Interval trung bình dựa trên jitter 0–10%. Reconciliation lấy mốc 900 giây rồi chờ poll tiếp theo theo interval trung bình. Body là băng thông ước tính hai chiều giữa Backend và Redis. Hai số ở cột SQL lần lượt là query mỗi poll nóng và query đối chiếu mỗi tháng. Độ trễ là thời gian xấp xỉ nhận task đầu tiên lúc rảnh, trước thời gian mạng và gián đoạn.

| Idle (giây) | VPS | Vercel/ngày | Vercel/tháng | Redis HTTP/tháng | Redis lệnh/tháng | Body MiB/tháng | SQL nóng / đối chiếu tháng | Neon CUh/tháng | Trễ TB / tối đa (giây) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 15 | 1 | 5.486 | 164.571 | 167.409 | 505.064 | 141.8 | 0 / 5.675 | 59.1 | 7.9 / 16.5 |
| 15 | 3 | 16.457 | 493.714 | 502.227 | 1.515.192 | 425.4 | 0 / 17.025 | 177.3 | 7.9 / 16.5 |
| 15 | 5 | 27.429 | 822.857 | 837.044 | 2.525.320 | 709.0 | 0 / 28.374 | 180.0 | 7.9 / 16.5 |
| 15 | 10 | 54.857 | 1.645.714 | 1.674.089 | 5.050.640 | 1418.1 | 0 / 56.749 | 180.0 | 7.9 / 16.5 |
| 30 | 1 | 2.743 | 82.286 | 85.123 | 258.207 | 71.8 | 0 / 5.675 | 59.1 | 15.8 / 33.0 |
| 30 | 3 | 8.229 | 246.857 | 255.369 | 774.621 | 215.4 | 0 / 17.025 | 177.3 | 15.8 / 33.0 |
| 30 | 5 | 13.714 | 411.429 | 425.616 | 1.291.034 | 359.0 | 0 / 28.374 | 180.0 | 15.8 / 33.0 |
| 30 | 10 | 27.429 | 822.857 | 851.232 | 2.582.069 | 718.1 | 0 / 56.749 | 180.0 | 15.8 / 33.0 |
| 60 | 1 | 1.371 | 41.143 | 43.886 | 134.400 | 36.7 | 0 / 5.486 | 57.1 | 31.5 / 66.0 |
| 60 | 3 | 4.114 | 123.429 | 131.657 | 403.200 | 110.2 | 0 / 16.457 | 171.4 | 31.5 / 66.0 |
| 60 | 5 | 6.857 | 205.714 | 219.429 | 672.000 | 183.7 | 0 / 27.429 | 180.0 | 31.5 / 66.0 |
| 60 | 10 | 13.714 | 411.429 | 438.857 | 1.344.000 | 367.5 | 0 / 54.857 | 180.0 | 31.5 / 66.0 |
| 240 | 1 | 343 | 10.286 | 12.857 | 41.143 | 10.4 | 0 / 5.143 | 53.6 | 126.0 / 264.0 |
| 240 | 3 | 1.029 | 30.857 | 38.571 | 123.429 | 31.2 | 0 / 15.429 | 160.7 | 126.0 / 264.0 |
| 240 | 5 | 1.714 | 51.429 | 64.286 | 205.714 | 52.0 | 0 / 25.714 | 180.0 | 126.0 / 264.0 |
| 240 | 10 | 3.429 | 102.857 | 128.571 | 411.429 | 103.9 | 0 / 51.429 | 180.0 | 126.0 / 264.0 |

Neon dùng mô hình compute 0,25 CU, hoạt động 300 giây sau mỗi lần truy vấn và giả định các VPS lệch pha đều. Hai hoặc nhiều cửa sổ hoạt động có thể gộp lại. Compute chạy liên tục tương đương 180 CU-giờ/tháng ở mức 0,25 CU. Đây là dự báo, chưa đo trên Neon production. [Neon Free plan](https://neon.com/docs/introduction/plans)

Upstash Free công bố **500.000 lệnh/tháng**, 250 MB lưu trữ và 10 GB bandwidth/tháng. Với 10 VPS ở 240 giây, dự phóng khoảng 411.429 lệnh khi rảnh. Mô hình bảo thủ với đúng một đợt đối chiếu mỗi 900 giây cho khoảng 423.772 lệnh, trước rate limit, task và truy vấn giao diện. [Upstash Redis pricing](https://upstash.com/pricing/redis)

Vercel Hobby với Fluid Compute công bố **1 triệu invocation**, 4 giờ Active CPU và 360 GB-giờ provisioned memory. Cột invocation chỉ đo số lần gọi theo mô hình. Backend chạy cục bộ và chưa đo CPU hoặc độ trễ ở region Vercel. Neon Free công bố **100 CU-giờ/project/tháng**. Với nhiều VPS, Redis có thể còn quota trong khi Neon vượt Free do đối chiếu lệch pha. [Vercel Functions usage](https://vercel.com/docs/functions/usage-and-pricing) · [Neon Free plan](https://neon.com/docs/introduction/plans)

Chọn 240 giây để giảm thời gian chờ tối đa từ khoảng 396 xuống 264 giây và chừa quota Redis cho 10 VPS. ACTIVE và BUSY rút ngắn nhịp sau khi Agent thấy yêu cầu. Cần kênh push để rút ngắn hơn nữa độ trễ nhận task đầu mà không tăng tần suất poll.
