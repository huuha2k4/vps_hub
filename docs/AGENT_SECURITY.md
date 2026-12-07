# Bảo mật VPSHub Agent

Phase 2.2 bổ sung broker TLS, credential theo Client ID và ACL subscribe chính xác một wake topic. PostgreSQL vẫn kiểm tra Agent mỗi lần claim qua MQTT transport và mỗi lần submit result. Xem [quy trình cấp, xoay và thu hồi credential](MQTT_SECURITY.md).

- Agent sử dụng HTTPS outbound, kiểm tra chứng thư và từ chối redirect. Token enrollment ngẫu nhiên 48 byte, hiệu lực 15 phút, tiêu thụ một lần trong transaction. Backend lưu SHA-256 của token và credential Agent. Token cấp qua secret prompt hoặc stdin, không truyền qua tham số dòng lệnh.
- Người dùng dùng JWT. Agent dùng bearer credential riêng và chỉ truy cập tác vụ thuộc đúng VPS, Agent ID và lease hiện tại. Kết quả đã dùng lease cũ bị từ chối. Người dùng chỉ đọc và sửa VPS của mình. Audit ghi sự kiện cấp mã, đăng ký, enqueue, hoàn tất và thu hồi mà không ghi token.
- Service chạy bằng user riêng, không có capability, bật `NoNewPrivileges` và bảo vệ ghi filesystem hệ thống. Credential file mode 0600 trong thư mục state mode 0700. Script dùng root để cài binary đã xác thực và quản lý unit. Agent tự dừng khi bị từ chối credential, và systemd không tự lặp lại trong trường hợp đó.
- Executor dùng năm action cố định, body rỗng và timeout riêng. Phiên bản phần mềm được đọc qua executable và đối số cố định. Phát hiện PM2 dùng metadata package để tránh kích hoạt daemon. Process collector chỉ đưa tên, PID, UID hoặc username, trạng thái và metrics. Port collector chỉ báo PID khi tài khoản service được phép đọc.
- Release manifest ký Ed25519, binary kiểm tra SHA-256 và phiên bản. `update.sh` dùng release base do người vận hành đặt và có rollback. Release key production và quyền phát hành thuộc quy trình vận hành riêng.
- Polling nghỉ theo backoff khi Backend lỗi. Metrics lưu bản cuối trên mỗi VPS. Các nhánh lỗi API dùng mã công khai; dữ liệu request có credential không được đưa vào log.

## Cache quyền Phase 2.1

Redis chỉ giữ SHA-256 của bearer trong key và Agent ID, Server ID, phiên bản, deadline trong state. Thu hồi commit PostgreSQL trước rồi đặt tombstone Redis. Lua kiểm tra tombstone trước khi nạp cache, kể cả khi xác thực PostgreSQL đã bắt đầu trước lúc thu hồi. Redis mất dữ liệu có thể làm mất tombstone. Nếu thao tác cập nhật Redis thất bại hoặc stale read rất hẹp xảy ra qua một lần flush, cache chỉ có thể chấp nhận poll rỗng hoặc heartbeat tới deadline đã đặt từ trước khi đọc PostgreSQL, mặc định tối đa 30 phút và cấu hình tối đa 60 phút. Reconciliation thường phát hiện sớm hơn. Claim luôn kiểm tra Agent đang hoạt động, VPS, ID và credential hash dưới khóa PostgreSQL. Result và revoke xác thực từ PostgreSQL. Agent đã thu hồi không lấy lease mới và không ghi kết quả.

Nếu Redis gián đoạn, poll/heartbeat trả 503 kèm Retry-After. Source quyền và tác vụ vẫn nằm trong PostgreSQL. Agent và frontend chỉ nhận response của Backend.

Các phase cần quyền cao có thể tách helper systemd riêng theo từng action đã duyệt. Hợp đồng cho helper cần xác thực caller, đối số cố định và audit riêng. Unit Agent hiện tại giữ quyền đọc và capability rỗng.
