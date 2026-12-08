# Cập nhật và gỡ VPSHub Agent

Agent 0.2.1 tiếp tục dùng file danh tính HTTPS hiện tại. Khi start, Agent tự dò MQTT qua Backend và dùng API poll cũ nếu nhận `MQTT_DISABLED` hoặc `MQTT_AGENT_UPGRADE_REQUIRED`. Profile Cloud single-owner yêu cầu Agent 0.2.1 trở lên. Phát hành binary và checksum theo quy trình ký hiện có. Backend xoay credential broker khi Agent gọi endpoint cấp lại. [MQTT Configuration](MQTT_CONFIGURATION.md)

Khi nâng cấp từ 0.2.1 lên 0.3.0, Agent giữ nguyên danh tính HTTPS, Agent ID, config systemd và lịch sử task. Agent 0.2.1 chỉ giữ mật khẩu MQTT trong bộ nhớ, nên lần khởi động đầu sau nâng cấp sẽ cấp lại mật khẩu cho cùng danh tính MQTT. Agent 0.3.0 lưu credential mới trong `/var/lib/vpshub-agent/mqtt.json` với mode `0600`, dùng lại sau restart và xin cấp lại khi reconnect thất bại. Không chép file này vào log hoặc artifact.

Phase 3.1 dùng Agent v0.4.0. Nâng cấp tại chỗ bằng installer giữ Agent ID, Server ID, identity và credential MQTT đang lưu. File Manager mặc định chưa có workspace. Quản trị viên cấp quyền trên VPS sau khi nâng cấp theo [hướng dẫn quyền Linux](FILE_MANAGER_SECURITY.md). Agent v0.3.x tiếp tục chạy monitoring.

Full Filesystem Access yêu cầu v0.4.1 và chỉ có hiệu lực khi quản trị viên bật `fullFilesystem` trên VPS. Dùng installer có xác minh chữ ký để nâng cấp khi phiên bản đã được phát hành. [Hướng dẫn bật chế độ và quyền systemd](FILE_MANAGER_SECURITY.md#full-filesystem-access)

## Phát hành có chữ ký

Phase 3.2 dùng Agent v0.5.0. Build bằng `VERSION=0.5.0 sh scripts/build.sh` và ký bằng khóa Ed25519 của dự án. Đưa bản Backend hiểu kết quả v0.5.0 lên trước khi nâng Agent. Khi release đã được phê duyệt và phát hành, dùng tùy chọn `--update --version 0.5.0` của installer hiện có để giữ Agent ID, danh tính và credential MQTT. Agent v0.4.x tiếp tục dùng File Manager cơ bản trên Backend mới. Phase 3.2 dùng schema PostgreSQL hiện tại.

Build ứng viên Phase 3.1 từ `agent/` bằng `VERSION=0.4.0 sh scripts/build.sh`. Script tạo hai binary Linux và `SHA256SUMS` trong `agent/dist/`. Ký manifest để tạo `SHA256SUMS.sig` dạng nhị phân 64 byte. Chuẩn bị release ở trạng thái Draft sau khi kiểm thử đạt và giữ cơ chế phát hiện bản phát hành GitHub hiện hành.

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

Chỉ đặt `AGENT_RELEASE_VERSION` sang phiên bản đã được phê duyệt và publish. Backend xác minh release tag, hai digest của GitHub và chữ ký trước khi công bố metadata. `AGENT_RELEASE_REPOSITORY` và `AGENT_RELEASE_PUBLIC_KEY` có thể cấu hình cho fork GitHub dùng khóa riêng. Mirror tùy chỉnh có thể dùng installer với `--releases`, `--pubkey` và `--version` khi cài hoặc phiên bản đích `--version` khi cập nhật một cài đặt đã lưu mirror. Production vẫn dùng lệnh một dòng và người vận hành tự chạy qua SSH.

## Cập nhật thủ công

```sh
curl -fsSL https://vps.huuha.tech/install.sh -o /tmp/vpshub-install.sh && sudo sh /tmp/vpshub-install.sh --update
```

Script dùng release base và public key đã cài đặt. Binary đang cài xác thực chữ ký manifest trước khi kiểm tra checksum của asset theo kiến trúc. Script kiểm tra version của binary, lưu bản hiện tại tại `/usr/local/bin/.vpshub-agent-rollback` và thay binary bằng rename trên cùng filesystem. Sau restart, script kiểm tra systemd và heartbeat có xác thực. Nếu kiểm tra lỗi, script trả lỗi và khôi phục binary trước đó. Nếu mất điện hoặc bị `SIGKILL` khi file rollback vẫn tồn tại, lần chạy installer kế tiếp dưới cùng lock sẽ khôi phục trước khi làm thao tác mới. Kiểm tra bằng `systemctl is-active vpshub-agent`, `/usr/local/bin/vpshub-agent version` và `journalctl -u vpshub-agent -n 50 --no-pager`. Từ checkout, `sh agent/scripts/update.sh 0.3.0` gọi installer cùng thư mục với phiên bản chỉ định.

## Gỡ

```sh
sudo sh ./uninstall.sh
```

Script thu hồi Agent trên Backend rồi dừng và gỡ unit cùng các file VPSHub đã biết. Nếu Backend gián đoạn trước khi xác nhận revoke, script giữ file để thử lại. Có thể thu hồi từ giao diện trước. Agent ID và lịch sử task vẫn tồn tại ở Backend. Thư mục có file ngoài VPSHub được giữ lại. Tài khoản hệ thống riêng được giữ để quản trị UID sau khi gỡ.

## Kiểm thử Phase 3.1 trên AWS khi được phê duyệt

1. Dùng VPS Ubuntu 24.04 thử riêng và backend thử đã bật File Manager. Lưu Agent ID, Server ID, phiên bản hiện tại và phương án khôi phục binary. Xác minh ứng viên bằng checksum và chữ ký Ed25519 trước khi nâng cấp.
2. Nâng cấp tại chỗ rồi xác nhận service chạy với user `vpshub-agent`, đúng Agent ID và Server ID, monitoring tiếp tục hoạt động. Kiểm tra trạng thái MQTT và fallback từ backend thử.
3. Thêm một workspace mới dành cho fixture. Thử `READ_ONLY` trước, sau đó cấp `READ_WRITE` và drop-in systemd để xác minh tạo tên mới, lỗi trùng và UID/GID kết quả.
4. Tạo fixture văn bản UTF-8, tệp >256 KiB, tệp nhị phân, symlink và thư mục nhiều mục. Kiểm tra preview, phân trang, báo lỗi và thu hồi alias. Xóa fixture qua quản trị Linux sau khi thử xong.
