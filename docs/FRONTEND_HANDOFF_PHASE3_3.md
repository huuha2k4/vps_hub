# Bàn giao Frontend Phase 3.3

File Manager độc lập và tab VPS dùng chung component. Backend gửi `archiveManagerSupported` qua API Agent hiện có. Toolbar và menu mục dùng capability đó cùng quyền từ kết quả File Manager. Tác vụ archive chạy độc lập với duyệt thư mục và chỉ làm mới thư mục cha đích khi thành công.

Panel góc dưới hiển thị trạng thái Agent thực tế. Khi chuyển VPS hoặc rời component, trình duyệt ngừng theo dõi tác vụ. Agent có thể tiếp tục thao tác trên VPS. Nút hủy dùng cho tác vụ còn trong hàng đợi. Trang /help có mục Nén và giải nén.

Upload và download chỉ hiện khi Backend trả `fileTransferAvailable`. Toolbar hỗ trợ file/thư mục, kéo thả, thư mục đích và ba chính sách xung đột. Tiếp tục trong cùng màn hình gửi lại các part chưa xác nhận của phiên hiện tại. Download file hoặc ZIP dùng liên kết native. Hủy tác vụ đang chạy chờ Agent xác nhận trước khi hiển thị đã hủy. Xem [File Transfer API](FILE_TRANSFER_API.md).
