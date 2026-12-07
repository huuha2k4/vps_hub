# VPSHub MQTT single-owner

Profile này dành cho một chủ sở hữu và một deployment EMQX Cloud Serverless dùng riêng cho wake của VPSHub. Backend nhận và lưu task trong PostgreSQL. Broker chỉ nhận sự kiện `task.ready` gồm ID sự kiện và timestamp. Tín hiệu dùng QoS 1, không retain và không mang lệnh, tham số tác vụ, credential, metric hay kết quả. Topic chứa ID định tuyến của Agent. [EMQX Publish API](https://docs.emqx.com/en/cloud/latest/api/publish_v5.html)

## Cấu hình

1. Dùng deployment Serverless Free dành riêng cho VPSHub. Trong **Access Control → Authorization**, tab **Client ID** để trống. Backend từ chối cấp credential khi có rule Client ID vì MQTT client tự cung cấp Client ID. Credential broker được Backend tạo tự động qua Deployment API và cấp qua HTTPS.
2. Dùng các biến broker hiện có và đặt `AGENT_TRANSPORT=mqtt`, `MQTT_SERVERLESS_SINGLE_OWNER=true`. Khi chưa bật opt-in, VPSHub chọn polling cho hostname Serverless. Đặt `AGENT_TRANSPORT=redis` khi cần chuyển rõ ràng về Upstash. [Các biến MQTT](MQTT_CONFIGURATION.md)
3. Dùng Agent Linux **0.2.1 trở lên** cho MQTT Cloud. Agent cũ tiếp tục polling. Bản mới dùng được file danh tính HTTPS hiện có. Việc phát hành binary hoặc cập nhật trên VPS thật theo quy trình riêng. Trong production, Backend luôn tắt đăng ký tài khoản công khai. [Quy trình cập nhật Agent](AGENT_UPDATE.md)

## Cách ly và giới hạn

Backend cấp mật khẩu ngẫu nhiên và Username ACL cho mỗi Agent. Rule cho phép Subscribe QoS 1 đúng topic của Agent đứng trước các rule từ chối. Khi xoay credential, Backend ngắt phiên MQTT của username tương ứng. Khi thu hồi, trạng thái và lease trong PostgreSQL được cập nhật trước thao tác với broker.

Agent chỉ nhận wake có đúng ba trường, giới hạn kích thước, từ chối retained và gộp tín hiệu liên tiếp. Mỗi lượt kiểm tra hàng đợi do wake kích hoạt cách lượt kiểm tra trước tối thiểu 5 giây trong cùng tiến trình. Nếu HTTPS đang backoff, wake không đẩy nhanh retry. Sau wake, Backend vẫn xác thực Agent bearer qua HTTPS và chỉ trả tác vụ đã có trong PostgreSQL, đúng Agent và đúng lease. Người gọi tạo tác vụ vẫn phải có quyền sở hữu VPS và chọn thao tác trong danh sách Backend cho phép.

**Giới hạn Free vẫn tồn tại.** Các ca kiểm thử xác nhận cách ly topic trong namespace thông thường của VPSHub. Serverless không cung cấp default deny thực sự đã xác minh được trên toàn bộ không gian topic. Gói này từng trả SUBACK cho subscription ngoài phạm vi ở nhóm tên bắt đầu bằng `$`; kết quả đó chưa chứng minh giao bản tin ngoài quyền. Không dùng chung deployment này với dịch vụ khác hoặc lưu dữ liệu nhạy cảm ở bất kỳ topic nào. Broker vẫn thấy metadata kết nối, ID định tuyến và thời điểm wake. Sự cố broker, mất credential MQTT hoặc giới hạn quota có thể làm chậm wake hoặc ảnh hưởng kết nối. Khi đó Agent vẫn có polling, đối soát và backoff. [Báo cáo giới hạn Free](MQTT_SERVERLESS_AUDIT.md) · [EMQX Default Authorization](https://docs.emqx.com/en/cloud/latest/deployments/default_authz.html)

## Kiểm thử

Kịch bản `VPSHUB_MQTT_SINGLE_OWNER_E2E=1` dùng EMQX Free và Upstash thật cùng PostgreSQL test trên loopback. Hai Agent thử nhận credential khác nhau. Broker từ chối khi một Agent subscribe trực tiếp topic wake thông thường của Agent kia. Một lần publish chứa trường tác vụ dư bị bỏ qua, và một cụm wake hợp lệ với queue rỗng chỉ tạo một lượt kiểm tra HTTPS, không tạo hoặc thực thi tác vụ. Tác vụ hợp lệ được xếp qua Backend với owner JWT rồi hoàn thành qua Agent. Kiểm thử cũng xác nhận người dùng không sở hữu VPS bị từ chối, và credential MQTT cũ hoặc bị thu hồi không đăng nhập lại được.

Bộ hồi quy đạt **36/36** gồm Cloud single-owner, fallback Upstash thật, broker tự host và kiểm tra môi trường production đóng đăng ký. Kiểm thử Go có race detector và `go vet` đạt. Backend local cổng 3002 được nạp lại với MQTT làm transport chính sau khi phép thử Cloud đạt. Database tác vụ trong kiểm thử là PostgreSQL cô lập.
