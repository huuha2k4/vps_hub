# Cập nhật và gỡ VPSHub Agent

Agent 0.2.1 tiếp tục dùng file danh tính HTTPS hiện tại. Khi start, Agent tự dò MQTT qua Backend và dùng API poll cũ nếu nhận `MQTT_DISABLED` hoặc `MQTT_AGENT_UPGRADE_REQUIRED`. Profile Cloud single-owner yêu cầu Agent 0.2.1 trở lên. Phát hành binary và checksum theo quy trình ký hiện có. Backend xoay credential broker khi Agent gọi endpoint cấp lại. [MQTT Configuration](MQTT_CONFIGURATION.md)

Khi nâng cấp từ 0.2.1 lên 0.3.0, Agent giữ nguyên danh tính HTTPS, Agent ID, config systemd và lịch sử task. Agent 0.2.1 chỉ giữ mật khẩu MQTT trong bộ nhớ, nên lần khởi động đầu sau nâng cấp sẽ cấp lại mật khẩu cho cùng danh tính MQTT. Agent 0.3.0 lưu credential mới trong `/var/lib/vpshub-agent/mqtt.json` với mode `0600`, dùng lại sau restart và xin cấp lại khi reconnect thất bại. Không chép file này vào log hoặc artifact.

## Phát hành có chữ ký

Build từ `agent/` bằng `VERSION=0.3.0 sh scripts/build.sh`. Script tạo hai binary Linux và `SHA256SUMS` trong `agent/dist/`. Ký manifest để tạo `SHA256SUMS.sig` dạng nhị phân 64 byte.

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
