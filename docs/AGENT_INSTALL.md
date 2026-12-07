# Cài VPSHub Agent

Agent Phase 2 hỗ trợ VPS Linux có systemd chạy sẵn, amd64 hoặc arm64. Cần `curl`, `openssl` hỗ trợ Ed25519, `sha256sum`, `systemctl`, `runuser`, `flock` và các công cụ quản lý tài khoản hệ thống. Cần outbound HTTPS đến Backend và release host. Binary build không yêu cầu Go runtime, Node.js hoặc Docker trên VPS.

Agent tự lấy credential MQTT qua HTTPS khi Backend bật chế độ MQTT. Profile Cloud single-owner yêu cầu Agent 0.2.1 trở lên. Cho phép outbound tới hostname và cổng TLS của broker, đồng thời thêm CA vào trust store nếu dùng CA private. [MQTT Configuration](MQTT_CONFIGURATION.md)

Khi kiểm thử cùng Backend local, đặt HTTPS proxy trước origin HTTP hoặc dùng HTTPS fixture như bộ test đầu cuối. Máy chạy Agent phải tin CA thử nghiệm. Cổng HTTP 3002 của chế độ dev dành cho trình duyệt và API client local.

## Chuẩn bị release

1. Từ `agent/`, build bằng `sh scripts/build.sh` với Go 1.24 trở lên. Có thể đặt `VERSION=0.1.0` trước lệnh. Binary và `SHA256SUMS` được ghi vào `agent/dist/`.
2. Ký file manifest bằng khóa Ed25519 của nhà phát hành. Chuẩn bị và phân phối public key qua kênh tin cậy riêng. [Định dạng phát hành và cách ký](AGENT_UPDATE.md)
3. Publish script installer và ba loại artifact dưới release base HTTPS do người vận hành quản lý. Phase 2 hiện có source và binary build local. URL phát hành và trust key production do người vận hành cung cấp.
4. Đặt `AGENT_INSTALL_SCRIPT_URL` ở Backend nếu muốn API đưa sẵn lệnh tải installer. Không đặt token đăng ký trong URL hoặc script.

## Cài lên VPS đã được phép

Sau khi tạo VPS trên VPSHub, lấy enrollment token và tải `install.sh` từ kênh phát hành tin cậy. Có thể chạy installer tương tác hoặc truyền bốn tham số cấu hình công khai.

```sh
sudo sh ./install.sh https://api.example.net https://releases.example.net/vpshub 0.1.0 ./release.pub
```

Nhập token một lần tại prompt ẩn. Script kiểm tra Linux, systemd, kiến trúc, phiên bản hiện tại và chữ ký manifest, rồi kiểm tra SHA-256 trước khi chạy binary. Installer tạo tài khoản hệ thống `vpshub-agent`, đăng ký dưới tài khoản đó và bật `vpshub-agent.service`. Nếu backend đã nhận đăng ký nhưng VPS không lưu được identity, thu hồi Agent từ giao diện trước khi cấp mã mới.

| Đường dẫn | Mục đích |
| --- | --- |
| `/usr/local/bin/vpshub-agent` | Binary Agent đã xác thực |
| `/etc/vpshub-agent/agent.env` | Backend và release base HTTPS |
| `/etc/vpshub-agent/release.pub` | Public key của nhà phát hành |
| `/var/lib/vpshub-agent/identity.json` | Credential riêng, mode 0600 |
| `/etc/systemd/system/vpshub-agent.service` | Unit systemd |

Kiểm tra bằng `systemctl status vpshub-agent.service` và `journalctl -u vpshub-agent.service`. Trên VPSHub, kiểm tra trạng thái Agent, lần liên hệ gần nhất và kết quả SYSTEM_INFO. Thông tin process và port có thể bị giới hạn bởi quyền đọc của tài khoản hệ thống.
