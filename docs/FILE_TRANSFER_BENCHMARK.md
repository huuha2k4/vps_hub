# Benchmark Phase 3.3

## Mức sử dụng R2 dự kiến

Cloudflare R2 Standard công bố 10 GB-month lưu trữ, 1 triệu request Class A và 10 triệu request Class B mỗi tháng trong Free Tier, cùng egress Internet miễn phí. Storage được tính từ đỉnh theo ngày. Dữ liệu tạm còn sót vẫn tính quota. [Bảng giá R2](https://developers.cloudflare.com/r2/pricing/)

Ví dụ một upload 1 GiB với part 16 MiB cần 64 UploadPart, một CreateMultipartUpload và một CompleteMultipartUpload, khoảng 66 Class A trước retries. HEAD, GET và các lần kiểm tra trạng thái bổ sung Class B. Dữ liệu staging cho một lượt đặt vào R2 ít nhất bằng kích thước file trong thời gian lưu giữ.

WebRTC dùng P2P khi kết nối được. TURN/relay tính lưu lượng theo nhà cung cấp hoặc máy chủ riêng. HTTPS trực tiếp phụ thuộc băng thông VPS và yêu cầu ingress/tunnel. Chi phí thực tế chưa được đo cho các lựa chọn này.

## ZIP tại VPS thử nghiệm

Docker Linux amd64, Intel i7-11850H, Go 1.25 và tệp giả lập 10 MiB khó nén. Mỗi dòng lấy từ ba lần chạy `BenchmarkArchiveZIP`. Cột cấp phát là tổng số byte Go cấp phát trong cả thao tác, khác với peak RSS.

| Tác vụ | Thời gian | Tốc độ | Cấp phát Go |
| --- | ---: | ---: | ---: |
| Nén ZIP | 227 ms | 46,18 MB/s | 61.125.469 B/op |
| Giải nén ZIP | 215 ms | 48,69 MB/s | 68.338.080 B/op |

## Idle trước và sau nâng cấp

Hai VM QEMU có kernel và systemd riêng. Mỗi mẫu đo 12 giây qua mock Backend HTTPS ở loopback, với polling 5 giây dành riêng cho fixture. Cột mạng tính mỗi chiều và gồm một lần lấy mẫu từ fixture. CPU là thời gian cgroup. Mẫu ngắn bị ảnh hưởng bởi lịch chạy host.

| VM | CPU v0.5.2 → v0.6.0 | RSS | MemoryCurrent | Mạng | Poll |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ubuntu 24.04 Administrator | 124,64 → 47,98 ms | 10.564 → 10.868 KiB | 4.349.952 → 4.407.296 B | 4.928 → 5.528 B | 3 → 3 |
| Ubuntu 26.04 Standard | 69,82 → 16,05 ms | 10.908 → 11.008 KiB | 4.874.240 → 4.591.616 B | 7.926 → 6.943 B | 3 → 2 |

Kết nối R2 kiểm tra payload 1 KiB và multipart 5 MiB + 1 KiB. Đây là smoke test bucket, chưa đo thông lượng truyền qua sản phẩm. Hai VM round-trip 10 MiB, giữ tệp rỗng và từ chối nguồn 100 MiB vượt giới hạn archive.

Với giới hạn cấu hình mới, test TAR local dùng tệp sparse và xác minh SHA-256 sau giải nén. 100 MiB mất 295 ms tạo và 236 ms giải nén, peak process 8.840 KiB. 500 MiB mất 1,60 giây tạo và 1,66 giây giải nén, peak process 9.296 KiB. Lượt riêng 1 GiB mất 3,21 giây cho mỗi chiều và peak process 9.172 KiB. Đây là RSS cao nhất của Go test process trong container và không gồm filesystem page cache. Bài kiểm thử này không dùng R2.

End-to-end R2 của sản phẩm kiểm tra multipart 17 MiB, tệp rỗng, ZIP từ nhiều mục, xung đột, checksum, hủy phiên trước claim và cách ly scope. Chromium chạy giao diện thật qua Backend thử và Agent Linux, tải về bằng cơ chế native và đối chiếu nội dung.

## Các phép đo còn chờ

Đo trước/sau Agent v0.5.2 và v0.6.0 với cùng mode, broker, VM, kernel và tải nền. Ghi RSS từ /proc, MemoryCurrent từ systemd, cgroup CPU, byte theo interface, HTTP request, Redis commands và MQTT traffic. Mốc AWS khoảng 5,32 MB do người vận hành cung cấp làm tham khảo riêng.

Với transfer đã được cấp bucket test, đo 0 B, 1 KiB, 1/10/100/500 MiB và 1 GiB theo quota. Ghi peak RSS, thời gian, tỷ lệ lỗi, dung lượng staging, part retry và số request. Chạy IPv4, IPv6-only thực, NAT và Browser mobile. Archive tại VPS có giới hạn riêng 64 MiB dữ liệu.
