# File Manager Phase 3.1

Tab **Tệp & Thư mục** trên trang chi tiết VPS yêu cầu Agent ≥0.4.0 và Redis REST. Tab tải danh sách alias workspace khi mở, chọn workspace đầu tiên, sau đó tải cây con theo thao tác mở node. Nội dung preview nằm trong state của tab và viewer được tải khi cần. Đóng tab, đổi VPS hoặc đăng xuất sẽ hủy yêu cầu đang theo dõi và giải phóng state.

1. Backend xác thực JWT và ownership, kiểm tra phiên bản, vận hành và trạng thái kết nối Agent. Một Agent có tối đa ba thao tác tệp đang chờ hoặc giữ lease.
2. Backend tạo task và audit trong PostgreSQL, ghi tham số thao tác trong Redis trước khi commit. Tham số có TTL 720 giây. Namespace chứa ID tài khoản, VPS và task. MQTT chỉ gửi wake qua luồng có sẵn.
3. Agent claim qua HTTPS và nhận tham số cùng lease. Luồng MQTT, Redis và PostgreSQL hiện có tiếp tục quyết định lúc claim. Agent đọc allowlist trên máy khi nhận thao tác.
4. Agent gửi kết quả qua endpoint HTTPS riêng. Backend xác thực credential, Agent ID, VPS, lease và kiểu dữ liệu kết quả. PostgreSQL lưu trạng thái và mã lỗi, Redis giữ kết quả tối đa 180 giây.
5. Trình duyệt chỉ hỏi trạng thái khi có thao tác đang chờ. Tổng thời gian chờ tối đa 11 phút, khoảng hỏi tăng dần tới 30 giây. Khi dữ liệu tạm hết hạn, người dùng mở lại tệp hoặc thư mục.

Schema hiện tại hỗ trợ cả sáu action qua cột chuỗi `agent_tasks.action`. Phase này dùng `agent_tasks.payload = {}` và `result = NULL` cho task tệp. Snapshot monitoring giữ định dạng và luồng lưu trữ hiện tại. Khi Redis lỗi, File Manager báo lỗi. Monitoring và cơ chế claim tiếp tục dùng fallback hiện hành. Chọn kho tạm Redis giúp giới hạn thời gian lưu nội dung và thêm tối đa bốn lệnh Redis chuyên dụng trên đường đi thành công của một task.

Mỗi lượt liệt kê đọc tên ngay dưới thư mục, dừng ở 12.000 mục, sắp xếp tên và lấy metadata cho tối đa 50 mục của trang. Tên thay đổi trong lúc duyệt có thể làm dịch trang. Preview UTF-8 có hard limit 256 KiB và nội dung tạo file tối đa 2 KiB. Mỗi thao tác ghi được cấp tối đa một lease. Khi mất kết quả, giao diện hướng người dùng làm mới để kiểm tra.

Xem [API](FILE_MANAGER_API.md), [cấu hình Linux và giới hạn](FILE_MANAGER_SECURITY.md) và [benchmark](FILE_MANAGER_BENCHMARK.md).

## Phase 3.2

Backend và Agent phân luồng các thao tác nâng cao theo phiên bản v0.5.0. Agent cũ tiếp tục nhận các action đã hỗ trợ. Các action mới dùng cột `agent_tasks.action` hiện có và giữ một lease mỗi task ghi. PostgreSQL lưu trạng thái và audit theo ID, loại thao tác và kết quả. Redis giữ tham số, bản chỉnh sửa và kết quả tạm theo TTL 720/180 giây. MQTT đánh thức Agent, tiếp theo HTTPS xác thực để nhận task và nộp kết quả. Fallback kết nối, nhịp heartbeat và polling tiếp tục theo cấu hình hiện có.

Vùng bên phải dùng một editor tải theo nhu cầu cho cả chế độ đọc và sửa. Nội dung đã tải, revision và bản nháp của từng tab nằm trong bộ nhớ của phiên File Manager cho VPS đó. Chuyển tab hoặc quay lại danh sách giữ nguyên tab đang mở và không cần đọc lại tệp. Đổi VPS giải phóng nội dung và clipboard cũ. Khi lưu nội dung, File Manager chỉ làm mới metadata của thư mục hiện tại nếu nó chứa tệp vừa lưu. Các thao tác đổi cấu trúc thư mục vô hiệu hóa cache cây liên quan, các nhánh được tải lại khi mở. Thao tác ghi và xóa dùng yêu cầu rõ ràng của người dùng và tối đa một lần cấp lease.
