# API truyền tệp Phase 3.3

File Manager bật giao diện truyền tệp khi API Agent trả `fileTransferAvailable`. Agent cần v0.6.0, Backend cần Redis và cấu hình R2. Các route dưới đây nằm dưới `/api` và dùng JWT kèm ownership.

| Thao tác | Metadata và kiểm tra |
| --- | --- |
| `POST /servers/:id/files/uploads` | `{ root, path, size, checksum, conflict }`. Chính sách gồm `skip`, `keep`, `overwrite`. Trả `{ id, partSize }`. |
| `GET /servers/:id/files/uploads/:uploadId/parts/:part` | Trả URL PUT cho đúng phần và kích thước, hiệu lực 5 phút. |
| `POST /servers/:id/files/uploads/:uploadId/complete` | Đối chiếu R2 ListParts và kích thước. Xếp task `FILE_IMPORT_R2`, cùng upload ID luôn tham chiếu cùng task. |
| `DELETE /servers/:id/files/uploads/:uploadId` | Hủy multipart trước khi giao tác vụ cho Agent. |
| `POST /servers/:id/files/downloads` | `{ requestId, input: { root, path } }` cho một tệp hoặc `{ requestId, input: { root, paths } }` cho ZIP. Xếp `FILE_EXPORT_R2`. |
| `GET /servers/:id/files/tasks/:taskId` | Trả trạng thái và kết quả chỉ cho owner. Download thành công trả URL, tên tệp, `size` và `checksum`. |
| `DELETE /servers/:id/files/tasks/:taskId` | Hủy trong hàng đợi hoặc ghi yêu cầu hủy cho Agent. `pending: true` báo đang chờ Agent xác nhận. |

Agent xác thực HTTPS và lease khi gọi `POST /agent/file-tasks/:id/control` với `{ leaseToken }`. Agent gọi mỗi 5 giây trong khi tác vụ archive hoặc R2 đang chạy. Agent v0.5.x giữ API cũ. API archive tại VPS xem [File Manager API](FILE_MANAGER_API.md).
