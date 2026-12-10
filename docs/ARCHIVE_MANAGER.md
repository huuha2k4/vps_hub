# Archive Manager

Bản ứng viên Agent v0.6.0 bổ sung ZIP, TAR, TAR.GZ và TGZ. Chọn tệp/thư mục trong File Manager rồi chọn **Nén**. Đặt tên, định dạng và thư mục cha trong workspace. Với **Giải nén**, chọn archive và đặt tên thư mục mới dưới thư mục cha mong muốn. Có thể dùng thư mục cha hiện tại hoặc một thư mục khác trong cùng workspace.

Các mức giới hạn gồm 20 mục nguồn, 1.000 entry và thời gian task 15 phút. Giới hạn nội dung mặc định 1 GiB. Đặt `VPSHUB_ARCHIVE_MAX_MIB` từ 64 tới 4096 trong môi trường Agent qua systemd drop-in nếu cần thay đổi. Tệp archive đọc vào có thêm tối đa 8 MiB cho metadata. Archive vượt giới hạn giải nén hoặc tỷ lệ nén bị từ chối. Agent dùng bộ đệm giới hạn và kiểm tra dung lượng staging theo từng mục.

Thanh trạng thái báo đang chờ, đang chạy, hoàn thành, thất bại hoặc hủy. Sau khi claim, Agent kiểm tra yêu cầu hủy mỗi 5 giây và có thể dừng trước bước công bố. Backend không tự giao lại tác vụ ghi. Trạng thái Agent crash hoặc hết lease có thể cần kiểm tra thư mục trước khi thử lại. Kết quả chỉ xuất hiện sau bước công bố nguyên tử. Khi process kết thúc đột ngột, thư mục staging ẩn có thể còn trên VPS.

Administrator có thể nén hoặc giải nén .env dự án nếu đường dẫn hợp lệ. Standard vẫn dùng workspace, sandbox và quy tắc bảo vệ nội dung. Đích cần tên mới. Agent giữ tệp nguồn.
