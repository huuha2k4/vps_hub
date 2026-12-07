# Benchmark transport VPSHub Phase 2.2

## Đo end-to-end MQTT

Môi trường Windows Docker Desktop, Linux amd64, PostgreSQL 17 cục bộ, Redis 7 qua REST shim và EMQX qua TLS. Mỗi lần chạy 20 lượt `GET_METRICS` tuần tự sau khi Agent đã kết nối và hoàn tất 5 action. Percentile dùng nearest rank. Wake tính từ lúc Backend tạo timestamp sau PostgreSQL commit tới lúc Agent nhận; đồng hồ chung của host và container. Claim và submit dùng đồng hồ monotonic trong Agent. Tổng đo từ trước POST enqueue đến khi API chi tiết báo SUCCESS, gồm sai số do chu kỳ quan sát ~70 ms.

| Giai đoạn | p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| MQTT wake | 4 ms | 5 ms | 5 ms |
| HTTPS claim | 11 ms | 23 ms | 26 ms |
| Thực thi GET_METRICS | 251 ms | 252 ms | 252 ms |
| Submit HTTPS | 16 ms | 21 ms | 36 ms |
| Enqueue đến lúc đọc thấy SUCCESS | 344,50 ms | 417,32 ms | 417,64 ms |

Đây là mẫu đầu tiên trên fixture EMQX 5.8.8 lúc kết nối đã ổn định. Lần chạy tiếp trên EMQX 6.3.3 dùng cùng phương pháp có kết quả dưới đây. Thời gian cold start Vercel, Neon resume và mạng WAN cần đo riêng trên staging. [Kết quả Phase 2.1](TRANSPORT_BENCHMARK.md)

| Giai đoạn trên EMQX 6.3.3, lần chạy có dual outage | p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| MQTT wake | 4 ms | 12 ms | 12 ms |
| HTTPS claim | 12 ms | 15 ms | 30 ms |
| Thực thi GET_METRICS | 251 ms | 252 ms | 252 ms |
| Submit HTTPS | 15 ms | 25 ms | 30 ms |
| Enqueue đến lúc đọc thấy SUCCESS | 345,25 ms | 407,13 ms | 409,90 ms |

Một lượt 20 mẫu riêng trên EMQX 6.3.3 trước đó cho p99 wake 25 ms và p99 tổng 527,85 ms. Cỡ mẫu nhỏ nên p99 phản ánh gần giá trị lớn nhất quan sát được.

### CPU, RAM và kích thước

- Agent 0.2.0 build tĩnh có 7.037.112 byte (Linux amd64) và 6.553.784 byte (Linux arm64). Runtime E2E chạy trên amd64. Arm64 được cross-build.
- Mẫu **30 phút** trên EMQX 5.8.8 với keepalive 15 giây ghi nhận RSS đầu/cuối 12.096/10.512 KiB (11,81/10,27 MiB), 18 tick CPU (0,18 giây CPU, trung bình khoảng 0,01% một core), 13.816 byte nhận và 20.220 byte gửi qua interface container. Số HTTPS claim tăng 0 và không có task trong cửa sổ. Nhịp đối chiếu mặc định 1.800 giây cộng jitter, nên lần reconcile kế tiếp có thể nằm ngay ngoài cửa sổ đo.
- Mẫu ngắn MQTT 30 giây, keepalive 15 giây, RSS 12.328–12.348 KiB, CPU 2 tick hệ điều hành (xấp xỉ 0,067% của một core với USER_HZ 100), interface nhận 878 byte và gửi 594 byte. Không có HTTPS claim trong cửa sổ đo này. Số byte gồm overhead interface container trong thời gian đo.
- Trên EMQX 6.3.3, mẫu 70 giây dùng keepalive 60 giây có RSS 12.348–12.376 KiB (khoảng 12,1 MiB), CPU 0 tick quan sát được, interface nhận 1.160 byte và gửi 744 byte. Không có HTTPS claim trong cửa sổ.
- Agent 0.1.1 Redis/polling trong benchmark trước đo khoảng 10,81 MiB RSS ở nhịp 240 giây, CPU 0 tick trong 10 giây mẫu. Phiên bản và cửa sổ đo khác nhau.

## Kiểm chứng tích hợp

- 33/33 Backend test với PostgreSQL 17, Redis 7, EMQX 6.3.3 và Linux Agent cô lập. Bộ này bao gồm 32 test hồi quy Phase 2.1.
- Test MQTT kiểm tra TLS, subscribe đúng ACL, từ chối truy cập chéo và publish từ Agent, xoay và thu hồi credential, chỉ publish sau commit, hai claim đồng thời có một lease, wake lặp, wake thất lạc, cơ chế đối chiếu, cả năm action, Agent restart và SIGTERM.
- Kịch bản outage kép xác nhận Redis fallback, tiếp theo PostgreSQL phục hồi task sau backoff 360 giây khi cả broker và Redis gián đoạn. Agent quay lại MQTT sau khi broker trở lại và chạy tiếp sau khi ngắt rồi khôi phục mạng container.
- Smoke test MQTT trên Vercel Node bundle cục bộ và Docker Compose đều cấp credential qua REST HTTPS và chuyển wake QoS 1. Node standalone, health, Swagger, Auth và bộ `go test -race ./...` cùng `go vet ./...` đạt. Không cần tài nguyên production để chạy các phép đo này.

## Dự phóng idle trong 30 ngày

Giả định một Agent/VPS, kết nối ổn định, chưa có thao tác người dùng, jitter trung bình +5%, chưa tính request dashboard, đăng ký, health và reconnect. Nhịp PostgreSQL thực tế mặc định 360 giây với Agent mới, Redis 240 giây và MQTT reconcile 1.800 giây. Mô hình Redis đối chiếu sau 4 poll và tính 3 lệnh/poll thường cùng 4 lệnh Redis bổ sung mỗi đối chiếu. MQTT reconcile chạy 2 SELECT, với phiên bản Agent đã đồng bộ và queue trống. PostgreSQL poll giả định 7 câu SQL/poll có heartbeat, không gồm lệnh điều khiển transaction.

Neon giả định compute 0,25 CU, scale to zero sau 300 giây, các VPS lệch pha đều. Dùng số giờ hợp các cửa sổ hoạt động, tối đa 180 CUh/tháng. Lịch thực tế có thể dồn các lượt reconcile gần nhau và dùng ít CUh hơn, hoặc kéo dài do lưu lượng ứng dụng và mức compute cao hơn.

| VPS | PG (invocation / SQL / CUh) | Redis (invocation / lệnh / SQL / CUh) | MQTT (invocation / SQL / CUh) | MQTT session-minute | MQTT wake nếu 10 task/VPS/ngày |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 6.857 / 48.000 / 142.9 | 10.286 / 41.143 / 5.143 / 53.6 | 1.371 / 2.743 / 28.6 | 43.200 | 300 |
| 3 | 20.571 / 144.000 / 180 | 30.857 / 123.429 / 15.429 / 160.7 | 4.114 / 8.229 / 85.7 | 129.600 | 900 |
| 5 | 34.286 / 240.000 / 180 | 51.429 / 205.714 / 25.714 / 180 | 6.857 / 13.714 / 142.9 | 216.000 | 1.500 |
| 10 | 68.571 / 480.000 / 180 | 102.857 / 411.429 / 51.429 / 180 | 13.714 / 27.429 / 180 | 432.000 | 3.000 |
| 20 | 137.143 / 960.000 / 180 | 205.714 / 822.857 / 102.857 / 180 | 27.429 / 54.857 / 180 | 864.000 | 6.000 |

MQTT gửi **0 wake khi idle**. Kịch bản có 10 task/VPS/ngày tính một lần publish mỗi thao tác, một lượt delivery nếu Agent đang kết nối và một MQTT PUBACK cho delivery. Keepalive 60 giây khoảng 43.200 cặp PINGREQ/PINGRESP mỗi VPS/tháng, tính riêng với wake. Tác vụ MQTT đơn lẻ thường thêm bốn HTTPS request gồm enqueue, claim, submit, drain check và các GET nếu frontend theo dõi. Retry, thao tác gộp wake và cache thay đổi số lần thực tế.

| VPS | PG HTTPS MiB | Redis HTTPS + Redis REST body MiB | MQTT HTTPS + MQTT keepalive MiB |
| ---: | ---: | ---: | ---: |
| 1 | 6.5 | 9.8 + 10.4 | 1.3 + 4.1 |
| 3 | 19.6 | 29.4 + 31.2 | 3.9 + 12.4 |
| 5 | 32.7 | 49 + 52 | 6.5 + 20.6 |
| 10 | 65.4 | 98.1 + 103.9 | 13.1 + 41.2 |
| 20 | 130.8 | 196.2 + 207.8 | 26.2 + 82.4 |

Quy đổi ước tính dùng 1.000 byte tổng hai chiều ở mỗi lượt HTTPS, 100 byte/cặp ping MQTT gồm overhead ước lượng và 892/1.561 byte body REST theo kết quả Phase 2.1. Không tính handshake lại, các payload task/result và management API. Mỗi wake riêng thường dưới 512 byte ở tầng ứng dụng. Tăng số VPS làm tăng lượt truy cập và bandwidth tổng. RAM và CPU tính theo tiến trình trên từng VPS.

| Transport | Giới hạn idle và thời gian nhận task |
| --- | --- |
| PostgreSQL polling | Trung bình khoảng 189 giây, tối đa mô hình 396 giây trước khi claim, cộng execution và submit. |
| Redis polling | Trung bình khoảng 126 giây, tối đa mô hình 264 giây trước khi claim, cộng execution và submit. |
| MQTT | Stable kết quả local ở trên. Wake thất lạc khi broker vẫn kết nối chờ reconcile, mặc định tối đa xấp xỉ 33 phút trong điều kiện Backend phản hồi. Broker hoặc Redis gián đoạn sử dụng backoff. |

## Dự phóng chi phí và quota

Đối chiếu các gói ngày 07/12/2026. Theo mô hình, MQTT giảm lượt gọi idle khoảng 86,7% so với Redis polling 240 giây và 80% so với PostgreSQL polling 360 giây.

- Vercel Hobby công bố 1 triệu invocations, 4 giờ CPU active và 360 GB-giờ provisioned memory mỗi kỳ. Dự phóng riêng idle thấp hơn ngưỡng invocation cho cả ba transport ở 20 VPS. Chi phí compute và memory cần profile thực tế. [Vercel Fluid Compute](https://vercel.com/docs/functions/usage-and-pricing)
- Neon Free có 100 CUh mỗi project mỗi tháng. Theo mô hình lệch pha, PostgreSQL vượt từ một VPS, Redis từ ba và MQTT từ năm. Giá Launch $0,106/CUh dùng để ước lượng riêng compute khoảng $15,14–19,08/tháng cho 143–180 CUh, hoặc $3,03–19,08 cho 29–180 CUh. Cộng lưu trữ và các phần khác của gói đang áp dụng. [Neon plans](https://neon.com/docs/introduction/plans)
- Upstash Free có 500.000 lệnh và 10 GB/tháng. 20 VPS theo Redis polling dự kiến khoảng 823.000 lệnh, tương đương khoảng $1,65 tiền lệnh trên gói PAYG $0,20/100.000 lệnh, còn cộng dữ liệu và các lượt rate limit. Redis fallback khi chạy MQTT vẫn có chi phí khi có outage và hoạt động khác. [Upstash Redis](https://upstash.com/pricing/redis)
- Với 20 VPS, 864.000 session-minute dưới mốc 1 triệu của EMQX Serverless trong mô hình 30 ngày. Free tier còn 1 GB traffic và 1 triệu rule action; overage lần lượt $2/triệu session-minute, $0,15/GiB traffic, $0,25/triệu rule action. Đây là điểm so sánh quota; provisioning VPSHub dùng Management API của EMQX tự host hoặc gói managed tương thích. [EMQX billing](https://docs.emqx.com/en/cloud/latest/price/pricing.html)
- Dedicated Flex công bố ví dụ $0,32/giờ cho 1.000 phiên, 100 TPS, tương đương khoảng $230,40/30 ngày trước phí vùng/traffic. Tự host dùng chi phí máy, TLS, mạng, vận hành và giấy phép nếu cần. Không đăng ký hoặc dùng tài nguyên trả phí trong kiểm thử. [EMQX Dedicated Flex pricing](https://docs.emqx.com/en/cloud/latest/price/pricing.html)
