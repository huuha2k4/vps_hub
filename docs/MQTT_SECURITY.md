# Bảo mật MQTT của VPSHub

Serverless mặc định dùng polling. Profile single-owner cho phép chủ sở hữu chấp nhận giới hạn ACL của broker khi dùng một deployment chỉ dành cho wake. EMQX tự host tiếp tục yêu cầu policy mặc định từ chối. [Mô hình single-owner](MQTT_SINGLE_OWNER.md) · [Báo cáo kiểm thử Cloud](MQTT_SERVERLESS_AUDIT.md)

## Luồng cấp quyền

1. Agent enroll bằng registration token một lần, lưu danh tính HTTPS vào file quyền `0600` theo cơ chế hiện có.
2. Agent gọi `POST /api/agent/mqtt-credentials` với Agent bearer qua HTTPS. Backend xác thực Agent/Server ở PostgreSQL và dùng khóa Server để tuần tự hóa cấp quyền cùng thu hồi.
3. Backend kiểm tra broker có đúng Built-in Authentication theo Client ID và Built-in Authorization mặc định deny, không dùng cache ACL. Broker nhận một mật khẩu ngẫu nhiên 256 bit cho mỗi Agent và chỉ lưu verifier theo authenticator. Agent nhận credential mới qua response `Cache-Control: no-store` và giữ trong bộ nhớ.
4. Client ID gắn với namespace môi trường và UUID Agent. ACL chỉ cho subscribe QoS 1 chính xác `vpshub/v1/{environment}/agents/{agentId}/wake`. Các publish, topic của Agent khác và wildcard bị deny theo ACL và policy broker. Mật khẩu cũ mất hiệu lực khi xoay và kết nối cũ bị broker ngắt.
5. Thu hồi hoặc vô hiệu hóa Server cam kết PostgreSQL trước, hủy tác vụ đang mở và xóa credential/ACL trên broker, ngắt session, vô hiệu hóa Redis cache. Khi broker API lỗi, claim/result vẫn kiểm tra trạng thái đã thu hồi ở PostgreSQL. Lặp thao tác thu hồi trong Backend để thử lại dọn credential broker sau khi API phục hồi. 

## Dữ liệu qua dây

Agent yêu cầu MQTT TLS 1.2 trở lên, xác thực CA và hostname theo hệ thống. Backend gọi REST qua HTTPS, cấm redirect và dùng timeout 1,8 giây cho mỗi lệnh. Fixture local mới cho phép API HTTP tại loopback với `NODE_ENV=test`; Agent MQTT và Agent HTTPS trong fixture vẫn dùng TLS.

Wake có đúng `eventId`, `eventType: task.ready` và `timestamp`. Backend gửi QoS 1 và `retain=false`. Agent giới hạn payload 512 byte, schema chặt, chấp nhận thời gian từ 5 phút trước đến 30 giây sau, nhớ tối đa 128 event ID gần nhất và gộp tín hiệu trong bộ đệm một phần tử. Broker chỉ báo có việc. HTTPS vẫn cấp lease và chuyển action, timeout, result và audit về PostgreSQL.

## Presence và sự cố

Backend đọc trạng thái phiên qua REST khi mở chi tiết Server hoặc Agent. `ONLINE` là broker thấy thiết bị kết nối, `OFFLINE` là không có phiên và `UNKNOWN` là broker không trả lời được. `PENDING` và `DISABLED` đến từ trạng thái VPSHub. Timestamp trong PostgreSQL là lần tương tác HTTPS gần nhất được ghi nhận, không đổi theo MQTT keepalive.

LWT sẽ yêu cầu thêm topic publish/retain và cách tiêu thụ trạng thái trên Vercel. Phase này dùng API đọc session, cho phép khóa quyền publish của Agent. Đến khi broker phát hiện socket chết, trạng thái có thể còn ONLINE trong khoảng keepalive. Chỉ dùng kết quả tác vụ để biết thời điểm gần nhất quan sát được tình trạng VPS.

Broker API key chỉ nằm ở Backend. Giới hạn ingress quản trị và scope API key theo deployment. Với broker tự host, tắt listener không được sử dụng và bảo vệ Dashboard riêng. Khi nghi mất API key, xoay khóa quản trị ở broker và Backend. Khi nghi mất danh tính Agent, thu hồi Agent và cấp mã enroll mới. Credential, token và MQTT payload thô không xuất hiện trong debug logs. [EMQX TLS](https://docs.emqx.com/en/emqx/latest/network/emqx-mqtt-tls.html) · [Paho Go](https://eclipse.dev/paho/clients/golang/)
