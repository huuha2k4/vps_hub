# VPSHub Agent

Agent Go 0.2.1 cho Linux amd64 và arm64. Agent đăng ký và claim tác vụ qua HTTPS outbound. Nếu Backend bật MQTT, Agent nhận tín hiệu wake qua MQTT TLS. Tác vụ chỉ đọc chạy theo yêu cầu.

```sh
go test ./...
go vet ./...
sh scripts/build.sh
VPSHUB_IDLE_BINARY="$PWD/dist/vpshub-agent-linux-amd64" go test -v ./test
```

Chạy phép đo trên Linux amd64 hoặc dùng binary arm64 tương ứng. Binary build tĩnh dùng thư viện Eclipse Paho MQTT. Chạy kiểm thử HTTPS bằng Docker Desktop và PostgreSQL test riêng với `VPSHUB_AGENT_E2E=1`. Kiểm thử MQTT end-to-end với `VPSHUB_MQTT_E2E=1` chạy sau khi build Agent và khởi động fixture như trong hướng dẫn cấu hình.

- [Kiến trúc](../docs/AGENT_ARCHITECTURE.md)
- [Agent API](../docs/AGENT_API.md)
- [Cài đặt](../docs/AGENT_INSTALL.md)
- [Cập nhật và gỡ](../docs/AGENT_UPDATE.md)
- [Bảo mật](../docs/AGENT_SECURITY.md)
- [Cấu hình MQTT](../docs/MQTT_CONFIGURATION.md)
- [MQTT Cloud single-owner](../docs/MQTT_SINGLE_OWNER.md)
- [Benchmark MQTT](../docs/MQTT_BENCHMARK.md)
