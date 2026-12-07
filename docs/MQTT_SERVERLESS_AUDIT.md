# VPSHub Phase 2.2.1 — kiểm thử dịch vụ miễn phí

Báo cáo bên dưới ghi lại kết quả và quyết định của Phase 2.2.1–2.2.2 khi yêu cầu broker default deny trên toàn bộ không gian topic. Mô hình cá nhân hiện có profile opt-in riêng với giới hạn đã ghi nhận. [MQTT single-owner](MQTT_SINGLE_OWNER.md)

Kiểm thử trực tiếp EMQX Cloud Serverless Free tại Asia-Pacific và Upstash Redis Free cấu hình tại Singapore ngày 07/12/2026. Backend và dữ liệu tác vụ dùng PostgreSQL 17 cô lập. Các tài khoản MQTT tạo riêng cho phép thử được dọn sau thử nghiệm. Sau khi quản trị viên xác nhận, hai username Console `vpshub-cloud-a` và `vpshub-cloud-b` cũng đã được thu hồi. Broker trả 404 khi đọc lại user và ACL, đồng thời từ chối cả hai mật khẩu cũ khi kết nối qua TLS.

## EMQX Cloud thực tế

| API deployment theo đường dẫn sau `/api/v5` | Kết quả đã quan sát |
| --- | --- |
| `GET /clients`; `GET /clients/{clientid}` | HTTP 200 cho danh sách và khi đọc phiên test đang online. Client ID chưa tồn tại trả 404 `CLIENTID_NOT_FOUND`. |
| `DELETE /clients/{clientid}` | HTTP 204 với phiên đang kết nối. Dùng được để buộc đăng nhập lại sau đổi mật khẩu hoặc thu hồi. |
| `GET /subscriptions`; `GET /clients/{clientid}/subscriptions` | Danh sách trả 200. Client ID chưa tồn tại trả 404 `CLIENTID_NOT_FOUND`. |
| `POST /clients/{clientid}/subscribe`; `POST /clients/{clientid}/unsubscribe` | Route nhận lệnh và trả `CLIENTID_NOT_FOUND` với client giả lập không tồn tại. Tài liệu cũng công bố hai biến thể bulk. |
| `POST /publish` | HTTP 202 khi không có subscriber. HTTP 200 khi Agent nhận được wake QoS 1 qua TLS. REST phù hợp với request Vercel; không cần thêm kết nối publisher MQTT ngắn hạn. |
| `GET`, `POST /authentication/password_based:built_in_database/users`; `PUT`, `DELETE .../users/{username}` | HTTP 200 đọc danh sách, 201 tạo, 200 xoay mật khẩu, 204 xóa user. Mật khẩu cũ và credential đã thu hồi bị từ chối khi kết nối lại. |
| `GET`, `POST /authorization/sources/built_in_database/rules/users`; `GET`, `PUT`, `DELETE .../rules/users/{username}` | HTTP 200 đọc, 204 tạo, sửa và xóa ACL thử. Đã kiểm tra thứ tự rule với username được tạo bằng Console. |
| `GET /authorization/sources/built_in_database/rules/clients` | HTTP 200 đọc danh sách với key hiện có. |
| `GET /authentication`; `GET /authorization/settings`; `GET /authorization/sources` | HTTP 403 với deployment key đã cấu hình. Ba endpoint kiểm tra policy mà chế độ Automatic hiện có yêu cầu không truy cập được. |
| HTTP Authentication/Authorization bên ngoài, công tắc Whitelist Mode của broker | Tài liệu loại trừ Serverless. Không tìm được cách cấu hình `no_match=deny` thực sự trên deployment đã kiểm tra. |

Một lượt probe dồn nhiều request nhận HTTP 429. Các lượt probe CRUD chạy có giãn cách hoàn thành. Tài liệu công khai của Serverless liệt kê Client Management, Subscription Information và Message Publishing. Các kết quả CRUD ngoài danh sách công khai ở trên là quan sát của deployment và key hiện tại, cần xác minh lại khi đổi key hoặc loại deployment. [Serverless Deployment API](https://docs.emqx.com/en/cloud/latest/api/serverless.html) · [Deployment API key permissions](https://docs.emqx.com/en/cloud/latest/api/deployment_manage.html) · [Default Authorization](https://docs.emqx.com/en/cloud/latest/deployments/default_authz.html) · [Extended Authorization](https://docs.emqx.com/en/cloud/latest/deployments/custom_authz.html)

## Quyết định về provisioning

- **Automatic trên EMQX tự host.** Giữ nguyên quy trình kiểm tra authenticator theo Client ID, một built-in authorization source, `no_match=deny` và cache ACL tắt. Backend tự cấp, xoay và thu hồi danh tính riêng theo Agent. Đây là đường MQTT hiện hành.
- **Manual trên Cloud Serverless.** Phiên thử TLS 1.3 với credential riêng đã nhận wake qua REST, xoay mật khẩu, reconnect và thu hồi. Hai username tạo bằng Console cũng đã qua phép thử topic của mình, từ chối topic Agent khác, wildcard thông thường và publish bằng Agent credential sau khi bổ sung ACL còn thiếu và đặt Allow chính xác lên trước Deny. Tuy nhiên, broker vẫn cấp quyền subscribe cho một topic ngoài phạm vi thuộc nhóm tên bắt đầu bằng `$` dù có rule deny mặc định bằng wildcard. Vì broker chấp nhận một subscription ngoài topic được cấp, chế độ Manual chưa đáp ứng tiêu chí của VPSHub và bản thử không được giữ trong runtime. [MQTT Topic Filters](https://docs.oasis-open.org/mqtt/mqtt/v3.1.1/cos01/mqtt-v3.1.1-cos01.html) · [EMQX Default Authorization](https://docs.emqx.com/en/cloud/latest/deployments/default_authz.html)
- **Fallback Free.** Cấu hình `AGENT_TRANSPORT=mqtt` với hostname Serverless `*.emqxsl.com` chọn transport Redis khi cặp biến Upstash đã cấu hình. Trong profile cho phép chạy thiếu Redis, nó chọn PostgreSQL. `AGENT_TRANSPORT=redis` thể hiện rõ lựa chọn hiện tại. Giữ hành vi backoff và lease hiện có. Backend phát cảnh báo an toàn khi kích hoạt guard.
- **Lựa chọn miễn phí nếu cần MQTT.** EMQX tự host một node trên hạ tầng sẵn có, với TLS và deny-by-default, nếu đáp ứng điều kiện giấy phép BSL. Mosquitto với Dynamic Security cũng có thể giới hạn ACL theo Agent; Vercel cần một phương thức publish phù hợp vì Mosquitto không cung cấp deployment REST API của EMQX. Giai đoạn này giữ nguyên lựa chọn Upstash. [Giấy phép EMQX](https://www.emqx.com/en/content/license-faq) · [Mosquitto Dynamic Security](https://mosquitto.org/documentation/dynamic-security/)

## Upstash thực tế

REST HTTPS trả HTTP 200 cho PING, SET tạm có TTL, GET và TTL qua pipeline, EVAL và DEL khóa thử. Tích hợp Backend dùng cấu hình `REDIS_REST_URL` và `REDIS_REST_TOKEN`. Kịch bản opt-in `VPSHUB_UPSTASH_E2E=1` dùng namespace tạm để kiểm tra đăng ký, claim lease, enqueue và từ chối Agent sau thu hồi. Dữ liệu tác vụ thuộc database PostgreSQL test riêng. [Upstash Redis REST API](https://upstash.com/docs/redis/features/restapi)

## Kiểm chứng runtime

- **35/35 Backend test đạt** với Upstash thật, PostgreSQL test và kiểm thử Automatic riêng trên EMQX tự host. Bộ `go test -race ./...`, `go vet ./...` và build Linux của Agent 0.2.0 đạt.
- **Node standalone** chạy luồng đăng ký, lease và thu hồi qua Upstash. **Docker Compose** trả health `ok` và Swagger 200; **Vercel Node bundle** smoke test đạt trên máy local. Cả hai runtime sau đều ghi nhận guard chọn Redis khi dùng cấu hình Serverless. Vercel smoke test không phải một lần deploy.
- Bản thử Linux Agent 0.2.1 chỉ được dùng trong môi trường cô lập để kiểm tra luồng wake, reconnect, đổi mật khẩu và thu hồi trên Cloud. Sau khi xác định điểm chặn ACL, bản thử đã được bỏ. Agent phát hành trong workspace vẫn là 0.2.0.

## Phase 2.2.2 — đối chiếu chính sách và xác nhận wake hợp lệ

### Phạm vi của chính sách từ chối

Whitelist Mode áp dụng mặc định từ chối ở cấp bộ máy phân quyền. Tài liệu hiện tại chỉ liệt kê công tắc này cho Dedicated và Dedicated Flex từ EMQX 5.10. Serverless có Built-in Authorization theo username, Client ID và All Users; trang Console hướng dẫn thêm rule `Deny #` ở All Users trên các deployment không có công tắc. Rule theo topic filter có phạm vi khớp riêng. Phép thử Phase 2.2.1 đã ghi nhận SUBACK thành công cho một subscription ngoài phạm vi, nhưng chưa có bằng chứng client nhận PUBLISH ngoài quyền. [EMQX Default Authorization](https://docs.emqx.com/en/cloud/latest/deployments/default_authz.html) · [MQTT 5.0 §3.9 và §4.7.2](https://docs.oasis-open.org/mqtt/mqtt/v5.0/os/mqtt-v5.0-os.html)

| Nhóm | Ý nghĩa đối với điều kiện chấp nhận |
| --- | --- |
| Wildcard thường | MQTT quy định `#` và `+` ở đầu filter không khớp tên topic mở đầu bằng `$`. Phase 2.2.1 đã chặn wildcard thường và subscription trực tiếp vào topic Agent khác trong các ca đã đo. |
| `$SYS` | EMQX Cloud dành cho thông tin vận hành broker và yêu cầu cấp quyền riêng. VPSHub không cần cấp quyền này cho Agent. |
| `$share` | Shared subscription thay đổi cách phân phối bản tin cho các thành viên cùng nhóm. Phải bảo toàn giới hạn topic đích. Kết quả chặn shared subscription sang topic Agent khác ở Phase 2.2.1 chỉ áp dụng cho ca đã đo. |
| `$queue` và namespace mở rộng | Ý nghĩa phụ thuộc phiên bản và tính năng broker. Tài liệu EMQX Enterprise có phân quyền riêng cho Message Queue và MQTT Streams. Chưa có bằng chứng các tính năng đó và policy tương ứng khả dụng trên deployment Free đang dùng. |

Rule Deny dành riêng cho các namespace đã biết có thể làm lớp bảo vệ bổ sung. Tiêu chí bật MQTT là broker xác nhận từ chối tất cả yêu cầu không khớp quyền, kể cả namespace không được liệt kê, cùng quyền Subscribe chỉ trên topic được cấp cho mỗi Agent. [EMQX Cloud System Topics](https://docs.emqx.com/en/cloud/latest/connect_to_deployments/sys_topics.html) · [EMQX Cloud Shared Subscription](https://docs.emqx.com/en/cloud/latest/connect_to_deployments/shared_subscription.html) · [EMQX Security Checklist](https://docs.emqx.com/en/emqx/latest/guides/access-control/security-checklist.html)

### Kiểm tra Console và kết quả thực tế

Trong EMQX Cloud Console, mở deployment **Serverless Free** của VPSHub, vào **Access Control → Authorization** và kiểm tra thanh công cụ của trang **Client Authorization**. Tài liệu không liệt kê chế độ chuyển Blacklist sang Whitelist cho Serverless. Không cần áp dụng rule All Users toàn deployment cho phép thử này. Trước khi xem xét bật lại MQTT, cần EMQX xác nhận có chính sách mặc định từ chối thực sự trên chính deployment Free này. [Tài liệu thao tác Console](https://docs.emqx.com/en/cloud/latest/deployments/default_authz.html#authorization-mode)

Đã kiểm tra lại trực tiếp. `GET /authorization/settings`, `GET /authorization/sources` và `GET /authentication` đều trả HTTP 403. Ở phép thử wake hợp lệ, một username tạm dùng TLS subscribe đúng topic được cấp. REST publish trả HTTP 200, client nhận đúng nội dung với QoS 1 sau 56 ms tính từ lúc bắt đầu gọi publish trong một mẫu. User và ACL tạm đã được xóa và đều trả HTTP 404 khi đọc lại. Không thay đổi policy toàn broker.

Backend build thành công, test hồi quy cấu hình transport đạt, và cấu hình thực tế tiếp tục chọn Redis với Serverless guard đang bật. Dừng triển khai MQTT Cloud cho VPSHub tại đây. Giữ đường Redis và PostgreSQL đang có. Không thay đổi database ứng dụng, Frontend, gói dịch vụ hay production.
