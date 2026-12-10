# Benchmark File Manager

Phép đo cục bộ dùng Docker Linux amd64, Intel i7-11850H, Go 1.25 và workspace trên filesystem của container. Số liệu thời gian là kết quả của `go test -bench . -benchmem -benchtime=300ms` cho filesystem và policy. Mỗi lần liệt kê trả trang 30 mục. Agent v0.3.0 chưa có các thao tác tệp để so sánh thời gian.

| Thao tác | Thời gian trung bình | Bộ nhớ Go cấp phát mỗi thao tác |
| --- | ---: | ---: |
| Liệt kê 100 mục | 0,175 ms | 25,0 kB |
| Liệt kê 1.000 mục | 0,522 ms | 132,1 kB |
| Liệt kê 10.000 mục | 5,09 ms | 1,53 MB |
| Đọc 1 KiB | 0,033 ms | 9,0 kB |
| Đọc 64 KiB | 0,243 ms | 356,4 kB |
| Đọc 256 KiB | 0,902 ms | 1,46 MB |

Một lần đo riêng của benchmark 10.000 mục ghi peak RSS 9.900 KiB qua `/proc/self/status` (`VmHWM`) và 6,72 ms/thao tác. Peak này bao gồm runtime Go và bước tạo fixture. Cột cấp phát đo tổng số byte cấp phát, gồm nhiều lần mở rộng bộ đệm, nên có ý nghĩa khác với peak RSS.

| Chỉ số | Agent v0.3.0 | Agent v0.4.0 |
| --- | ---: | ---: |
| Binary Linux amd64 | 7.069.880 B | 7.131.320 B |
| Binary Linux arm64 | 6.619.320 B | 6.684.856 B |
| RSS idle | 12.072 KiB | 12.112 KiB |
| CPU idle trong 15 giây | 31,04 ms | 29,83 ms |

RSS và CPU là mẫu ngắn sau khi cả hai binary đã hoàn tất monitoring ban đầu, chạy không root cùng workload fixture, dùng PostgreSQL polling mỗi khoảng 5 giây qua HTTPS. Sai khác CPU giữa hai mẫu nằm ở mức vài mili giây. Phase 3.1 không thêm heartbeat hay polling filesystem khi idle.

| Một task thành công qua PostgreSQL polling | HTTP | Lệnh Redis | Câu lệnh PostgreSQL gồm COMMIT |
| --- | ---: | ---: | ---: |
| Người dùng xếp hàng | 1 | 2 | 12 |
| Agent claim | 1 | 1 | 12 |
| Agent gửi kết quả | 1 | 1 | 8 |
| Người dùng nhận kết quả | 1 | 1 | 5 |
| Tổng tối thiểu | 4 | 5 | 37 |

Số liệu HTTP, Redis và PostgreSQL lấy từ bài thử `FILE_READ` qua backend với PostgreSQL 17 và Redis 7 thật, qua REST adapter cục bộ. Lệnh Redis ở bước xếp hàng gồm một lần giới hạn tần suất và một lần ghi input. Mong đợi cùng đường đi khi xử lý các action còn lại, vì tất cả dùng chung cơ chế task. Bộ đếm không gồm những lần truy vấn trạng thái khi đang chờ, publish MQTT hoặc các vòng poll nền có sẵn. Một lần status khi task đang chờ đọc trạng thái từ PostgreSQL.

Chạy Go benchmark từ thư mục `agent/` trên Linux phù hợp. Bật `VPSHUB_FILE_E2E=1` và `VPSHUB_FILE_BENCHMARK=1` khi chạy `npm test` với PostgreSQL thử ở cổng 55437 và Redis thử ở cổng 56379. Tuỳ chọn `VPSHUB_FILE_LINUX=1` kiểm tra hai binary qua HTTPS. `VPSHUB_FILE_IDLE_SECONDS=15` bật phần lấy mẫu idle cục bộ.

## Idle Phase 3.2

Hai Agent Linux non-root chạy cùng Backend thử qua HTTPS và PostgreSQL tại localhost, cấu hình poll 5 giây dành riêng cho fixture. Mẫu 20 giây bắt đầu sau khi cả hai hoàn tất tác vụ monitoring ban đầu. CPU là thời gian cgroup, RAM là RSS tại cuối mẫu và network là số byte trên interface container.

| Agent | CPU | RSS | Nhận | Gửi | HTTP request |
| --- | ---: | ---: | ---: | ---: | ---: |
| v0.4.2 | 36,28 ms | 12.076 KiB | 4.386 B | 1.806 B | 4 |
| v0.5.0 ứng viên | 36,84 ms | 12.352 KiB | 4.912 B | 1.890 B | 3 |

Hai Agent giữ cùng cấu hình poll. Mẫu ngắn có thể lệch một request theo thời điểm bắt đầu đo. Giao diện Explorer chỉ theo dõi task đang chờ. Khi cần chạy lại phần so sánh, bật thêm `VPSHUB_FILE_ADVANCED=1`, đặt `VPSHUB_FILE_IDLE_SECONDS=20`, đặt binary đối chiếu trong `agent/dist/phase31-fs042/` và ứng viên trong `agent/dist/v0.5.0/`.

Một lượt regression riêng dùng Agent v0.5.0 đã ký trên EMQX TLS tự host trong Docker. Trong mẫu idle 12 giây, Agent thực hiện 0 lượt claim, RSS từ 12.392 lên 12.416 KiB và interface nhận 478 B, gửi 282 B. Mẫu này kiểm tra transport trong môi trường cô lập.

## Idle Agent v0.5.1 Administrator

So sánh v0.5.0 Standard và ứng viên v0.5.1 Administrator đã ký trên hai VM QEMU amd64 có kernel và systemd riêng. Mỗi mẫu kéo dài 12 giây, dùng HTTPS qua loopback với cùng cấu hình polling 5 giây dành riêng cho fixture. CPU đo bằng cgroup, RSS đo ở cuối mẫu. Cột mạng ghi số byte theo mỗi chiều trên loopback, gồm cả truy vấn lấy số liệu của fixture.

| VM | Agent | CPU | RSS | Mạng mỗi chiều | Poll |
| --- | --- | ---: | ---: | ---: | ---: |
| Ubuntu 24.04.5 | v0.5.0 Standard | 134,033 ms | 10.680 KiB | 5.448 B | 3 |
| Ubuntu 24.04.5 | v0.5.1 Administrator | 80,159 ms | 10.560 KiB | 4.881 B | 3 |
| Ubuntu 26.04.1 | v0.5.0 Standard | 280,654 ms | 10.820 KiB | 8.078 B | 3 |
| Ubuntu 26.04.1 | v0.5.1 Administrator | 101,567 ms | 10.788 KiB | 7.828 B | 3 |

Hai profile dùng cùng lịch polling và heartbeat. Đây là mẫu ngắn trong môi trường giả lập, có tải nền và độ lệch CPU theo lịch chạy của host. Mốc khoảng 5 MiB do người vận hành đo trên AWS dùng làm tham khảo cho VPS đó. So sánh trực tiếp áp dụng cho các cặp số liệu cùng VM trong bảng.

Regression riêng của v0.5.1 với EMQX TLS cục bộ xác nhận wake, chuyển sang Redis khi broker dừng và kết nối lại khi broker hoạt động. Mẫu idle 12 giây ghi nhận 0 lượt claim, 0 tick CPU tăng thêm, RSS cuối mẫu 12.624 KiB, nhận 454 B và gửi 282 B trên interface của container.
