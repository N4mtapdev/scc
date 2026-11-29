# Changelog

## 1.0.0

Phiên bản phát hành đầu tiên.

**Xử lý comment**
- Hỗ trợ JS/TS/JSX/TSX, CSS, SCSS/Less, HTML/Vue/Svelte (kể cả `<script>` và `<style>` bên trong): `//`, `/* */`, `<!-- -->`.
- Đọc từng ký tự, giữ nguyên chuỗi, template literal (kể cả `${}` lồng nhau) và regex (kể cả regex ngay sau `if (...)`); giữ `url(//...)` trong CSS/SCSS và comment điều kiện `<!--[if IE]>`.
- Giữ comment bản quyền (`/*!`, `@license`, `@preserve`) và comment theo mẫu (`--preserve TODO`, `/regex/`).
- Giữ nguyên kiểu xuống dòng CRLF/LF và BOM; `--preserve-lines` giữ số dòng, `--preserve-columns` giữ vị trí cột; tùy chọn xóa dòng trống.
- Chạy tuyến tính: file 5,5 MB với 300.000 comment mất khoảng 0,2 giây.

**An toàn**
- Từ chối ghi khi comment `/*` không đóng hoặc khi code `.js` hợp lệ bị lỗi cú pháp sau khi xóa (`--force` để bỏ qua); `--safe` bỏ qua cả file có cảnh báo; cảnh báo khi file mất quá 90% nội dung.
- Từ chối file nhị phân và file không phải UTF-8; ghi file nguyên tử (không bao giờ có file ghi dở).
- Backup `.bak` không bao giờ bị ghi đè; khôi phục theo phiên bằng mã băm SHA-256 (chặn file đã sửa sau khi xử lý), so sánh backup với file hiện tại, tiếp tục lần chạy dở.

**Giao diện tương tác**
- Menu mũi tên: chọn file (nhiều file bằng Space), cả thư mục, dán code, tải code từ URL, khôi phục, lịch sử và thống kê, kiểm tra môi trường, cài đặt.
- Lọc nhanh bằng `/` (không phân biệt dấu tiếng Việt), trợ giúp bằng `?`, tự co theo màn hình điện thoại, 6 bảng màu và chế độ biểu tượng đơn giản.
- Ước tính trước khi chạy (số file, comment, thời gian, mức giảm, quyền ghi, backup), tiến trình có tốc độ và thời gian còn lại, hủy giữa chừng, chạy thử, duyệt từng file trước khi ghi.
- Xem kết quả có tô màu cú pháp và xem thay đổi (diff) kiểu git.

**Dòng lệnh và tự động hóa**
- `scc file.js`, `-o`, `--out-dir`, `--overwrite`, `--stdin`, `--stdout`, `--json`, `--quiet`, `--check` (mã thoát 3 nếu còn comment), `--dry-run`, `--sessions`, `--restore`, `--resume`.
- Mã thoát chuẩn: 0 thành công, 1 có lỗi, 2 có file bị bỏ qua vì không an toàn, 3 còn comment (`--check`).

**Cấu hình**
- `.sccrc.json` theo dự án (có kiểm tra hợp lệ), preset `safe`, `balanced`, `aggressive`, `minimal`.
- Bỏ qua file theo `.gitignore`, `.sccignore`, `--ignore` và `exclude`.

**Cài đặt và phát hành**
- Chạy thẳng từ link raw (`run.sh`), cài bằng một dòng lệnh (`install.sh`), bản gộp một file `dist/scc.mjs`, cập nhật bằng `scc --update`, `setup-github.sh` để đưa lên GitHub, `scripts/release.mjs` để đóng gói phát hành.
- Chọn phiên bản theo tên nhánh bằng biến `SCC_BRANCH` (ví dụ `SCC_BRANCH=1.0.0`) cho `run.sh`, `install.sh` và `scc --update`.
- Chạy tốt trên Termux (Android), Linux, macOS, Windows; yêu cầu Node.js 18 trở lên, không cần thư viện ngoài.

**Kiểm thử**
- Hơn 140 test tự động (engine, an toàn, dòng lệnh, phiên chạy, phát hành); CI trên Node 18, 20, 22.
