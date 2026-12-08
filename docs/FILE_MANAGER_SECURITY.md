# Cấp quyền File Manager trên Linux

Agent đọc `/etc/vpshub-agent/file-roots.json` cho từng thao tác. File cấu hình phải là regular file thuộc root, có quyền đọc cho nhóm Agent và chỉ root được sửa. Danh sách mặc định rỗng. Workspace nên nằm dưới cha ổn định do root quản lý, trên filesystem cục bộ. Giữ quyền đổi tên hoặc di chuyển workspace ngoài phạm vi user không tin cậy. Dữ liệu hay thay đổi nên đặt ở workspace chuyên dụng với ranh giới filesystem riêng nếu có thể.

Ví dụ tạo một workspace mới. Nếu dùng thư mục dự án có sẵn, xác định chính xác UID/GID và chỉ cấp quyền cần thiết ở vị trí đó ngay trên VPS.

```sh
sudo install -d -o root -g vpshub-agent -m 0750 /opt/vpshub/workspaces
sudo install -d -o root -g vpshub-agent -m 2770 /opt/vpshub/workspaces/project
sudoedit /etc/vpshub-agent/file-roots.json
sudo chown root:vpshub-agent /etc/vpshub-agent/file-roots.json
sudo chmod 0640 /etc/vpshub-agent/file-roots.json
```

```json
{
  "previewBytes": 262144,
  "roots": [
    { "id": "project", "path": "/opt/vpshub/workspaces/project", "mode": "READ_WRITE" }
  ]
}
```

`READ_ONLY` chỉ cho phép duyệt, xem metadata và preview với quyền đọc Linux. `READ_WRITE` thêm quyền tạo mục mới, cần quyền ghi và traverse vào thư mục cha. Thiết lập systemd từ installer bật `ProtectSystem=strict`, nên workspace ghi cần drop-in tạo bằng `sudo systemctl edit vpshub-agent`.

```ini
[Service]
ReadWritePaths=/opt/vpshub/workspaces/project
```

Sau khi lưu, chạy `sudo systemctl daemon-reload` và `sudo systemctl restart vpshub-agent`. Kiểm tra `sudo -u vpshub-agent test -r /etc/vpshub-agent/file-roots.json`, quyền traverse từng thư mục và `systemctl is-active vpshub-agent`. Dùng systemd service account hiện tại để giữ sandbox và cấu hình kết nối.

Thu hồi bằng cách bỏ alias hoặc chuyển về `READ_ONLY`. Khi bỏ quyền ghi, gỡ đường dẫn tương ứng khỏi `ReadWritePaths` rồi restart Agent. Tắt hoặc thu hồi Agent từ VPSHub nếu cần chặn kết quả tại Backend ngay. Kết quả đã nhận bởi trình duyệt trước thời điểm thu hồi có thể vẫn xuất hiện tới khi đóng tab. Thu hồi quyền hệ điều hành cũng nên đi kèm việc kiểm tra group ACL cục bộ.

Linux mở descendant bằng descriptor và `openat2`, chặn symlink khi resolve, magic link và crossing mount. Symlink có thể xuất hiện dưới dạng metadata. Preview chỉ đọc regular inode có đúng một hard link, kiểm tra phiên bản inode, kích thước và nội dung sau khi đọc. Ghi mới dùng quyền `0640` cho file và `0750` cho thư mục, chịu umask và quyền kế thừa của thư mục cha. Ghi file hoàn chỉnh dùng `O_TMPFILE` và publish atomic qua `/proc/self/fd`. Hỗ trợ được kiểm tra qua Linux hiện đại có `openat2`, `faccessat2` và filesystem hỗ trợ `O_TMPFILE` cùng procfs. Filesystem hoặc kernel thiếu hỗ trợ trả lỗi và không có đường dẫn dự phòng nới quyền.

Agent chặn các cây hệ thống và tên credential phổ biến, gồm identity/MQTT của Agent, `.ssh`, `.aws`, `.env` và khóa riêng thông dụng. Đặt credential ngoài mọi workspace. Tệp tên tùy ý bên trong workspace vẫn có thể chứa bí mật, nên quản trị viên chịu trách nhiệm chọn phạm vi. Khả năng đọc/ghi hiển thị dựa trên quyền của Agent tại thời điểm stat. Một thao tác đang thực hiện giữ descriptor của inode đã mở, vì vậy việc thu hồi chính sách hoặc chuyển thư mục từ phía quản trị cần phối hợp dừng Agent nếu đòi hỏi ranh giới tức thì.
