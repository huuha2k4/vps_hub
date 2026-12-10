# Bảo mật truyền tệp Phase 3.3

## Archive đã triển khai

Archive dùng quyền hiệu lực của Agent và kiểm tra lại từng mục. Bước quét loại cây bị bảo vệ, symlink, hard link, mount escape và tệp đặc biệt. Nội dung đọc để nén hoặc giải nén được kiểm tra marker khóa riêng. Output mới nằm trong staging riêng, được công bố với rename không ghi đè sau kiểm tra cuối. Dữ liệu do archive cung cấp không được dùng để cấp ownership, setuid hoặc setgid.

Giới hạn kích thước, số mục, đường dẫn, kích thước central directory ZIP và tỷ lệ nén kiểm soát tài nguyên. Go đọc bằng buffer giới hạn. Archive không qua Redis, PostgreSQL, MQTT hoặc Backend dưới dạng file payload.

## Truyền file qua R2

- Cấp URL ngắn hạn theo scope, tách token bucket khỏi Browser, Agent và log.
- URL S3 là bearer capability trong TTL. Chỉ cho hoàn tất một lần, giữ trạng thái bất biến sau khi xác minh. Không dùng ETag multipart thay cho SHA-256.
- Agent dùng thư mục staging riêng, kiểm tra lại quyền và xác minh kích thước cùng SHA-256. Hạch toán byte thực tế, request, số file và số phiên.
- Redis giữ metadata và khóa object nội bộ. URL ký được sinh khi cấp part hoặc claim task và không được ghi vào PostgreSQL, audit hay localStorage. Giới hạn scope và quota áp dụng sau xác thực.
- Xóa object upload khi nhận kết quả Agent. Download dùng URL còn thời hạn, lifecycle một ngày dọn object và multipart chưa hoàn thành. Tệp staging export đã unlink để process chết cũng được filesystem thu hồi.
- Với kết quả ghi chưa rõ, yêu cầu người dùng xác minh trước khi thử lại.

Chi tiết chính sách hiện tại xem [File Manager Security](FILE_MANAGER_SECURITY.md).
