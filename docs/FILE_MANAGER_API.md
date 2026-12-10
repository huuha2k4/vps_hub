# File Manager API

Trình duyệt dùng JWT người dùng và header `X-CSRF-Protection: 1` theo cấu hình hiện tại. Agent dùng credential riêng. Mọi URL dưới đây có tiền tố `/api`.

| Method và path | Kết quả |
| --- | --- |
| `GET /servers/:id/agent` | Thêm `fileManagerSupported` và `fileManagerAvailable`. Cờ khả dụng cho biết Redis đã được cấu hình. |
| `POST /servers/:id/files/tasks` | HTTP 202 cùng trạng thái task. Body gồm `action`, UUID v4 `requestId` và `input`. |
| `GET /servers/:id/files/tasks/:taskId` | Trạng thái, mã lỗi và `result` khi thành công. Kết quả hết hạn trả HTTP 410. |
| `POST /agent/tasks/poll` | Cơ chế claim hiện có. Agent đủ phiên bản nhận task tệp với lease hiện hành. |
| `POST /agent/file-tasks/:taskId/result` | Body gồm `leaseToken`, `status` và một trong `result` hoặc `errorCode`. Giới hạn JSON riêng 2 MiB, các endpoint thông thường giữ 16 KiB. |

| Action | Input | Result |
| --- | --- | --- |
| `FILE_ROOTS` | `{}` | `{ roots: [{ id, mode }] }` theo thứ tự cấu hình, tối đa 8 alias |
| `FILE_LIST` | `{ root, path, page?, limit?, search?, hidden?, sort? }` | `{ directory, entries, total }` |
| `FILE_STAT` | `{ root, path }` | `{ entry }` |
| `FILE_READ` | `{ root, path }` | `{ entry, content }` UTF-8 |
| `DIRECTORY_CREATE` | `{ root, path, name }` | `{ entry }` |
| `FILE_CREATE` | `{ root, path, name, content? }` | `{ entry }` |

`root` là alias chữ thường, `path` tương đối so với alias (chuỗi rỗng chỉ thư mục gốc). `FILE_LIST` mặc định trang 1, 30 mục, tên tăng dần và ẩn dotfile. `limit` tối đa 50, `sort` nhận `asc` hoặc `desc`, `search` là chuỗi con của tên. Khi tạo, `path` chỉ thư mục cha. Entry có `name`, `path`, `type`, `size`, `modifiedAt`, `mode`, `owner`, `group`, `hidden`, `readable` và `writable`. Hai trường owner/group trả UID/GID dạng chuỗi.

Dùng cùng `requestId` khi gửi lại cùng một yêu cầu. Mã cũ luôn trỏ về task cũ, kể cả khi dữ liệu Redis đã hết hạn. Khi input cũ còn trong Redis, dùng khác input hoặc dùng khác action trả `FILE_REQUEST_CONFLICT`. Task chưa claim hết hạn sau 10 phút. Một thao tác có ngân sách xử lý Agent 15 giây và cộng 30 giây để gửi kết quả trước khi lease hết hạn.

| Mã hoặc trạng thái | Ý nghĩa |
| --- | --- |
| `404` | VPS hoặc task nằm ngoài quyền sở hữu, hoặc tài nguyên không tồn tại. |
| `409` | Agent offline, disabled, thu hồi, cần nâng cấp, hoặc lease và mã idempotency xung đột. |
| `410 FILE_RESULT_EXPIRED` | Kết quả tạm đã hết hạn. |
| `429` | Hàng đợi hoặc giới hạn tần suất đã đầy. |
| `503` | Redis tạm thời không khả dụng. |
| `FILE_FORBIDDEN`, `FILE_ALREADY_EXISTS`, `FILE_BINARY`, `FILE_TOO_LARGE`, `FILE_CHANGED` | Kết quả lỗi do Agent, trả trong trạng thái task. |
| `FILE_WRITE_OUTCOME_UNKNOWN` | Đã cấp lease ghi và không nhận được kết quả. Làm mới thư mục trước khi tạo lại. |

## Thao tác nâng cao với Agent v0.5.0

Backend tiếp tục dùng các endpoint trên. `GET /servers/:id/agent` trả thêm `advancedFileManagerSupported`. `FILE_LIST` từ v0.5.0 cung cấp `actions: { edit, copy, change, destination }` trên entry và thư mục đang mở. Các cờ phản ánh quyền quan sát được tại thời điểm liệt kê. Agent kiểm tra lại quyền, trạng thái filesystem và cây con khi chạy task.

| Action | Input | Result |
| --- | --- | --- |
| `FILE_EDIT` | `{ root, path }` | `{ entry, content, revision }` |
| `FILE_SAVE` | `{ root, path, content, revision }` | `{ revision }` mới |
| `FILE_RENAME`, `FILE_DUPLICATE` | `{ root, path, destination }`, cùng thư mục cha | `{ count: 1 }` |
| `FILE_ARCHIVE_CREATE` | `{ root, paths, destination, format }`, tối đa 20 mục nguồn, định dạng `zip`, `tar`, `tar.gz`, `tgz` | `{ count: 1 }` |
| `FILE_ARCHIVE_EXTRACT` | `{ root, path, destination }`, `destination` là thư mục mới | `{ count: 1 }` |

Archive dùng Agent v0.6.0 có `archiveManagerSupported`. Task có ngân sách 900 giây kể từ khi Agent xử lý. `DELETE /servers/:id/files/tasks/:taskId` hủy tác vụ archive còn PENDING của owner hoặc gửi yêu cầu hủy cho Agent khi đã claim. Xem [Archive Manager](ARCHIVE_MANAGER.md) để biết ngân sách dữ liệu và quy tắc công bố đích.
| `FILE_COPY`, `FILE_MOVE` | `{ root, path, destination }`, cùng workspace và mount | `{ count: 1 }` |
| `FILE_DELETE` | `{ root, paths }`, từ 1 đến 20 đường dẫn | `{ count }` |

`destination` chỉ đến tên đích đầy đủ, tương đối với workspace. Tên đích đã tồn tại trả `FILE_ALREADY_EXISTS`. Lưu cần revision của lần mở gần nhất và nội dung UTF-8 tối đa 64 KiB. Khi nhận `FILE_CHANGED`, giữ nội dung đang chỉnh sửa để đối chiếu với phiên bản hiện tại. Giới hạn JSON gửi task là 512 KiB. Danh sách được sắp theo nhóm thư mục rồi đến tệp, dùng natural sort trong từng nhóm trước khi cắt trang ở Agent.

`FILE_OPERATION_LIMIT` báo vượt ngân sách đệ quy. `FILE_PARTIAL_FAILURE` báo một phần thao tác xóa đã thực hiện. Nếu gặp hai kết quả `FILE_PARTIAL_FAILURE` hoặc `FILE_WRITE_OUTCOME_UNKNOWN`, trước hết làm mới và kiểm tra dữ liệu thực tế.
