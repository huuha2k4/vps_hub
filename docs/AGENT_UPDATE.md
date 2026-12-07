# Cập nhật và gỡ VPSHub Agent

Agent 0.2.1 tiếp tục dùng file danh tính HTTPS hiện tại. Khi start, Agent tự dò MQTT qua Backend và dùng API poll cũ nếu nhận `MQTT_DISABLED` hoặc `MQTT_AGENT_UPGRADE_REQUIRED`. Profile Cloud single-owner yêu cầu Agent 0.2.1 trở lên. Phát hành binary và checksum theo quy trình ký hiện có. Backend xoay credential broker khi Agent gọi endpoint cấp lại. [MQTT Configuration](MQTT_CONFIGURATION.md)

## Phát hành có chữ ký

Build từ `agent/` bằng `VERSION=0.2.1 sh scripts/build.sh`. Script tạo hai binary Linux và `SHA256SUMS` trong `agent/dist/`. Ký manifest để tạo `SHA256SUMS.sig` dạng nhị phân 64 byte.

Trên máy Windows giữ khóa VPSHub, chạy từ thư mục gốc repository:

```powershell
.\agent\scripts\sign-release.ps1 -OpenSsl 'C:/Program Files/Git/usr/bin/openssl.exe'
```

Script đối chiếu manifest với hai binary và đối chiếu public key với cả hai bản installer trước khi ký. Khóa riêng PKCS#8 mã hóa và mật khẩu được Windows DPAPI bảo vệ nằm trong `%LOCALAPPDATA%\VPSHub\release-signing`, giới hạn cho tài khoản Windows ký release. Giữ hai file này ngoài repository, GitHub Release, CI và Vercel. Cờ `-InitializeSigningKey` dùng cho lần tạo khóa đầu tiên hoặc đọc lại public key của khóa đã có. Các Agent đã cài tin khóa trong `/etc/vpshub-agent/release.pub`, vì vậy việc thay khóa cần quy trình xoay khóa riêng.

Trên máy ký Linux có khóa tương ứng, chạy trong `agent/dist/` và cung cấp đường dẫn tới khóa mã hóa bên ngoài repository. OpenSSL sẽ yêu cầu mật khẩu tại terminal.

```sh
openssl pkeyutl -sign -inkey /secure/path/agent-ed25519.pem -rawin -in SHA256SUMS -out SHA256SUMS.sig
```

Trước khi phát hành, dùng public key trích từ installer đã kiểm soát để xác minh đúng các file sẽ upload.

```sh
openssl pkeyutl -verify -pubin -inkey /path/to/trusted-release.pub -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig
sha256sum -c SHA256SUMS
```

Có thể công bố phiên bản thông qua `AGENT_RELEASE_VERSION`. Endpoint Backend trả metadata phiên bản; Agent lấy artifact từ release base đã thiết lập trên VPS. Phase 2 dùng cập nhật thủ công, có chỉ định phiên bản bởi người vận hành.

## Cập nhật thủ công

```sh
sudo sh ./update.sh 0.2.1
```

Script dùng release base và public key đã cài đặt. Binary đang cài xác thực chữ ký manifest trước khi kiểm tra checksum của asset theo kiến trúc. Script kiểm tra binary khai báo đúng phiên bản yêu cầu, lưu bản hiện tại và đổi binary bằng rename trên cùng filesystem. Agent ID, credential và cấu hình được giữ. Sau restart, script kiểm tra systemd và heartbeat có xác thực. Nếu kiểm tra lỗi, script trả lỗi và khôi phục binary trước đó. Kết quả heartbeat cập nhật version Agent ở Backend.

## Gỡ

```sh
sudo sh ./uninstall.sh
```

Script thu hồi Agent trên Backend rồi dừng và gỡ unit cùng các file VPSHub đã biết. Nếu Backend gián đoạn trước khi xác nhận revoke, script giữ file để thử lại. Có thể thu hồi từ giao diện trước. Agent ID và lịch sử task vẫn tồn tại ở Backend. Thư mục có file ngoài VPSHub được giữ lại. Tài khoản hệ thống riêng được giữ để quản trị UID sau khi gỡ.
