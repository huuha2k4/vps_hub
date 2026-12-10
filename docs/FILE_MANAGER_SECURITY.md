# Cấp quyền File Manager trên Linux

Agent đọc `/etc/vpshub-agent/file-roots.json` cho từng thao tác. File cấu hình phải là regular file thuộc root, có quyền đọc cho nhóm Agent và chỉ root được sửa. Danh sách mặc định rỗng. Workspace nên nằm dưới cha ổn định do root quản lý, trên filesystem cục bộ. Giữ quyền đổi tên hoặc di chuyển workspace ngoài phạm vi user không tin cậy. Dữ liệu hay thay đổi nên đặt ở workspace chuyên dụng với ranh giới filesystem riêng nếu có thể.

## Full Filesystem Access

Chế độ này yêu cầu Agent v0.4.1 trở lên. Agent v0.4.0 từ chối cấu hình workspace có `path` là `/`. Trên bản hỗ trợ, chạy `sudoedit /etc/vpshub-agent/file-roots.json` và thêm `"fullFilesystem": true` vào object JSON hiện có. Có thể giữ danh sách `roots` để trở lại chế độ workspace sau này. Ví dụ tối thiểu:

```json
{
  "fullFilesystem": true
}
```

```sh
sudo chown root:vpshub-agent /etc/vpshub-agent/file-roots.json
sudo chmod 0640 /etc/vpshub-agent/file-roots.json
```

Mở lại tab File Manager để lấy root `/filesystem`, alias của `/` trong mount namespace của Agent. Đổi `fullFilesystem` thành `false` hoặc bỏ trường này để khôi phục cấu hình workspace khi thao tác tiếp theo bắt đầu. Nếu cần thu hồi cả thao tác đang chạy, dừng service trước khi sửa cấu hình.

Agent dùng quyền Linux và sandbox systemd đang có. `ProtectSystem=strict` giữ phần lớn hệ thống chỉ đọc. Khi cần tạo mục ở một vị trí sandbox đang khóa, dùng `ReadWritePaths=/đường/dẫn/cụ/thể` trong drop-in cho thư mục Agent đã có quyền Linux. `ProtectHome=yes` mặc định ẩn home. Khi thực sự cần đọc home, quản trị viên có thể đặt `ProtectHome=read-only` trong drop-in, vẫn giữ quyền truy cập Linux của user dịch vụ. Giữ `User=vpshub-agent`, `NoNewPrivileges=yes` và capability rỗng. [Tài liệu systemd trên Ubuntu](https://manpages.ubuntu.com/manpages/noble/man5/systemd.exec.5.html)

Full Filesystem Access chặn cây xác thực và hệ thống như `/etc`, `/root`, `/run`, `/boot`, journal/log, state và cấu hình Agent, cùng `/proc`, `/sys`, `/dev`. Kể cả khi Agent có đường dẫn identity tùy chỉnh, đường dẫn đó và đích đã resolve bị loại. Tên credential phổ biến và marker khóa riêng trong preview văn bản cũng được chặn. Quy tắc theo tên và marker không nhận diện được mọi bí mật trong file có tên hoặc định dạng tùy ý. Đặt các bí mật như vậy ngoài quyền đọc của user Agent hoặc dùng workspace giới hạn.

Agent có thể đi vào filesystem dữ liệu cục bộ thông dụng nếu mount đủ điều kiện. Agent kiểm tra mount ID của descriptor, nguồn và đích trong `mountinfo`. Bind mount đổi cây, mount trùng nguồn, filesystem đặc biệt và mount không xác minh được bị từ chối. Remount cùng backing path phục vụ sandbox systemd vẫn chịu quyền hiệu lực. Symlink hiện metadata nếu được phép và không được đi theo. Các kernel thiếu kiểm tra mount ID sẽ báo lỗi thay vì nới quy tắc. [Linux mountinfo](https://man7.org/linux/man-pages/man5/proc_pid_mountinfo.5.html)

## Workspace giới hạn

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

Từ v0.4.2, khi `openat2` trả `ENOSYS` (ví dụ do `RestrictSUIDSGID=yes`), Agent mở từng thành phần với `openat` và `O_NOFOLLOW`, đối chiếu đường dẫn của descriptor qua procfs và kiểm tra mount ID. Giữ nguyên các quy tắc chặn symlink và mount. Nếu không xác minh được descriptor hoặc mount thì từ chối thao tác. [Tài liệu systemd](https://www.freedesktop.org/software/systemd/man/262/systemd.exec.html)

## Quyền ghi nâng cao trong v0.5.0

Các thao tác nâng cao dùng cùng sandbox trong cả hai chế độ. Với `ProtectSystem=strict`, workspace như `/opt/projects` thường chỉ đọc cho đến khi quản trị viên cấu hình đúng một `ReadWritePaths` cho vùng dự án đã được cấp quyền Linux. Chọn thư mục cha do root hoặc Agent sở hữu, có quyền ghi dành cho chủ sở hữu. Agent từ chối thư mục cha cho group/other ghi và từ chối cây có chủ sở hữu không tin cậy. Tổ tiên kiểu sticky như `/tmp` chỉ được đi qua khi cây con thuộc root hoặc Agent.

`FILE_SAVE` áp dụng cho regular file UTF-8 do Agent sở hữu, có quyền đọc/ghi hiệu lực, một hard link, không có xattr, ACL hoặc mode đặc biệt. Agent giữ mode và GID của file, ghi vào staging riêng rồi trao đổi nguyên tử với file hiện tại và kiểm tra inode bị thay thế. Nếu có xung đột và chưa thể rollback an toàn, Agent giữ bản bị thay thế trong staging riêng, trả `FILE_WRITE_OUTCOME_UNKNOWN` và để quản trị viên kiểm tra qua SSH. Revision bắt được thay đổi trước lần lưu. Tiến trình cùng UID hoặc root giữ descriptor ghi của inode cũ có thể tiếp tục ghi vào inode cũ sau lần trao đổi. Với tệp được ứng dụng liên tục cập nhật, phối hợp việc ghi ở cấp ứng dụng.

Rename, copy, move, duplicate và delete giữ trong cùng workspace. Copy và move từ chối sang mount khác. Các thao tác đệ quy kiểm tra trước thư mục gốc, vùng hệ thống, credential, symlink, hard link, file đặc biệt, mount và tối đa 1.000 mục, sâu tối đa 32 thành phần. Copy giới hạn 64 MiB, dùng mode chỉ chủ Agent truy cập tại đích và kiểm tra marker khóa riêng phổ biến. Lượt xóa có tối đa 20 mục đã chọn. Ngân sách thực thi Agent là 15 giây. Một lỗi Linux ở giữa lượt xóa có thể để lại kết quả một phần. Hãy kiểm tra lại thư mục khi gặp lỗi từng phần hoặc hết lease.

Kiểm thử Phase 3.2 chạy trên hai VM QEMU Ubuntu 24.04.5 và 26.04.1, mỗi VM dùng kernel Ubuntu và systemd PID 1. Với cấu hình sandbox hiện tại, user dịch vụ duyệt được `/` và được báo chỉ đọc ở `/opt/phase32/work`. Một unit thử riêng thêm đúng `ReadWritePaths=/opt/phase32/work` đã lưu, sao chép, di chuyển, phát hiện revision cũ và xóa nhiều mục. Vùng ngoài workspace vẫn chỉ đọc. Cả hai unit trên mỗi VM nhận `ENOSYS` từ `openat2` và chạy qua fallback `openat`.

## Administrator từ v0.5.1

Profile Administrator được chọn trong menu installer hoặc bằng `--mode admin` trên VPS đã cài. Unit chạy dưới root với cờ cục bộ `--administrator`, mở quyền ghi filesystem host và quyền truy cập home. Unit chỉ giữ `CAP_CHOWN`, `CAP_DAC_OVERRIDE` và `CAP_FOWNER`. Các giới hạn `NoNewPrivileges`, bảo vệ kernel, module và cgroup, cùng `RestrictSUIDSGID` vẫn được áp dụng. Backend tiếp tục gửi các task File Manager có sẵn thông qua luồng xác thực và lease hiện tại. Báo cáo quyền Agent gửi lúc khởi động chỉ phục vụ hiển thị. Quyền của Agent chỉ thay đổi khi quản trị viên chọn profile ở máy VPS.

Profile này hiển thị `/` với quyền đọc/ghi hiệu lực. Agent vẫn chặn xóa root, đường dẫn xác thực, cấu hình và binary Agent, cấu hình systemd, filesystem ảo, symlink và mount không được xác minh. Các thư mục cho mọi người ghi và thiếu sticky bit, file có hard link, file đặc biệt, file chỉnh sửa có xattr hoặc mode đặc biệt, cùng thao tác đệ quy vượt ngân sách vẫn bị chặn. Lưu nguyên tử giữ UID, GID và mode của tệp thường được thay thế. Dữ liệu mới do root tạo thuộc root.

Chế độ Administrator cho phép tài khoản sở hữu VPS qua Backend sửa nhiều dữ liệu hệ thống bằng quyền root. Bảo vệ tài khoản VPSHub và Backend là một phần của bảo vệ VPS. Profile non-root tiếp tục phù hợp khi chỉ cần truy cập workspace đã cấp.

Để chẩn đoán một task lỗi, chạy `journalctl -u vpshub-agent -n 100 --no-pager`. `delivered=true` báo Backend đã nhận bản tin kết quả. Xem `status` và `error_code` để biết kết quả thao tác. Bản ghi `file task diagnostic` kèm bước lỗi (`stage`) và nguyên nhân (`cause`) đã chuẩn hóa, không chứa đường dẫn, payload, nội dung tệp hay credential.

Agent chặn các cây hệ thống và tên credential phổ biến, gồm identity/MQTT của Agent, `.ssh`, `.aws` và khóa riêng thông dụng. Standard tiếp tục ẩn và chặn `.env` cùng `.env.*`, với ngoại lệ `.env.example`. Từ v0.5.2, Administrator có thể quản lý các tệp `.env` của dự án theo quyền hiệu lực. Bật hiển thị tệp ẩn để thấy chúng trong danh sách. Agent tạo tệp `.env` mới với mode `0600` và giữ owner cùng mode hiện có khi lưu. Việc liệt kê chỉ đọc metadata. Nội dung được gửi khi người dùng chủ động mở, tạo tệp có nội dung hoặc lưu. Trình chỉnh sửa giữ nội dung trong bộ nhớ và Backend dùng Redis tạm thời theo TTL hiện có. Kết quả tác vụ được trả với `Cache-Control: no-store`.

Đặt credential hệ thống ngoài mọi workspace. Tệp tên tùy ý bên trong workspace vẫn có thể chứa bí mật, nên quản trị viên chịu trách nhiệm chọn phạm vi. Khả năng đọc/ghi hiển thị dựa trên quyền của Agent tại thời điểm stat. Một thao tác đang thực hiện giữ descriptor của inode đã mở, vì vậy việc thu hồi chính sách hoặc chuyển thư mục từ phía quản trị cần phối hợp dừng Agent nếu đòi hỏi ranh giới tức thì.
