# Cài VPSHub Agent (One-Command)

Agent hỗ trợ VPS Linux có `systemd` chạy sẵn (`amd64` hoặc `arm64`), yêu cầu `curl`, `openssl` (Ed25519), `sha256sum`, `systemctl`, `runuser`, `flock`. Binary Go được build tĩnh từ GitHub Releases (`https://github.com/huuha2k4/vps_hub/releases/download`), tải trực tiếp mà không cần GitHub credential trên VPS.

- **Frontend:** `https://vps.huuha.tech`
- **Backend:** `https://api-vps.huuha.tech`
- **Installer:** `https://vps.huuha.tech/install.sh` (đồng bộ từ `agent/scripts/install.sh` sang `frontend/public/install.sh`)

## Cài đặt một lệnh (Production)

Sau khi tạo VPS trên VPSHub và sao chép `registrationToken`, SSH vào VPS và chạy:

```sh
curl -fsSL https://vps.huuha.tech/install.sh -o /tmp/vpshub-install.sh && sudo sh /tmp/vpshub-install.sh
```

Script tự động:
1. Nhận diện kiến trúc CPU (`amd64` / `arm64`).
2. Hỏi `GET https://api-vps.huuha.tech/api/agent/version` để lấy phiên bản Agent tương thích (fallback `0.2.1`).
3. Tải `SHA256SUMS`, `SHA256SUMS.sig` và `vpshub-agent-linux-<arch>` từ GitHub Releases.
4. Xác minh chữ ký Ed25519 bằng public key tin cậy (`EMBEDDED_RELEASE_PUBKEY` trong `install.sh` hoặc `--pubkey`) và đối chiếu SHA-256.
5. Yêu cầu nhập `registrationToken` qua prompt ẩn (`stty -echo`), không lưu vào shell history hay log.
6. Tạo tài khoản `vpshub-agent`, cài `vpshub-agent.service`, bật & khởi động dịch vụ, rồi kiểm tra kết nối Backend (`health`) và trạng thái MQTT.

## Cập nhật, cài lại, gỡ và môi trường local

- **Cập nhật phiên bản mới:** `sudo sh /tmp/vpshub-install.sh --update` (hoặc `sudo sh ./update.sh <version>`).
- **Cài lại / đăng ký lại:** `sudo sh /tmp/vpshub-install.sh --reinstall`.
- **Gỡ cài đặt:** `sudo sh /tmp/vpshub-install.sh --uninstall` (thu hồi credential trên Backend và giữ lịch sử task).
- **Local / Self-hosted:** Truyền `--backend <url>` (hỗ trợ `http://localhost:3002` / `http://127.0.0.1:3002`), `--releases <url>`, `--version <ver>`, `--pubkey <path>` hoặc biến môi trường `VPSHUB_BACKEND`, `VPSHUB_RELEASES`, `VPSHUB_VERSION`, `VPSHUB_RELEASE_PUBKEY`.

## Chuẩn bị release & Public Key

1. Build và ký theo [quy trình phát hành](AGENT_UPDATE.md#phát-hành-có-chữ-ký). Public key Ed25519 của VPSHub đã được nhúng trong `agent/scripts/install.sh` và `frontend/public/install.sh`.
2. Tạo GitHub Release dạng draft với tag `v<version>` trỏ tới commit phát hành. Đính kèm đủ bốn file từ `agent/dist/` gồm `vpshub-agent-linux-amd64`, `vpshub-agent-linux-arm64`, `SHA256SUMS` và `SHA256SUMS.sig`.
3. Publish release, kiểm tra các URL tải asset hoạt động không cần đăng nhập, rồi xác minh `https://vps.huuha.tech/install.sh` đã phục vụ bản installer chứa khóa thật. Lệnh cài đặt vẫn dùng nguyên URL này.

| Đường dẫn trên VPS | Mục đích |
| --- | --- |
| `/usr/local/bin/vpshub-agent` | Binary Agent đã xác minh chữ ký |
| `/etc/vpshub-agent/agent.env` | `VPSHUB_BACKEND` và `VPSHUB_RELEASES` |
| `/etc/vpshub-agent/release.pub` | Public key Ed25519 tin cậy |
| `/var/lib/vpshub-agent/identity.json` | Credential riêng, mode `0600` |
| `/etc/systemd/system/vpshub-agent.service` | Unit systemd |
