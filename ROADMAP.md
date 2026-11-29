# SCC: Roadmap và hiện trạng

Đối chiếu roadmap với source thực tế (phiên bản 1.0.0). Mỗi mục được kiểm tra bằng cách đọc code và chạy thử, không suy đoán.

**Ký hiệu:** ✅ đã có · 🟡 có một phần · ⬜ chưa làm

## Phase 01: Reliability & Core Engine (P0)

| Mục | Trạng thái | Hiện trạng |
| --- | --- | --- |
| 1.1 Test Lab / Regression | ✅ | 90 test dạng bảng input/output cố định trong `test/engine.test.mjs`, chạy trên CI Node 18/20/22. Có đủ các ca: chuỗi và regex chứa ký tự comment, template lồng nhau, unicode/emoji/tiếng Việt, BOM, CRLF/LF, file rỗng, file hỏng, file lớn, comment đầu/cuối file, HTML script/style. Mỗi lỗi đã sửa có một ca hồi quy. |
| 1.2 `--preserve-lines` | ✅ | Giữ đúng số dòng, có test tính chất (số dòng vào bằng số dòng ra). |
| 1.2 `--preserve-columns` | ✅ | Comment thành khoảng trắng, vị trí cột của code không đổi (khoảng trắng cuối dòng vẫn được cắt). |
| 1.2 Giữ newline, BOM | ✅ | CRLF/LF giữ nguyên (theo kiểu chiếm đa số khi xóa dòng trống), BOM giữ nguyên. |
| 1.2 Encoding | 🟡 | Chỉ UTF-8. File UTF-16, Latin-1, nhị phân bị từ chối thay vì bị làm hỏng. |
| 1.3 Phát hiện input bất thường | ✅ | Cảnh báo: comment, chuỗi, template, comment HTML không đóng; comment chứa thẻ đóng (nghi JSX). Fuzz test: đầu vào lạ không làm engine ném lỗi. |
| 1.3 Vùng engine không chắc chắn | 🟡 | Có cảnh báo cho các dạng trên. Chưa phát hiện được trường hợp mơ hồ regex/chia ở mọi vị trí, chưa có skip theo vùng (mới skip theo file). |
| 1.3 Không ghi khi lỗi nghiêm trọng | ✅ | Comment `/*` không đóng hoặc xóa xong code lỗi cú pháp thì từ chối ghi (`--force` để bỏ qua). |
| 1.3 Phân biệt warning và error | ✅ | Ba mức: cảnh báo (vẫn ghi), nghiêm trọng (không ghi), lỗi xử lý (mã thoát 1). |
| 1.3 Kiểm tra truncation | 🟡 | `verifyJs` cho `.js/.mjs/.cjs`: gốc hợp lệ mà kết quả lỗi thì chặn. ESM cần `--verify-full` (chậm hơn). Chưa có kiểm tra cho TS, CSS, HTML. |
| 1.4 Language coverage | 🟡 | JS/TS/JSX/TSX (một engine kiểu C), CSS/SCSS/Less, HTML/Vue/Svelte. Chưa có ngôn ngữ khác, chưa có fixture tách riêng theo ngôn ngữ, chưa có tài liệu quy trình thêm ngôn ngữ. |

**Giới hạn đã biết** (đánh dấu `todo` trong test): văn bản JSX chứa `//`; `<!-- -->` nằm trong giá trị thuộc tính HTML.

## Phase 02: Safe Processing & Preview (P1)

| Mục | Trạng thái | Hiện trạng |
| --- | --- | --- |
| 2.1 Preflight | ✅ | Số file, dung lượng, comment ước tính, thời gian, mức giảm, quyền đọc/ghi, file bị ignore, symlink, kế hoạch backup, cảnh báo ghi đè, và phát hiện trước file nhị phân hoặc không phải UTF-8 (dò 8 KB đầu của tối đa 300 file). Các cảnh báo về nội dung (comment không đóng...) vẫn chỉ biết được lúc xử lý. |
| 2.2 Diff Preview | ✅ | Diff màu theo file; chạy thử (`--dry-run`) không ghi file; duyệt từng file trước khi ghi (ghi, bỏ qua, ghi hết phần còn lại, hủy). |
| 2.3 Safe Mode | ✅ | `--safe`, ngưỡng cảnh báo `--safe-threshold`, cảnh báo xóa bất thường `--shrink-warn`, tóm tắt file bỏ qua kèm lý do, không ghi khi lỗi nghiêm trọng. |
| 2.4 Backup / Restore | ✅ | Nhật ký phiên có mã băm; khôi phục theo phiên hoặc từng file; so sánh backup với file hiện tại; cảnh báo và mặc định chặn file đã sửa sau khi xử lý; phát hiện backup bị sửa hoặc mất; backup không bao giờ bị ghi đè; khôi phục ghi nguyên tử. Backup vẫn là file `.bak` cạnh file gốc (chưa gom vào một thư mục riêng). |
| 2.5 Processing Control | ✅ | Hủy giữa chừng an toàn, ghi nguyên tử nên không có file ghi dở, theo dõi xong/lỗi/bỏ qua, tiếp tục lần chạy dở (`--resume` và menu). File lỗi được thử lại khi tiếp tục. |

## Phase 03: Workflow & Automation (P2)

| Mục | Trạng thái | Hiện trạng |
| --- | --- | --- |
| 3.1 Config | ✅ | `.sccrc.json` theo dự án (tìm từ thư mục hiện tại đi lên), config toàn cục, thứ tự ưu tiên: cờ CLI > preset CLI > dự án > toàn cục > mặc định. Có kiểm tra hợp lệ (báo khóa lạ, sai kiểu, giá trị ngoài miền) và preset. |
| 3.2 Ignore rules | ✅ | `.sccignore`, đọc `.gitignore` (có thể tắt bằng `--no-gitignore`), `--ignore`, `exclude` trong config, file ignore lồng nhau, `*`, `**`, `?`, `[abc]`, `!`, `/` đầu và cuối. Chỉ hỗ trợ tập con của cú pháp gitignore (không đọc gitignore toàn cục của git). |
| 3.3 CLI pipeline | ✅ | `--stdin`, `--stdout`, `--quiet`, `--json`, mã thoát 0/1/2/3, không mở giao diện khi không có TTY. |
| 3.4 Check mode | ✅ | `--check`: không sửa file, mã 3 nếu còn comment, dùng được trong CI. |
| 3.5 Custom rules | 🟡 | Có: `preserve` (giữ comment chứa chuỗi hoặc khớp regex), `exclude`, kiểm tra hợp lệ. Thiếu: ký hiệu comment tùy chỉnh, luật theo đuôi file hoặc từng file. |
| 3.6 Presets | ✅ | `safe`, `balanced`, `aggressive`, `minimal` là tập cấu hình (không phải engine riêng), dùng qua `--preset`, `.sccrc.json` hoặc menu Cài đặt. |

## Phase 04: Repository Mode (P1)

⬜ **Chưa làm.** Nền tảng có thể tái dùng: tải URL có tiến trình/timeout (`loadUrl`), giải nén tar (đã dùng trong `scc --update`), scanner đệ quy, ước tính, báo cáo, chạy thử, xem diff. Còn thiếu: parse URL GitHub, tải archive repo kèm giới hạn kích thước, chống Zip Slip/archive bomb, đọc `.gitignore`, xuất ZIP, màn hình menu riêng.

## Phase 05: Performance & Quality (P2)

| Mục | Trạng thái | Hiện trạng |
| --- | --- | --- |
| 5.1/5.2 Benchmark và report | ⬜ | Chỉ có test hiệu năng tuyến tính (3 MB trong dưới vài giây). Chưa có lệnh benchmark, dataset cố định, báo cáo JSON. |
| 5.3 Tối ưu | 🟡 | Engine tuyến tính (đã sửa lỗi bậc hai), đường nhanh theo đoạn, tiết kiệm RAM. Chưa profile có hệ thống. |
| 5.4 Regression quality | 🟡 | CI Node 18/20/22; test cờ CLI, không màu (`NO_COLOR`), không TTY; kiểm tra installer và update đã chạy thủ công bằng máy chủ giả. Chưa tự động hóa installer/update trong CI, chưa test Termux thật. |

## Phase 06: Release & Ecosystem (P3)

| Mục | Trạng thái | Hiện trạng |
| --- | --- | --- |
| 6.1 Installer | 🟡 | Kiểm tra Node/tar, kiểm tra cú pháp trước khi cài, thay thế nguyên tử, cảnh báo PATH, hỗ trợ Termux. Thiếu: checksum, rollback sau khi thay, cảnh báo cài đè. |
| 6.2 Update | 🟡 | Kiểm tra phiên bản, tiến trình, kiểm tra cú pháp, giữ config và history. Thiếu: changelog trong lệnh update, checksum, rollback. |
| 6.3 Documentation | 🟡 | README có cài đặt, menu, CLI, cờ, an toàn, URL. Thiếu: config reference, language matrix, FAQ. (`CHANGELOG.md` đã có từ 1.5.0.) |
| 6.4 Showcase | ⬜ | |
| 6.5 Release checklist | 🟡 | Test + build check chạy trên CI. Chưa có quy trình release và tag. |

## Phase 07: Stretch

⬜ Không làm ngay. Có sẵn nền: diff, CI, hệ thống module.

## Thứ tự đề xuất tiếp theo

1. **Repository Mode MVP** (P1): URL GitHub public, tải tarball, scan (dùng lại luật ignore), preflight, xử lý, xuất ZIP. Phần lớn nền đã sẵn sàng.
2. **Benchmark** (P2): lệnh benchmark, dataset cố định, báo cáo JSON.
3. **Hardening installer/update** (P3): checksum, rollback sau khi cài.
