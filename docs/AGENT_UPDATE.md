# Cập nhật và gỡ VPSHub Agent

Agent 0.2.1 tiếp tục dùng file danh tính HTTPS hiện tại. Khi start, Agent tự dò MQTT qua Backend và dùng API poll cũ nếu nhận `MQTT_DISABLED` hoặc `MQTT_AGENT_UPGRADE_REQUIRED`. Profile Cloud single-owner yêu cầu Agent 0.2.1 trở lên. Phát hành binary và checksum theo quy trình ký hiện có. Backend xoay credential broker khi Agent gọi endpoint cấp lại. [MQTT Configuration](MQTT_CONFIGURATION.md)

## Phát hành có chữ ký

Build từ `agent/` bằng `VERSION=0.2.1 sh scripts/build.sh`. Mỗi thư mục release `v0.2.1/` phải chứa `vpshub-agent-linux-amd64`, `vpshub-agent-linux-arm64`, `SHA256SUMS` và `SHA256SUMS.sig`. Manifest dùng kết quả build script và chữ ký là Ed25519 dạng nhị phân. Giữ private key ở máy ký tin cậy. Public key PEM phải có nguồn tin cậy riêng trước lần cài đầu tiên.

```sh
openssl pkeyutl -sign -inkey release-private.pem -rawin -in SHA256SUMS -out SHA256SUMS.sig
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
